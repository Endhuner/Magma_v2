/**
 * ProduktívPro — v3.5.1 → v4 migrációs szkript (ETL).
 *
 * Futtatás:
 *   npm run migrate:v1 -- --forras ./data/v3-masolat.sqlite
 *   npm run migrate:v1 -- --forras ./data/v3-masolat.sqlite --dry-run
 *
 * SZABÁLY: a forrás mindig egy MÁSOLAT, sosem az élő fájl. Csak olvasásra
 * nyitjuk meg (`readonly`), tehát a szkript akkor sem tud írni bele, ha
 * véletlenül az élesre mutatnál.
 *
 * SZABÁLY (élesítési kapu): a cél adatbázist egy ideiglenes `.epito` fájlba
 * építjük, és CSAK akkor nevezzük át a helyére, ha a riport kapuja átengedi.
 * Eltérő darabszám, párosítatlan lista vagy séma-panasz esetén a szkript
 * hibával áll meg, és a cél fájl létre sem jön.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'

import { config } from '../apps/api/src/config.js'
import { APP_VERSION } from '../apps/api/src/version.js'
import {
  localTimeToIso,
  normalizeName,
  parseDecimal,
  parseIntegerStrict,
  parseJsonArray,
  parseJsonObject,
  sequenceNumberValue,
} from './etl/convert.js'
import {
  buildNameIndex,
  buildProductIndex,
  missingSourceFeatures,
  resolveByName,
  resolveProduct,
  tableColumns,
  tableCount,
  tableExists,
  type ColumnInfo,
  type NameIndex,
  type ProductIndex,
} from './etl/inspect.js'
import { createReporter, gateFailures, renderReport, type Reporter } from './etl/report.js'

type Row = Record<string, unknown>
type Db = InstanceType<typeof Database>

const out = (text: string) => void process.stdout.write(`${text}\n`)
const err = (text: string) => void process.stderr.write(`${text}\n`)

// ----------------------------------------------------------------------
// Parancssori kapcsolók
// ----------------------------------------------------------------------

type Options = {
  sourceFile: string
  targetFile: string
  reportFile: string
  migrationsFolder: string
  decisionsFile: string | null
  dryRun: boolean
  acceptRaw: boolean
}

/** Kézi döntések — a duplikált vevőnév feloldása normalizált kulcs → id. */
type Decisions = { duplicateCustomers: Record<string, string> }

const HERE = path.dirname(fileURLToPath(import.meta.url))

function readOptions(): Options {
  const { values } = parseArgs({
    options: {
      forras: { type: 'string' },
      cel: { type: 'string' },
      riport: { type: 'string' },
      migraciok: { type: 'string' },
      dontesek: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'nyers-elfogadasa': { type: 'boolean', default: false },
    },
    allowPositionals: false,
  })

  return {
    sourceFile: path.resolve(values.forras ?? config.databaseFile),
    targetFile: path.resolve(values.cel ?? path.join(config.dataDir, 'produktivpro-v4.sqlite')),
    reportFile: path.resolve(values.riport ?? path.join(config.dataDir, 'migration-report.md')),
    migrationsFolder: path.resolve(values.migraciok ?? path.join(HERE, '..', 'apps', 'api', 'src', 'db', 'migrations')),
    decisionsFile: values.dontesek ? path.resolve(values.dontesek) : null,
    dryRun: values['dry-run'] === true,
    acceptRaw: values['nyers-elfogadasa'] === true,
  }
}

function readDecisions(file: string | null): Decisions {
  if (!file) return { duplicateCustomers: {} }
  const parsed = parseJsonObject(fs.readFileSync(file, 'utf8'))
  if (!parsed.ok) throw new Error(`A döntés-fájl nem olvasható JSON-objektumként: ${file} (${parsed.error})`)
  const raw = (parsed.value ?? {}).duplicateCustomers
  if (raw === undefined) return { duplicateCustomers: {} }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`A döntés-fájl "duplicateCustomers" mezője nem objektum: ${file}`)
  }
  const decisions: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new Error(`A döntés-fájlban a "${key}" kulcshoz nem szöveges azonosító tartozik: ${file}`)
    }
    decisions[normalizeName(key)] = value.trim()
  }
  return { duplicateCustomers: decisions }
}

// ----------------------------------------------------------------------
// Migrációs terv — a v3 tábla és a v4 tábla találkozási pontja
// ----------------------------------------------------------------------

type Ctx = {
  source: Db
  target: Db
  reporter: Reporter
  decisions: Decisions
  customerIndex: NameIndex
  customerNameById: Map<string, string>
  productIndex: ProductIndex
  timeZone: string
}

type Plan = {
  /** Forrás-tábla neve. */
  source: string
  /** Cél-tábla neve. */
  target: string
  /** Determinisztikus sorrend, hogy két futás azonos eredményt adjon. */
  order?: string
  /** A riportban és a hibaüzenetekben a sort azonosító oszlop. */
  idColumn?: string
  /** Forrás-oszlop → cél-oszlop átnevezés. */
  rename?: Record<string, string>
  /** Szándékosan elhagyott forrás-oszlopok: oszlop → indoklás. */
  drop?: Record<string, string>
  /** TEXT-ből számmá konvertálandó FORRÁS-oszlopok. */
  numbers?: Record<string, 'real' | 'int'>
  /** Származtatott/felülíró mezők. `null` visszatérés = a sort kihagyjuk. */
  transform?: (row: Row, ctx: Ctx) => Row | null
  /** Megjegyzés a darabszám-táblához. */
  note?: string
}

const PLANS: Plan[] = [
  {
    source: 'users',
    target: 'users',
    order: 'created_at, id',
    drop: { skin: 'a skin-rendszer megszűnt a v4-ben (egyetlen dizájn-token készlet)' },
  },
  {
    source: 'customers',
    target: 'customers',
    order: 'created_at, id',
    drop: {
      delivery_template_id: 'a hozzárendelés a template_bindings táblába kerül',
      cmr_template_id: 'a hozzárendelés a template_bindings táblába kerül',
      label_template_id: 'a hozzárendelés a template_bindings táblába kerül',
    },
  },
  {
    source: 'machines',
    target: 'machines',
    order: 'created_at, id',
    drop: { repairs: 'a javítási tételek a machine_maintenance táblába kerülnek (ld. lent)' },
  },
  {
    source: 'materials',
    target: 'materials',
    order: 'created_at, id',
    numbers: { unit_price: 'real' },
  },
  {
    source: 'products',
    target: 'products',
    order: 'created_at, id',
    drop: {
      customer: 'a vevő neve helyett customer_id + customer_name_snapshot',
      label_template_id: 'a hozzárendelés a template_bindings táblába kerül',
    },
    numbers: {
      nest_count: 'int',
      weight_per_piece: 'real',
      cycle_time: 'real',
      post_processing_time: 'real',
      pieces_per_box: 'int',
      boxes_per_pallet: 'int',
      spru_weight: 'real',
    },
    transform: (row, ctx) => {
      const resolved = resolveCustomerColumn(ctx, 'products', row, 'customer', { required: true })
      if (!resolved) return null
      return resolved
    },
  },
  {
    source: 'orders',
    target: 'orders',
    order: 'created_at, id',
    drop: { customer: 'a vevő neve helyett customer_id + customer_name_snapshot' },
    numbers: {
      gross_weight_kg: 'real',
      required_material_kg: 'real',
      planned_production_hours: 'real',
    },
    transform: (row, ctx) => {
      const resolved = resolveCustomerColumn(ctx, 'orders', row, 'customer', { required: true })
      if (!resolved) return null
      const product = resolveProduct(ctx.productIndex, {
        productId: row.product_id,
        customerId: String(resolved.customer_id),
        productName: row.product_name,
        designation: row.designation,
      })
      if (!product.ok) {
        ctx.reporter.unmatchedProduct({
          orderId: String(row.id),
          customerName: String(row.customer ?? ''),
          productName: String(row.product_name ?? ''),
          designation: String(row.designation ?? ''),
          reason: product.error,
        })
        return null
      }
      return { ...resolved, product_id: product.id }
    },
  },
  {
    source: 'inventory_items',
    target: 'inventory_items',
    order: 'created_at, id',
    drop: { customer: 'a vevő neve helyett customer_id + customer_name_snapshot' },
    numbers: { nest_count: 'int' },
    // A készlet-tételnél a vevő NULLABLE: alapanyaghoz és szerszámhoz nem tartozik vevő.
    transform: (row, ctx) => resolveCustomerColumn(ctx, 'inventory_items', row, 'customer', { required: false }),
  },
  { source: 'inventory_transactions', target: 'inventory_transactions', order: 'created_at, id' },
  { source: 'production_shifts', target: 'production_shifts', order: 'created_at, id' },
  { source: 'production_defects', target: 'production_defects', order: 'created_at, id' },
  { source: 'production_logs', target: 'production_logs', order: 'created_at, id' },
  {
    source: 'delivery_notes',
    target: 'delivery_notes',
    order: 'created_at, id',
    note: 'a linked_note_id (CMR ↔ szállítólevél pár) a v3 adatból nem rekonstruálható, ezért NULL marad',
  },
  {
    source: 'machine_planning_assignments',
    target: 'machine_planning_assignments',
    order: 'created_at, id',
    numbers: { planned_hours_override: 'real' },
  },
  { source: 'machine_planning_log', target: 'machine_planning_log', order: 'created_at, id' },
  { source: 'audit_log', target: 'audit_log', order: 'created_at, id' },
  { source: 'trash', target: 'trash', order: 'deleted_at, id' },
  { source: 'messages', target: 'messages', order: 'created_at, id' },
  { source: 'quotes', target: 'quotes', order: 'created_at, id' },
  { source: 'price_lists', target: 'price_lists', order: 'created_at, id' },
  { source: 'leave_requests', target: 'leave_requests', order: 'created_at, id' },
  { source: 'product_datasheets', target: 'product_datasheets', order: 'created_at, id' },
  { source: 'filled_forms', target: 'filled_forms', order: 'created_at, id' },
  {
    source: 'app_settings',
    target: 'app_settings',
    order: 'key',
    idColumn: 'key',
    note: 'az active-templates kulcs nem kerül át: belőle template_bindings sorok lesznek',
    transform: (row, ctx) => {
      if (row.key !== 'active-templates') return {}
      ctx.reporter.skippedRow({
        table: 'app_settings',
        id: 'active-templates',
        reason: 'a sablon-hozzárendelés a template_bindings táblába költözött',
      })
      return null
    },
  },
]

/** Tábla → a kihagyás indoka. Ezek NEM kerülnek át 1:1-ben. */
const SKIPPED_TABLES: Record<string, string> = {
  employees: '0 sor, a v4-ben törölt tábla — a jelenlét a users.id-hoz köt',
  customer_sequences: '0 sor, a v4-ben törölt tábla — a sorszámozás globális (document_sequences)',
  saved_templates: 'beolvad a document_templates táblába',
  label_templates: 'beolvad a document_templates táblába',
  attendance_entries: 'sávos modellre alakul: attendance_punches',
  __drizzle_migrations: 'a forrás migrációs naplója, nem üzleti adat',
}

// ----------------------------------------------------------------------
// Vevő-feloldás
// ----------------------------------------------------------------------

function resolveCustomerColumn(
  ctx: Ctx,
  table: string,
  row: Row,
  column: string,
  opts: { required: boolean },
): Row | null {
  const raw = row[column]
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (name === '') {
    if (opts.required) {
      ctx.reporter.unmatchedCustomer({ table, id: String(row.id), value: '', reason: 'üres vevőnév' })
      return null
    }
    return { customer_id: null, customer_name_snapshot: '' }
  }
  const resolved = resolveByName(ctx.customerIndex, name, ctx.decisions.duplicateCustomers)
  if (!resolved.ok) {
    ctx.reporter.unmatchedCustomer({ table, id: String(row.id), value: name, reason: resolved.error })
    return null
  }
  return {
    customer_id: resolved.id,
    customer_name_snapshot: ctx.customerNameById.get(resolved.id) ?? name,
  }
}

// ----------------------------------------------------------------------
// Általános tábla-futtató
// ----------------------------------------------------------------------

function insertRows(ctx: Ctx, targetTable: string, rows: Row[], idColumn = 'id'): number {
  if (rows.length === 0) return 0
  const columns = Object.keys(rows[0]!)
  const statement = ctx.target.prepare(
    `INSERT INTO "${targetTable}" (${columns.map((c) => `"${c}"`).join(', ')}) ` +
      `VALUES (${columns.map((c) => `@${c}`).join(', ')})`,
  )
  let written = 0
  for (const row of rows) {
    try {
      statement.run(row)
      written += 1
    } catch (error) {
      // Nem szakítjuk meg a futást: a darabszám-eltérés úgyis megbuktatja a
      // kaput, de így a riportban ott lesz, MELYIK sor és MIÉRT nem ment be.
      ctx.reporter.schemaIssue(
        `${targetTable} beszúrási hiba (${String(row[idColumn] ?? row.id ?? '?')}): ` +
          `${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  return written
}

/** A cél-tábla NOT NULL, alapérték nélküli oszlopai, amiket nem töltünk ki. */
function checkRequiredColumns(ctx: Ctx, targetTable: string, targetInfo: ColumnInfo[], provided: Set<string>): void {
  for (const column of targetInfo) {
    if (column.pk === 1) continue
    if (column.notnull !== 1) continue
    if (column.dflt_value !== null) continue
    if (provided.has(column.name)) continue
    ctx.reporter.schemaIssue(
      `${targetTable}.${column.name} kötelező (NOT NULL, alapérték nélkül), de a migráció nem tölti ki.`,
    )
  }
}

function runPlan(ctx: Ctx, plan: Plan): void {
  const idColumn = plan.idColumn ?? 'id'

  if (!tableExists(ctx.source, plan.source)) {
    ctx.reporter.skippedTable({ table: plan.source, rows: 0, reason: 'a forrás-másolatban nem létezik ez a tábla' })
    ctx.reporter.note(`${plan.source}: nincs a forrásban, ezért a ${plan.target} tábla üresen marad.`)
    return
  }
  if (!tableExists(ctx.target, plan.target)) {
    ctx.reporter.schemaIssue(`A cél sémában nincs "${plan.target}" tábla — ellenőrizd a v4 migrációkat.`)
    return
  }

  const sourceColumns = tableColumns(ctx.source, plan.source).map((c) => c.name)
  const targetInfo = tableColumns(ctx.target, plan.target)
  const targetColumns = new Set(targetInfo.map((c) => c.name))

  // Forrás → cél oszlop-leképezés. Ami se nem leképezhető, se nem szándékosan
  // elhagyott, az séma-panasz: néma adatvesztés nem lehet.
  const mapping: [string, string][] = []
  for (const column of sourceColumns) {
    if (plan.drop?.[column] !== undefined) continue
    const target = plan.rename?.[column] ?? column
    if (!targetColumns.has(target)) {
      ctx.reporter.schemaIssue(
        `${plan.source}.${column} → ${plan.target}.${target}: a cél oszlop nem létezik. ` +
          `Vedd fel a tervbe (rename) vagy sorold a szándékosan elhagyottak közé (drop).`,
      )
      continue
    }
    mapping.push([column, target])
  }

  const sourceCount = tableCount(ctx.source, plan.source)
  const sql = `SELECT * FROM "${plan.source}"${plan.order ? ` ORDER BY ${plan.order}` : ''}`
  const sourceRows = ctx.source.prepare(sql).all() as Row[]

  const prepared: Row[] = []
  let skipped = 0

  for (const row of sourceRows) {
    const values: Row = {}
    for (const [from, to] of mapping) values[to] = row[from]

    for (const [column, kind] of Object.entries(plan.numbers ?? {})) {
      const target = plan.rename?.[column] ?? column
      if (!(target in values)) continue
      const raw = row[column]
      const result = kind === 'int' ? parseIntegerStrict(raw) : parseDecimal(raw)
      const rawColumn = `${target}_raw`
      const hasRawColumn = targetColumns.has(rawColumn)
      if (result.ok) {
        values[target] = result.value
        if (hasRawColumn) values[rawColumn] = null
        continue
      }
      values[target] = null
      if (hasRawColumn) values[rawColumn] = String(raw)
      else {
        ctx.reporter.note(
          `${plan.target}.${rawColumn} oszlop nem létezik — a konvertálhatatlan nyers érték csak a riportban marad meg.`,
        )
      }
      ctx.reporter.unconvertible({
        table: plan.source,
        id: String(row[idColumn]),
        column,
        raw: String(raw),
        reason: result.error,
      })
    }

    const extra = plan.transform?.(row, ctx)
    if (extra === null) {
      skipped += 1
      continue
    }
    Object.assign(values, extra ?? {})
    prepared.push(values)
  }

  if (prepared.length > 0) checkRequiredColumns(ctx, plan.target, targetInfo, new Set(Object.keys(prepared[0]!)))

  const written = insertRows(ctx, plan.target, prepared, idColumn)
  ctx.reporter.count({
    table: `${plan.source} → ${plan.target}`,
    source: sourceCount,
    expected: sourceCount - skipped,
    target: written,
    note: plan.note,
  })
}

// ----------------------------------------------------------------------
// Egyedi lépések
// ----------------------------------------------------------------------

/** 7. lépés: machine_maintenance + a machines.repairs JSON-tételek egyesítése. */
function migrateMaintenance(ctx: Ctx): void {
  const targetTable = 'machine_maintenance'
  if (!tableExists(ctx.target, targetTable)) {
    ctx.reporter.schemaIssue(`A cél sémában nincs "${targetTable}" tábla.`)
    return
  }
  const targetInfo = tableColumns(ctx.target, targetTable)
  const targetColumns = new Set(targetInfo.map((c) => c.name))
  const rows: Row[] = []

  const hasBaseTable = tableExists(ctx.source, 'machine_maintenance')
  const baseCount = hasBaseTable ? tableCount(ctx.source, 'machine_maintenance') : 0
  if (hasBaseTable) {
    const sourceRows = ctx.source
      .prepare(`SELECT * FROM "machine_maintenance" ORDER BY created_at, id`)
      .all() as Row[]
    for (const row of sourceRows) {
      const cost = parseDecimal(row.cost)
      if (!cost.ok) {
        ctx.reporter.unconvertible({
          table: 'machine_maintenance',
          id: String(row.id),
          column: 'cost',
          raw: String(row.cost),
          reason: cost.error,
        })
      }
      rows.push({
        id: row.id,
        machine_id: row.machine_id,
        type: row.type,
        description: row.description,
        performed_at: row.performed_at,
        next_due_at: row.next_due_at,
        cost: cost.ok ? cost.value : null,
        performed_by: row.performed_by,
        created_at: row.created_at,
        updated_at: row.updated_at,
      })
    }
  }

  // A machines.repairs JSON-tömb tételei ugyanezt a fogalmat írták le.
  let repairCount = 0
  if (tableExists(ctx.source, 'machines')) {
    const machines = ctx.source.prepare(`SELECT id, name, repairs FROM "machines" ORDER BY id`).all() as Row[]
    for (const machine of machines) {
      const parsed = parseJsonArray(machine.repairs)
      if (!parsed.ok) {
        ctx.reporter.schemaIssue(
          `machines.repairs sérült JSON a(z) ${String(machine.id)} gépnél (${parsed.error}) — a javítási előzmény elveszne.`,
        )
        continue
      }
      for (const item of parsed.value ?? []) {
        if (typeof item !== 'object' || item === null) {
          ctx.reporter.schemaIssue(
            `machines.repairs elem nem objektum a(z) ${String(machine.id)} gépnél — kézi átemelés kell.`,
          )
          continue
        }
        const entry = item as Record<string, unknown>
        const cost = parseDecimal(entry.cost)
        if (!cost.ok) {
          ctx.reporter.unconvertible({
            table: 'machines.repairs',
            id: String(entry.id ?? machine.id),
            column: 'cost',
            raw: String(entry.cost),
            reason: cost.error,
          })
        }
        const now = new Date().toISOString()
        rows.push({
          id: typeof entry.id === 'string' && entry.id !== '' ? entry.id : randomUUID(),
          machine_id: machine.id,
          type: 'repair',
          description: String(entry.description ?? entry.note ?? entry.text ?? ''),
          performed_at: String(entry.performedAt ?? entry.date ?? ''),
          next_due_at: String(entry.nextDueAt ?? ''),
          cost: cost.ok ? cost.value : null,
          performed_by: String(entry.performedBy ?? entry.by ?? ''),
          created_at: String(entry.createdAt ?? machine.created_at ?? now),
          updated_at: String(entry.updatedAt ?? machine.updated_at ?? now),
        })
        repairCount += 1
      }
    }
  }

  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!targetColumns.has(key)) {
        ctx.reporter.schemaIssue(`${targetTable}.${key} oszlop nem létezik a cél sémában.`)
        delete row[key]
      }
    }
  }
  if (rows.length > 0) checkRequiredColumns(ctx, targetTable, targetInfo, new Set(Object.keys(rows[0]!)))

  const written = insertRows(ctx, targetTable, rows)
  ctx.reporter.count({
    table: `machine_maintenance + machines.repairs → machine_maintenance`,
    source: baseCount + repairCount,
    expected: rows.length,
    target: written,
    note: `${baseCount} karbantartás + ${repairCount} javítási tétel a machines.repairs JSON-ból`,
  })
}

/** A v3 sablon-típusból a v4 `document_templates.kind` értéke. */
const TEMPLATE_KIND: Record<string, string> = {
  delivery: 'delivery',
  cmr: 'cmr',
  'box-label': 'box-label',
  label: 'box-label',
  pallet: 'pallet-label',
  'pallet-label': 'pallet-label',
  quote: 'quote',
}

/** 6. lépés (1/2): saved_templates + label_templates → document_templates. */
function migrateTemplates(ctx: Ctx): Set<string> {
  const targetTable = 'document_templates'
  const known = new Set<string>()
  if (!tableExists(ctx.target, targetTable)) {
    ctx.reporter.schemaIssue(`A cél sémában nincs "${targetTable}" tábla.`)
    return known
  }
  const targetInfo = tableColumns(ctx.target, targetTable)
  const rows: Row[] = []
  let sourceCount = 0

  if (tableExists(ctx.source, 'saved_templates')) {
    const saved = ctx.source.prepare(`SELECT * FROM "saved_templates" ORDER BY created_at, id`).all() as Row[]
    sourceCount += saved.length
    for (const row of saved) {
      const data = parseJsonObject(row.data)
      if (!data.ok) {
        ctx.reporter.schemaIssue(`saved_templates.data sérült JSON (${String(row.id)}): ${data.error}`)
        continue
      }
      const payload = data.value ?? {}
      // A `type` OSZLOP minden sorban 'delivery' — a valódi típus a JSON-ban van.
      const rawKind = String(payload.type ?? row.type ?? '')
      const kind = TEMPLATE_KIND[rawKind]
      if (!kind) {
        ctx.reporter.schemaIssue(
          `saved_templates ${String(row.id)}: ismeretlen sablon-típus ("${rawKind}") — kézi besorolás kell.`,
        )
        continue
      }
      const body = String(payload.html ?? '')
      rows.push({
        id: row.id,
        kind,
        name: String(payload.name ?? row.name ?? ''),
        body,
        styles: String(payload.css ?? ''),
        layout: JSON.stringify({
          margins: payload.margins ?? {},
          gridRows: payload.gridRows ?? null,
          gridCols: payload.gridCols ?? null,
          cellPaddingH: payload.cellPaddingH ?? null,
          cellPaddingV: payload.cellPaddingV ?? null,
          description: payload.description ?? '',
        }),
        supports_items: body.includes('{{#items}}') ? 1 : 0,
        created_at: row.created_at,
        updated_at: row.updated_at,
      })
      known.add(String(row.id))
    }
  }

  if (tableExists(ctx.source, 'label_templates')) {
    const labels = ctx.source.prepare(`SELECT * FROM "label_templates" ORDER BY created_at, id`).all() as Row[]
    sourceCount += labels.length
    for (const row of labels) {
      const kind = TEMPLATE_KIND[String(row.type ?? 'label')]
      if (!kind) {
        ctx.reporter.schemaIssue(
          `label_templates ${String(row.id)}: ismeretlen sablon-típus ("${String(row.type)}") — kézi besorolás kell.`,
        )
        continue
      }
      if (known.has(String(row.id))) {
        ctx.reporter.schemaIssue(
          `Sablon-azonosító ütközés: ${String(row.id)} a saved_templates és a label_templates táblában is szerepel.`,
        )
        continue
      }
      const marginsParsed = parseJsonObject(row.margins)
      if (!marginsParsed.ok) {
        ctx.reporter.schemaIssue(`label_templates.margins sérült JSON (${String(row.id)}): ${marginsParsed.error}`)
      }
      const labelMargins = marginsParsed.ok ? (marginsParsed.value ?? {}) : {}
      const body = String(row.html ?? '')
      rows.push({
        id: row.id,
        kind,
        name: String(row.name ?? ''),
        body,
        styles: String(row.css ?? ''),
        layout: JSON.stringify({
          margins: labelMargins,
          labelsPerPage: row.labels_per_page ?? null,
          labelsPerRow: row.labels_per_row ?? null,
          labelsPerColumn: row.labels_per_column ?? null,
          cellSettings: row.cell_settings ?? null,
          fontSettings: row.font_settings ?? null,
          alignmentSettings: row.alignment_settings ?? null,
          printSettings: row.print_settings ?? null,
          paddingSettings: row.padding_settings ?? null,
          description: row.description ?? '',
        }),
        supports_items: body.includes('{{#items}}') ? 1 : 0,
        created_at: row.created_at,
        updated_at: row.updated_at,
      })
      known.add(String(row.id))
    }
  }

  if (rows.length > 0) checkRequiredColumns(ctx, targetTable, targetInfo, new Set(Object.keys(rows[0]!)))
  const written = insertRows(ctx, targetTable, rows)
  ctx.reporter.count({
    table: 'saved_templates + label_templates → document_templates',
    source: sourceCount,
    expected: rows.length,
    target: written,
    note: 'a sablon típusa a saved_templates.data JSON "type" mezőjéből jön, nem a type oszlopból',
  })
  return known
}

/** 6. lépés (2/2): a szétszórt hozzárendelésekből template_bindings. */
function migrateTemplateBindings(ctx: Ctx, knownTemplates: Set<string>): void {
  const targetTable = 'template_bindings'
  if (!tableExists(ctx.target, targetTable)) {
    ctx.reporter.schemaIssue(`A cél sémában nincs "${targetTable}" tábla.`)
    return
  }
  const targetInfo = tableColumns(ctx.target, targetTable)

  type Candidate = { kind: string; scope: string; scopeId: string | null; templateId: string; origin: string }
  const candidates: Candidate[] = []

  const settings = ctx.source
    .prepare(`SELECT value FROM "app_settings" WHERE key = 'active-templates'`)
    .get() as { value?: string } | undefined
  if (settings?.value) {
    const parsed = parseJsonObject(settings.value)
    if (!parsed.ok) {
      ctx.reporter.schemaIssue(`app_settings['active-templates'] sérült JSON: ${parsed.error}`)
    } else {
      for (const [rawKind, templateId] of Object.entries(parsed.value ?? {})) {
        if (typeof templateId !== 'string' || templateId === '') continue
        const kind = TEMPLATE_KIND[rawKind]
        if (!kind) {
          ctx.reporter.schemaIssue(`app_settings['active-templates']: ismeretlen sablon-típus ("${rawKind}").`)
          continue
        }
        candidates.push({ kind, scope: 'default', scopeId: null, templateId, origin: 'active-templates' })
      }
    }
  }

  const customers = ctx.source
    .prepare(`SELECT id, delivery_template_id, cmr_template_id, label_template_id FROM "customers" ORDER BY id`)
    .all() as Row[]
  for (const customer of customers) {
    const pairs: [string, unknown][] = [
      ['delivery', customer.delivery_template_id],
      ['cmr', customer.cmr_template_id],
      ['box-label', customer.label_template_id],
    ]
    for (const [kind, templateId] of pairs) {
      if (typeof templateId !== 'string' || templateId.trim() === '') continue
      candidates.push({
        kind,
        scope: 'customer',
        scopeId: String(customer.id),
        templateId: templateId.trim(),
        origin: 'customers',
      })
    }
  }

  const products = ctx.source
    .prepare(`SELECT id, label_template_id FROM "products" WHERE label_template_id IS NOT NULL AND label_template_id <> '' ORDER BY id`)
    .all() as Row[]
  for (const product of products) {
    candidates.push({
      kind: 'box-label',
      scope: 'product',
      scopeId: String(product.id),
      templateId: String(product.label_template_id),
      origin: 'products',
    })
  }

  const now = new Date().toISOString()
  const byKey = new Map<string, Candidate>()
  for (const candidate of candidates) {
    if (!knownTemplates.has(candidate.templateId)) {
      ctx.reporter.schemaIssue(
        `Árva sablon-hivatkozás (${candidate.origin}): a(z) ${candidate.templateId} sablon nem került át a document_templates táblába.`,
      )
      continue
    }
    const key = `${candidate.kind}|${candidate.scope}|${candidate.scopeId ?? ''}`
    const existing = byKey.get(key)
    if (existing && existing.templateId !== candidate.templateId) {
      ctx.reporter.schemaIssue(
        `Ütköző sablon-hozzárendelés (${key}): ${existing.templateId} (${existing.origin}) vs ${candidate.templateId} (${candidate.origin}).`,
      )
      continue
    }
    if (existing) {
      ctx.reporter.note(`Ismétlődő sablon-hozzárendelés összevonva: ${key} → ${candidate.templateId}`)
      continue
    }
    byKey.set(key, candidate)
  }

  const rows: Row[] = [...byKey.values()].map((candidate) => ({
    id: randomUUID(),
    kind: candidate.kind,
    scope: candidate.scope,
    scope_id: candidate.scopeId,
    template_id: candidate.templateId,
    created_at: now,
    updated_at: now,
  }))

  if (rows.length > 0) checkRequiredColumns(ctx, targetTable, targetInfo, new Set(Object.keys(rows[0]!)))
  const written = insertRows(ctx, targetTable, rows)
  ctx.reporter.count({
    table: 'sablon-hozzárendelések → template_bindings',
    source: candidates.length,
    expected: rows.length,
    target: written,
    note: 'forrás: active-templates kv + customers.*TemplateId + products.labelTemplateId',
  })
}

/** 9. lépés: a document_sequences feltöltése a meglévő maximumokból. */
function migrateSequences(ctx: Ctx): void {
  const targetTable = 'document_sequences'
  if (!tableExists(ctx.target, targetTable)) {
    ctx.reporter.schemaIssue(`A cél sémában nincs "${targetTable}" tábla.`)
    return
  }
  const targetInfo = tableColumns(ctx.target, targetTable)
  const notes = ctx.source.prepare(`SELECT id, type, sequence_number FROM "delivery_notes"`).all() as Row[]
  const maxByKind: Record<string, number> = { delivery: 0, cmr: 0 }
  const prefixes: Record<string, string> = { delivery: 'SZL', cmr: 'CMR' }

  for (const note of notes) {
    const kind = String(note.type)
    const prefix = prefixes[kind]
    if (!prefix) {
      ctx.reporter.schemaIssue(`delivery_notes ${String(note.id)}: ismeretlen jegy-típus ("${kind}").`)
      continue
    }
    const value = sequenceNumberValue(note.sequence_number, prefix)
    if (value === null) {
      ctx.reporter.schemaIssue(
        `delivery_notes ${String(note.id)}: a sorszám ("${String(note.sequence_number)}") nem ${prefix}#### alakú, ` +
          `így a következő sorszám ütközhetne vele.`,
      )
      continue
    }
    maxByKind[kind] = Math.max(maxByKind[kind] ?? 0, value)
  }

  const now = new Date().toISOString()
  const rows: Row[] = Object.entries(maxByKind).map(([kind, max]) => ({
    kind,
    next: max + 1,
    updated_at: now,
  }))

  if (rows.length > 0) checkRequiredColumns(ctx, targetTable, targetInfo, new Set(Object.keys(rows[0]!)))
  const written = insertRows(ctx, targetTable, rows)
  ctx.reporter.count({
    table: 'delivery_notes → document_sequences',
    source: rows.length,
    expected: rows.length,
    target: written,
    note: Object.entries(maxByKind)
      .map(([kind, max]) => `${prefixes[kind]}: következő ${max + 1}`)
      .join(', '),
  })
}

/** 8. lépés: attendance_entries (naponta egy sor) → attendance_punches (sávok). */
function migrateAttendance(ctx: Ctx): void {
  const targetTable = 'attendance_punches'
  if (!tableExists(ctx.target, targetTable)) {
    ctx.reporter.schemaIssue(`A cél sémában nincs "${targetTable}" tábla.`)
    return
  }
  if (!tableExists(ctx.source, 'attendance_entries')) {
    ctx.reporter.note('attendance_entries: nincs a forrásban, az attendance_punches üresen marad.')
    return
  }
  const targetInfo = tableColumns(ctx.target, targetTable)
  const sourceCount = tableCount(ctx.source, 'attendance_entries')
  const entries = ctx.source
    .prepare(`SELECT * FROM "attendance_entries" ORDER BY date, in_time, id`)
    .all() as Row[]

  const userIds = new Set(
    (ctx.source.prepare(`SELECT id FROM "users"`).all() as Row[]).map((row) => String(row.id)),
  )
  const openByEmployee = new Set<string>()
  const rows: Row[] = []

  for (const entry of entries) {
    const id = String(entry.id)
    const employeeId = String(entry.employee_id ?? '')
    if (!userIds.has(employeeId)) {
      ctx.reporter.schemaIssue(
        `attendance_entries ${id}: a employee_id (${employeeId}) nem létező felhasználóra mutat — a v4-ben users(id) idegen kulcs.`,
      )
      ctx.reporter.skippedRow({ table: 'attendance_entries', id, reason: 'ismeretlen dolgozó' })
      continue
    }

    const inAt = localTimeToIso(entry.date, entry.in_time, ctx.timeZone)
    if (!inAt.ok || inAt.value === null) {
      ctx.reporter.schemaIssue(
        `attendance_entries ${id}: nincs értelmezhető belépési időpont (` +
          `date="${String(entry.date)}", in_time="${String(entry.in_time)}"` +
          `${inAt.ok ? '' : `, ${inAt.error}`}) — az in_at NOT NULL.`,
      )
      ctx.reporter.skippedRow({ table: 'attendance_entries', id, reason: 'hiányzó belépési időpont' })
      continue
    }

    const outParsed = localTimeToIso(entry.date, entry.out_time, ctx.timeZone)
    let outAt: string | null = null
    if (!outParsed.ok) {
      ctx.reporter.schemaIssue(
        `attendance_entries ${id}: a kilépési időpont nem értelmezhető ("${String(entry.out_time)}"): ${outParsed.error}`,
      )
      ctx.reporter.skippedRow({ table: 'attendance_entries', id, reason: 'hibás kilépési időpont' })
      continue
    }
    if (outParsed.value !== null) {
      outAt = outParsed.value
      // Éjfélen átnyúló műszak: a kilépés a KÖVETKEZŐ napra esik.
      if (Date.parse(outAt) <= Date.parse(inAt.value)) {
        outAt = new Date(Date.parse(outAt) + 24 * 60 * 60 * 1000).toISOString()
      }
    }

    if (outAt === null) {
      if (openByEmployee.has(employeeId)) {
        ctx.reporter.schemaIssue(
          `attendance_entries ${id}: a(z) ${employeeId} dolgozónak több nyitott sávja lenne, ` +
            `a v4 részleges unique index dolgozónként egyet enged. Kézi döntés kell.`,
        )
        ctx.reporter.skippedRow({ table: 'attendance_entries', id, reason: 'második nyitott sáv' })
        continue
      }
      openByEmployee.add(employeeId)
    }

    rows.push({
      id: entry.id,
      employee_id: employeeId,
      work_date: entry.date,
      in_at: inAt.value,
      out_at: outAt,
      source: 'import',
      note: String(entry.note ?? ''),
      created_at: entry.created_at,
      updated_at: entry.updated_at,
    })
  }

  if (rows.length > 0) checkRequiredColumns(ctx, targetTable, targetInfo, new Set(Object.keys(rows[0]!)))
  const written = insertRows(ctx, targetTable, rows)
  ctx.reporter.count({
    table: 'attendance_entries → attendance_punches',
    source: sourceCount,
    expected: rows.length,
    target: written,
    note: 'soronként egy sáv; a helyi dátum+idő ISO UTC-re konvertálva, a TIR jelenlet.json NEM kerül át',
  })
}

// ----------------------------------------------------------------------
// Fő folyamat
// ----------------------------------------------------------------------

function openSource(file: string): Db {
  if (!fs.existsSync(file)) {
    throw new Error(`A forrás adatbázis nem található: ${file}`)
  }
  // A csak-olvasható megnyitás a legfontosabb védelem: az ETL akkor sem tud
  // írni, ha véletlenül egy éles fájlra mutatnál.
  return new Database(file, { readonly: true, fileMustExist: true })
}

function buildTarget(workFile: string, migrationsFolder: string): Db {
  for (const suffix of ['', '-wal', '-shm']) {
    const candidate = `${workFile}${suffix}`
    if (fs.existsSync(candidate)) fs.rmSync(candidate)
  }
  fs.mkdirSync(path.dirname(workFile), { recursive: true })
  if (!fs.existsSync(migrationsFolder)) {
    throw new Error(`A v4 migrációs mappa nem található: ${migrationsFolder}`)
  }
  const db = new Database(workFile)
  db.pragma('journal_mode = WAL')
  migrate(drizzle(db), { migrationsFolder })
  db.pragma('foreign_keys = ON')
  return db
}

function main(): number {
  const options = readOptions()

  if (options.sourceFile === options.targetFile) {
    err('[migrate] A forrás és a cél nem lehet ugyanaz a fájl.')
    return 1
  }

  const decisions = readDecisions(options.decisionsFile)
  const workFile = `${options.targetFile}.epito`

  out(`[migrate] ETL v${APP_VERSION}`)
  out(`[migrate] forrás (csak olvasás): ${options.sourceFile}`)
  out(`[migrate] cél:                   ${options.targetFile}${options.dryRun ? '  (próbafuttatás — nem jön létre)' : ''}`)
  out(`[migrate] riport:                ${options.reportFile}`)

  const source = openSource(options.sourceFile)
  const target = buildTarget(workFile, options.migrationsFolder)
  // Csak akkor kerül a helyére a cél adatbázis, ha ez igazra vált. Kivétel
  // esetén is hamis marad — tehát félkész fájl soha nem marad hátra.
  let publish = false
  const reporter = createReporter({
    appVersion: APP_VERSION,
    sourceFile: options.sourceFile,
    targetFile: options.targetFile,
    dryRun: options.dryRun,
    acceptRaw: options.acceptRaw,
  })

  try {
    reporter.report.missingFeatures = missingSourceFeatures(source)
    for (const feature of reporter.report.missingFeatures) {
      out(
        `[migrate] a forrás-másolat lemaradt: hiányzik ${feature.table}${feature.column ? `.${feature.column}` : ''}` +
          ` (${feature.migration})`,
      )
    }

    const customerRows = source.prepare(`SELECT id, name FROM "customers"`).all() as Row[]
    const customerIndex = buildNameIndex(
      customerRows.map((row) => ({ id: String(row.id), name: String(row.name ?? '') })),
    )
    const customerNameById = new Map(customerRows.map((row) => [String(row.id), String(row.name ?? '')]))
    reporter.report.duplicateNames = customerIndex.duplicates.map((dup) => ({
      ...dup,
      resolvedTo: decisions.duplicateCustomers[dup.key] ?? null,
    }))

    const productIndex = buildProductIndex(
      (source.prepare(`SELECT id, customer, product_name, drawing_number FROM "products"`).all() as Row[]).map(
        (row) => {
          const resolved = resolveByName(customerIndex, row.customer, decisions.duplicateCustomers)
          return {
            id: String(row.id),
            customerId: resolved.ok ? resolved.id : '',
            productName: String(row.product_name ?? ''),
            drawingNumber: String(row.drawing_number ?? ''),
          }
        },
      ),
    )

    const ctx: Ctx = {
      source,
      target,
      reporter,
      decisions,
      customerIndex,
      customerNameById,
      productIndex,
      timeZone: config.timeZone,
    }

    // Egyetlen tranzakció: vagy minden bekerül, vagy semmi.
    target.transaction(() => {
      for (const plan of PLANS) runPlan(ctx, plan)
      migrateMaintenance(ctx)
      const knownTemplates = migrateTemplates(ctx)
      migrateTemplateBindings(ctx, knownTemplates)
      migrateSequences(ctx)
      migrateAttendance(ctx)
    })()

    for (const [table, reason] of Object.entries(SKIPPED_TABLES)) {
      reporter.skippedTable({
        table,
        rows: tableExists(source, table) ? tableCount(source, table) : 0,
        reason,
      })
    }

    const failures = gateFailures(reporter.report)
    fs.mkdirSync(path.dirname(options.reportFile), { recursive: true })
    fs.writeFileSync(options.reportFile, renderReport(reporter.report), 'utf8')
    out(`[migrate] riport kiírva: ${options.reportFile}`)

    if (options.dryRun) {
      out('[migrate] próbafuttatás — a cél adatbázis nem jött létre.')
      if (failures.length > 0) {
        out(`[migrate] a kapu ${failures.length} okból utasítaná el az élesítést:`)
        for (const failure of failures) out(`  - ${failure}`)
      } else {
        out('[migrate] a kapu átengedné: a darabszámok egyeznek, a párosítatlan listák üresek.')
      }
      return 0
    }

    if (failures.length > 0) {
      err('[migrate] ÉLESÍTÉSI KAPU: ELUTASÍTVA — semmi nem került kiírásra.')
      for (const failure of failures) err(`  - ${failure}`)
      err(`[migrate] részletek: ${options.reportFile}`)
      return 1
    }

    publish = true
    return 0
  } finally {
    if (source.open) source.close()
    if (target.open) target.close()
    if (publish) {
      for (const suffix of ['', '-wal', '-shm']) {
        const existing = `${options.targetFile}${suffix}`
        if (fs.existsSync(existing)) fs.rmSync(existing)
      }
      fs.renameSync(workFile, options.targetFile)
      out(`[migrate] kész: ${options.targetFile}`)
    } else {
      for (const suffix of ['', '-wal', '-shm']) {
        const candidate = `${workFile}${suffix}`
        if (fs.existsSync(candidate)) fs.rmSync(candidate)
      }
    }
  }
}

try {
  process.exitCode = main()
} catch (error) {
  err(`[migrate] HIBA: ${error instanceof Error ? error.message : String(error)}`)
  if (error instanceof Error && error.stack) err(error.stack)
  process.exitCode = 1
}
