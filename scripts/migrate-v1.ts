/**
 * ProduktívPro — v3.5.1 → v4 migrációs szkript (ETL).
 *
 * Futtatás:
 *   npx tsx scripts/migrate-v1.ts --forras <v3-másolat.sqlite> --dry-run
 *   npx tsx scripts/migrate-v1.ts --forras <v3-másolat.sqlite> --cel <új-fájl.sqlite>
 *
 * SZABÁLY (forrás): a forrás mindig egy MÁSOLAT, sosem az élő fájl, és
 * `readonly` módban nyitjuk — a szkript akkor sem tud írni bele, ha véletlenül
 * az élesre mutatnál.
 *
 * SZABÁLY (cél): NINCS alapértelmezett cél. A `--cel` kötelező, és meglévő
 * fájlt csak kifejezett `--felulir` kapcsolóval írunk felül. Így a szkript
 * önmagától SOHA nem nyúl egy futó rendszer adatbázisához.
 *
 * SZABÁLY (élesítési kapu): a cél adatbázist egy ideiglenes `.epito` fájlba
 * építjük, és CSAK akkor nevezzük át a helyére, ha a riport kapuja átengedi.
 * Eltérő darabszám, párosítatlan lista vagy séma-panasz esetén a szkript
 * hibával áll meg, és a cél fájl létre sem jön.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import {
  dedupePriceListItems,
  deriveSupportsItems,
  normalizeLanguage,
  validateTemplateBody,
  type TemplateKind,
} from '@produktivpro/contracts'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'

import { APP_VERSION } from '../apps/api/src/version.js'
import {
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
  /** `null` csak próbafuttatásnál — ilyenkor eldobható ideiglenes mappába építünk. */
  targetFile: string | null
  /** `null` = még nincs helye: a cél nélküli próbafuttatás ideiglenes mappájába kerül. */
  reportFile: string | null
  migrationsFolder: string
  decisionsFile: string | null
  dryRun: boolean
  acceptRaw: boolean
  overwrite: boolean
  /** Az app `TRASH_RETENTION_DAYS` értéke — csak a lomtár-figyelmeztetés számolásához. */
  trashRetentionDays: number
}

/** Kézi döntések — a duplikált vevőnév feloldása normalizált kulcs → id. */
type Decisions = { duplicateCustomers: Record<string, string> }

const HERE = path.dirname(fileURLToPath(import.meta.url))

export function readOptions(argv?: string[]): Options {
  const { values } = parseArgs({
    args: argv,
    options: {
      forras: { type: 'string' },
      cel: { type: 'string' },
      riport: { type: 'string' },
      migraciok: { type: 'string' },
      dontesek: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'nyers-elfogadasa': { type: 'boolean', default: false },
      felulir: { type: 'boolean', default: false },
      'lomtar-napok': { type: 'string' },
    },
    allowPositionals: false,
  })

  if (!values.forras) throw new Error('A --forras kapcsoló kötelező (a v3 adatbázis MÁSOLATA).')

  const targetFile = values.cel ? path.resolve(values.cel) : null
  const dryRun = values['dry-run'] === true
  if (!dryRun && targetFile === null) {
    throw new Error(
      'A --cel kapcsoló kötelező: a szkriptnek SZÁNDÉKOSAN nincs alapértelmezett cél-útvonala, ' +
        'hogy soha ne írhasson egy futó rendszer adatbázisába.',
    )
  }

  return {
    sourceFile: path.resolve(values.forras),
    targetFile,
    // Cél nélküli próbafuttatásnál `null`: a riport az eldobható mappába megy,
    // NEM a munkakönyvtárba (ami tipikusan a repó gyökere volna).
    reportFile: values.riport
      ? path.resolve(values.riport)
      : targetFile
        ? path.join(path.dirname(targetFile), 'migration-report.md')
        : null,
    migrationsFolder: path.resolve(values.migraciok ?? path.join(HERE, '..', 'apps', 'api', 'src', 'db', 'migrations')),
    decisionsFile: values.dontesek ? path.resolve(values.dontesek) : null,
    dryRun,
    acceptRaw: values['nyers-elfogadasa'] === true,
    overwrite: values.felulir === true,
    // A process.env-et csak a config.ts olvashatja (lint-szabály), az ETL pedig
    // szándékosan nem importálja a configot — ezért kapcsoló, az app alapértékével.
    trashRetentionDays: Number(values['lomtar-napok'] ?? 30),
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
  /** Az összevont duplikátumok elhagyott azonosítói — ezek a sorok nem jönnek át. */
  droppedCustomers: Set<string>
  productIndex: ProductIndex
  /** `"régi → új"` → hány rendelés képződött így. A riport ebből írja a bontást. */
  statusCounts: Map<string, number>
  /** `"régi → új"` → hány vevő nyelve képződött így (ld. `mapCustomerLanguage`). */
  languageCounts: Map<string, number>
  /**
   * A CÉL `users.id`-jai — az `audit_log` árva hivatkozásainak kiszűréséhez.
   * Lustán töltődik (`targetUserIds`), mert a users-terv fut le elsőként.
   */
  targetUserIds?: Set<string>
  /** `"user_id|user_name"` → hány árva naplósor — egy riport-megjegyzés / felhasználó. */
  orphanAuditUsers?: Map<string, number>
}

/**
 * A cél `users` tábla azonosítói, egyszer beolvasva.
 *
 * MIÉRT: a v4 `audit_log.user_id`-ja IDEGEN KULCS a `users.id`-ra. A v3-ban nem
 * volt az, ezért a forrásban olyan naplósorok is vannak, amelyek egy azóta
 * TÖRÖLT felhasználóra hivatkoznak — FK-hibával mind kiesne. A v4 séma pont
 * erre van felkészítve (`onDelete: 'set null'`, és a `user_name` marad a nyom).
 */
function targetUserIds(ctx: Ctx): Set<string> {
  if (ctx.targetUserIds === undefined) {
    const rows = ctx.target.prepare('SELECT id FROM "users"').all() as Row[]
    ctx.targetUserIds = new Set(rows.map((r) => String(r.id)))
  }
  return ctx.targetUserIds
}

/**
 * v3 rendelés-állapot → v4 (53. döntés).
 *
 * A hat megmaradó név önmagára képződik — SZÁNDÉKOSAN ki van írva mind, hogy a
 * tábla egyben a v3 teljes értékkészletének a listája is legyen. Ami nincs
 * benne, az séma-panasz lesz, nem tipp.
 */
export const ORDER_STATUS_MAP: Record<string, string> = {
  'Kiszállítva/Számlázva': 'Számlázva',
  Folyamatban: 'Gyártásban',
  Elkészült: 'Kész',
  'Csomagolás alatt': 'Kész',
  Előkészítve: 'Gyártásban',
  'Javítás alatt': 'Gyártásban',
  'Részben szállítva': 'Gyártásban',
  Felvéve: 'Felvéve',
  Szünetel: 'Szünetel',
  Kiszállítva: 'Kiszállítva',
}

/** `null` = ismeretlen forrás-állapot: kapu-hiba, nem néma átírás. */
function mapOrderStatus(ctx: Ctx, orderId: string, raw: unknown): string | null {
  const source = typeof raw === 'string' ? raw.trim() : ''
  const mapped = ORDER_STATUS_MAP[source]
  if (mapped === undefined) {
    ctx.reporter.schemaIssue(
      `orders.status: ismeretlen v3 állapot ("${source}") — először a(z) ${orderId} rendelésnél. ` +
        'Nincs néma átírás: vedd fel a képzési táblába (ORDER_STATUS_MAP), vagy javítsd a forrásban.',
    )
    return null
  }
  const key = `${source} → ${mapped}`
  ctx.statusCounts.set(key, (ctx.statusCounts.get(key) ?? 0) + 1)
  return mapped
}

/** A vevő-nyelv kanonikus, ismert (a szótárban létező) alakjai — az üres is: az "nincs beállítva". */
const KNOWN_LANGUAGES = new Set(['', 'hu', 'en', 'de'])

/**
 * v3 `customers.language` → v4 (kis-nagybetűtől független feloldás).
 *
 * A valós migrált adaton a mező SOSEM kisbetűs (`EN`/`HU`/`Magyar`) — a
 * `normalizeLanguage` (ugyanaz a segéd, amit a `templateCatalog.ts`
 * `fillTemplate`-je is hív) ezt oldja fel. Ami a normalizálás UTÁN sem
 * `hu`/`en`/`de`/üres, az séma-panasz: nincs néma hu-ra esés, akárcsak a
 * rendelés-állapotnál.
 */
function mapCustomerLanguage(ctx: Ctx, customerId: string, raw: unknown): string | null {
  const source = typeof raw === 'string' ? raw : ''
  const mapped = normalizeLanguage(source)
  if (!KNOWN_LANGUAGES.has(mapped)) {
    ctx.reporter.schemaIssue(
      `customers.language: ismeretlen nyelv-kód ("${source}") — először a(z) ${customerId} vevőnél. ` +
        'Nincs néma hu-ra esés: javítsd a forrásban, vagy vedd fel a normalizeLanguage aliasai közé.',
    )
    return null
  }
  const key = `${source === '' ? '(üres)' : source} → ${mapped === '' ? '(üres)' : mapped}`
  ctx.languageCounts.set(key, (ctx.languageCounts.get(key) ?? 0) + 1)
  return mapped
}

export type Plan = {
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
  /**
   * A v4 EGYEDI indexe miatt ütköző sorok kezelése.
   *
   * A `columns` a kulcs. Ha egy sor kulcsa már volt, a sor CSAK AKKOR esik ki,
   * ha ÜZLETILEG is azonos a megelőzővel — vagyis dupla mentés. Ha eltér,
   * séma-panasz lesz belőle és a kapu megállít, mert akkor valódi adat tűnne
   * el. Az `id`, a `created_at` és az `updated_at` az azonosság vizsgálatából
   * mindig kimarad; az `ignore` további oszlopokat vehet ki.
   */
  dedupeBy?: { columns: readonly string[]; ignore?: readonly string[] }
  /** Megjegyzés a darabszám-táblához. */
  note?: string
}

export const PLANS: Plan[] = [
  {
    // A 4 felhasználó ÁTJÖN, a `pin_hash` VÁLTOZATLANUL: a v4 verifyPin
    // ugyanazt a bcrypt-alakot olvassa. Nélkülük senki nem tudna belépni
    // és bélyegezni sem.
    source: 'users',
    target: 'users',
    order: 'created_at, id',
    drop: { skin: 'a skin-rendszer megszűnt a v4-ben (egyetlen dizájn-token készlet)' },
    note: 'a pin_hash bcrypt-alakja változatlanul kerül át',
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
    // Az azonos nevű, minden ÜZLETI mezőjében egyező vevőket összevonjuk:
    // az elhagyott azonosító sorát nem írjuk be (ld. resolveDuplicateCustomers).
    transform: (row, ctx) => {
      if (ctx.droppedCustomers.has(String(row.id))) return null
      if (!('language' in row)) return {}
      const language = mapCustomerLanguage(ctx, String(row.id), row.language)
      if (language === null) return null
      return { language }
    },
    note: 'a language a normalizeLanguage-en megy át (kis-nagybetűtől független feloldás) — a bontás a Megjegyzések közt',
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
    transform: (row, ctx) => resolveCustomerColumn(ctx, 'products', row, 'customer', { required: true }),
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
      const status = mapOrderStatus(ctx, String(row.id), row.status)
      if (status === null) return null
      return { ...resolved, product_id: product.id, status }
    },
    note: 'a status a 53. döntés hat állapotára képződik — a bontás a Megjegyzések közt',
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
  {
    // ESZKÖZLISTA. A v4-ben a `tools` tábla LÉTEZIK, oszloponként egyezik a
    // v3-mal (egy kivétellel, ld. `drop`) — csak a FELÜLET csonk még
    // (/keszlet/eszkozlista). Az adatot ezért ÁTVISSZÜK: amikor a képernyő
    // elkészül, a tételek már a helyükön lesznek. (Korábban ez a tábla sem
    // tervben, sem a kihagyottak közt nem volt, és a kapu joggal panaszkodott.)
    source: 'tools',
    target: 'tools',
    order: 'created_at, id',
    drop: {
      purchase_price:
        'a v4-ben nincs beszerzési ár az eszközöknél; a forrás MIND A 4 sorában 0 (mérve), tehát nem veszik el adat',
    },
  },
  {
    // A v4-ben EGYEDI index van az (order_id, date, shift) hármason
    // (`shifts_order_date_shift_unique_idx`); a v3-ban nem volt.
    //
    // A mért forrásban EGY ütköző pár van: ugyanaz a rendelés, nap és műszak,
    // és minden üzleti mező azonos (1665 lövés, 13320 db, ugyanaz a gép),
    // 64 másodperc eltéréssel mentve — dupla kattintás. A v3 ezt a 13320
    // darabot KÉTSZER számolta; a v4 egyetlen sora a HELYES szám. Ha valaha
    // ÜZLETILEG is eltérő pár jön, abból séma-panasz lesz és ember dönt.
    source: 'production_shifts',
    target: 'production_shifts',
    order: 'created_at, id',
    dedupeBy: { columns: ['order_id', 'date', 'shift'] },
    note: 'az (order_id, date, shift) hármason a v4-ben EGYEDI index van; a bájtra azonos dupla mentés kiesik',
  },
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
  {
    source: 'audit_log',
    target: 'audit_log',
    order: 'created_at, id',
    drop: { entity_label: 'a magyar entitás-címke a szerveren él, nem az adatban (v4 séma-döntés)' },
    // A `user_id` a v4-ben IDEGEN KULCS a `users.id`-ra, a v3-ban nem volt az.
    // A mért forrásban 106 sor egy azóta TÖRÖLT felhasználóra („Dani",
    // 2026-05-05 … 05-19) hivatkozik — FK-hibával mind a 106 kiesett volna.
    // A v4 séma viszont pont ezt az esetet írja le: „A felhasználó törlésekor
    // NULL-ra vált; a `user_name` marad a nyom." Tehát a hivatkozást NULL-ra
    // írjuk: a naplósor ÁTJÖN, és a NÉV megmarad benne — nem vesztünk nyomot.
    transform: (row, ctx) => {
      const nyers = row.user_id
      const id = nyers === null || nyers === undefined ? '' : String(nyers)
      if (id === '') return { user_id: null }
      if (targetUserIds(ctx).has(id)) return {}
      const nev = String(row.user_name ?? '')
      const kulcs = `${id}|${nev}`
      ctx.orphanAuditUsers ??= new Map()
      const eddig = ctx.orphanAuditUsers.get(kulcs) ?? 0
      ctx.orphanAuditUsers.set(kulcs, eddig + 1)
      // Felhasználónként EGY megjegyzés, nem soronként — 106 sor egy sort ér.
      if (eddig === 0) {
        ctx.reporter.note(
          `audit_log: a(z) „${nev === '' ? '(név nélkül)' : nev}" nevű, a users táblában már NEM létező ` +
            `felhasználóra (${id}) hivatkozó naplósorok user_id-je NULL lesz. A user_name megmarad nyomnak, ` +
            `a sorok átjönnek — ez a v4 séma kimondott viselkedése (onDelete: 'set null').`,
        )
      }
      return { user_id: null }
    },
    note: 'a törölt felhasználóra hivatkozó sorok user_id-je NULL, a user_name megmarad (v4 séma-döntés)',
  },
  {
    source: 'trash',
    target: 'trash',
    order: 'deleted_at, id',
    drop: { entity_label: 'a magyar entitás-címke a szerveren él, nem az adatban (v4 séma-döntés)' },
  },
  { source: 'messages', target: 'messages', order: 'created_at, id' },
  { source: 'quotes', target: 'quotes', order: 'created_at, id' },
  {
    source: 'price_lists',
    target: 'price_lists',
    order: 'created_at, id',
    transform: (row, ctx) => {
      // 68. döntés: a v3 Excel-import háromszorosan írta be ugyanazt a tételt
      // (Seidel 35→12, Systec 39→18). CSAK a BÁJTRA azonos ismétlés esik ki;
      // az eltérő nevű/árú sor MARAD, és a riportba kerül — azt ember dönti el.
      //
      // Miért KELL ez a migráció mellé is: a migrációk a sorok betöltése ELŐTT
      // futnak, tehát a 0010 már lefutott, mire a piszkos v3-sor beérkezik.
      // A két implementációt a `migrations.test.ts` „0010" blokkja köti össze.
      const nyers = parseJsonArray(row.items)
      if (!nyers.ok) {
        // Sérült items-JSON: NEM tisztítunk vakon — a sor változatlanul jön át,
        // és a riport szól, hogy kézi átemelés kell.
        ctx.reporter.schemaIssue(
          `price_lists.items sérült JSON a(z) ${String(row.id)} árlistánál (${nyers.error}) — a tételsorok tisztítása kimaradt.`,
        )
        return {}
      }
      const { items, removed } = dedupePriceListItems(nyers.value ?? [])
      if (removed > 0) {
        ctx.reporter.note(
          `price_lists (${String(row.customer_name ?? row.id)}): ${removed} bájtra azonos ` +
            'duplikált tételsor kiszűrve (68. döntés)',
        )
      }
      return { items: JSON.stringify(items) }
    },
    note: 'a bájtra azonos duplikált tételsorok kiesnek (68. döntés); az eltérő nevűek maradnak',
  },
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
export const SKIPPED_TABLES: Record<string, string> = {
  employees: '0 sor, a v4-ben törölt tábla — a jelenlét a users.id-hoz köt',
  customer_sequences: '0 sor, a v4-ben törölt tábla — a sorszámozás globális (document_sequences)',
  saved_templates: 'a HASZNÁLATBAN LÉVŐ sablonok beolvadnak a document_templates táblába',
  label_templates: 'a HASZNÁLATBAN LÉVŐ sablonok beolvadnak a document_templates táblába',
  attendance_entries: 'a jelenlét ÜRES adatbázissal indul (ld. lent)',
  __drizzle_migrations: 'a forrás migrációs naplója, nem üzleti adat',
}

/**
 * Forrás-táblák, amiket nem terv, hanem EGYEDI lépés visz át — a
 * `checkUnplannedSourceTables` másképp joggal panaszkodna rájuk.
 * (A `machines`, `customers`, `products`, `app_settings`, `delivery_notes` a
 * `PLANS`-ban van, a sablon-táblák pedig a `SKIPPED_TABLES`-ben.)
 */
const CUSTOM_STEP_SOURCES: readonly string[] = ['machine_maintenance']

// ----------------------------------------------------------------------
// Duplikált vevőnevek automatikus összevonása
// ----------------------------------------------------------------------

/** Az azonosság vizsgálatából KIHAGYOTT mezők: ezek nem üzleti tartalom. */
const IDENTITY_IGNORED = new Set(['id', 'updated_at'])

/**
 * Két vevő-sor ÜZLETI mezőinek eltérései, névsorban.
 *
 * Az `id` és az `updated_at` szándékosan kimarad: a mért duplikátum-pár
 * kizárólag ezekben tér el (60 ms az `updated_at`-ben), üzletileg azonos.
 * Üres tömb = az összevonás biztonságos.
 */
export function businessFieldDiff(a: Row, b: Row): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((key) => !IDENTITY_IGNORED.has(key)))
  return [...keys].filter((key) => (a[key] ?? null) !== (b[key] ?? null)).sort()
}

/**
 * Az azonos nevű vevők feloldása.
 *
 * Csak akkor vonunk össze, ha MINDEN üzleti mező egyezik; a megtartott sor a
 * szám-érzékenyen legkisebb azonosítójú (`…-8` < `…-11`). Ha bármi eltér, NEM
 * tippelünk: séma-panasz lesz belőle, a kapu pedig megállítja az élesítést.
 */
function resolveDuplicateCustomers(
  reporter: Reporter,
  index: NameIndex,
  rowById: Map<string, Row>,
  manual: Record<string, string>,
): { decisions: Record<string, string>; dropped: Set<string> } {
  const decisions: Record<string, string> = { ...manual }
  const dropped = new Set<string>()

  for (const duplicate of index.duplicates) {
    if (decisions[duplicate.key]) {
      for (const id of duplicate.ids) if (id !== decisions[duplicate.key]) dropped.add(id)
      continue
    }
    const ids = [...duplicate.ids].sort((a, b) => a.localeCompare(b, 'hu', { numeric: true }))
    const kept = ids[0]!
    const keptRow = rowById.get(kept)!
    const differing = new Map<string, string[]>()
    for (const id of ids.slice(1)) {
      const diff = businessFieldDiff(keptRow, rowById.get(id)!)
      if (diff.length > 0) differing.set(id, diff)
    }
    if (differing.size > 0) {
      for (const [id, diff] of differing) {
        reporter.schemaIssue(
          `Duplikált vevőnév ("${duplicate.name}"): a ${kept} és a ${id} rekord ELTÉR ` +
            `az alábbi üzleti mezőkben: ${diff.join(', ')}. Automatikus összevonás nincs — ` +
            `javítsd a forrásban, vagy add meg a --dontesek fájlban a megtartandó azonosítót.`,
        )
      }
      continue
    }
    decisions[duplicate.key] = kept
    for (const id of ids.slice(1)) {
      dropped.add(id)
      reporter.skippedRow({
        table: 'customers',
        id,
        reason: `azonos duplikátum — összevonva a ${kept} rekordba (csak az id és az updated_at tért el)`,
      })
    }
  }
  return { decisions, dropped }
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
  /** dedupeBy: kulcs → a kulcsot ELŐSZÖR megszerző, már elfogadott sor. */
  const latottKulcsok = new Map<string, Row>()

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

    if (plan.dedupeBy !== undefined) {
      const kulcs = plan.dedupeBy.columns.map((c) => String(row[c] ?? '')).join('\u0000')
      const elozo = latottKulcsok.get(kulcs)
      if (elozo !== undefined) {
        const kihagyott = new Set<string>([
          idColumn,
          'created_at',
          'updated_at',
          ...(plan.dedupeBy.ignore ?? []),
        ])
        const elteresek = Object.keys(values)
          .filter((k) => !kihagyott.has(k))
          .filter((k) => String(values[k] ?? '') !== String(elozo[k] ?? ''))
          .sort()
        const kulcsLeiras = plan.dedupeBy.columns.join(', ')
        if (elteresek.length === 0) {
          ctx.reporter.skippedRow({
            table: plan.source,
            id: String(row[idColumn]),
            reason:
              `a v4 egyedi indexén (${kulcsLeiras}) ütközik a(z) ${String(elozo[idColumn])} sorral, ` +
              `és minden ÜZLETI mezője azonos vele — dupla mentés, a v3 ezt kétszer számolta`,
          })
        } else {
          ctx.reporter.schemaIssue(
            `${plan.source}: a(z) ${String(row[idColumn])} sor a v4 egyedi indexén (${kulcsLeiras}) ütközik ` +
              `a(z) ${String(elozo[idColumn])} sorral, de ELTÉR ezekben: ${elteresek.join(', ')}. ` +
              `Automatikusan nem dobunk el valódi adatot — döntsd el kézzel, melyik a jó.`,
          )
        }
        skipped += 1
        continue
      }
      latottKulcsok.set(kulcs, values)
    }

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
// Karbantartás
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
    const sourceRows = ctx.source.prepare(`SELECT * FROM "machine_maintenance" ORDER BY created_at, id`).all() as Row[]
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
        cost_raw: cost.ok ? null : String(row.cost),
        performed_by: row.performed_by,
        created_at: row.created_at,
        updated_at: row.updated_at,
      })
    }
  }

  // A machines.repairs JSON-tömb tételei ugyanezt a fogalmat írták le.
  let repairCount = 0
  if (tableExists(ctx.source, 'machines')) {
    const machines = ctx.source.prepare(`SELECT id, name, repairs, created_at, updated_at FROM "machines" ORDER BY id`).all() as Row[]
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
          cost_raw: cost.ok ? null : String(entry.cost),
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
    table: 'machine_maintenance + machines.repairs → machine_maintenance',
    source: baseCount + repairCount,
    expected: rows.length,
    target: written,
    note: `${baseCount} karbantartás + ${repairCount} javítási tétel a machines.repairs JSON-ból`,
  })
}

// ----------------------------------------------------------------------
// Sablonok (49. döntés): csak a HASZNÁLATBAN LÉVŐK jönnek át
// ----------------------------------------------------------------------

/**
 * A `kind` a KÖTÉS helyéből jön, nem a v3 `type` oszlopból: az utóbbi minden
 * sorban `delivery`, tehát használhatatlan. Ismeretlen kulcsra `null` — nem
 * tippelünk.
 */
export function templateKindFromBinding(key: string): TemplateKind | null {
  const map: Record<string, TemplateKind> = {
    delivery: 'delivery',
    cmr: 'cmr',
    'box-label': 'box-label',
    label: 'box-label',
    pallet: 'pallet-label',
    'pallet-label': 'pallet-label',
    quote: 'quote',
  }
  return map[key] ?? null
}

type BindingCandidate = {
  kind: TemplateKind
  scope: 'default' | 'customer' | 'product'
  scopeId: string | null
  templateId: string
  origin: string
}

/** A v3 három helyre szórt sablon-hozzárendelése, egy listában. */
function collectBindings(ctx: Ctx): BindingCandidate[] {
  const candidates: BindingCandidate[] = []

  const settings = ctx.source.prepare(`SELECT value FROM "app_settings" WHERE key = 'active-templates'`).get() as
    | { value?: string }
    | undefined
  if (settings?.value) {
    const parsed = parseJsonObject(settings.value)
    if (!parsed.ok) {
      ctx.reporter.schemaIssue(`app_settings['active-templates'] sérült JSON: ${parsed.error}`)
    } else {
      for (const [rawKind, templateId] of Object.entries(parsed.value ?? {})) {
        if (typeof templateId !== 'string' || templateId === '') continue
        const kind = templateKindFromBinding(rawKind)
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
    if (ctx.droppedCustomers.has(String(customer.id))) continue
    const pairs: [TemplateKind, unknown][] = [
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
    .prepare(
      `SELECT id, label_template_id FROM "products" WHERE label_template_id IS NOT NULL AND label_template_id <> '' ORDER BY id`,
    )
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

  return candidates
}

/** Sablon-azonosító → a kötésből levezetett fajta. Ütközés esetén séma-panasz. */
function templateKindsInUse(ctx: Ctx, candidates: BindingCandidate[]): Map<string, TemplateKind> {
  const inUse = new Map<string, TemplateKind>()
  for (const candidate of candidates) {
    const existing = inUse.get(candidate.templateId)
    if (existing && existing !== candidate.kind) {
      ctx.reporter.schemaIssue(
        `A(z) ${candidate.templateId} sablon két különböző fajtával van kötve: "${existing}" és "${candidate.kind}" ` +
          `(${candidate.origin}) — kézi besorolás kell.`,
      )
      continue
    }
    inUse.set(candidate.templateId, candidate.kind)
  }
  return inUse
}

/** 6. lépés (1/2): a HASZNÁLT saved_templates + label_templates → document_templates. */
function migrateTemplates(ctx: Ctx, inUse: Map<string, TemplateKind>): Set<string> {
  const targetTable = 'document_templates'
  const written = new Set<string>()
  if (!tableExists(ctx.target, targetTable)) {
    ctx.reporter.schemaIssue(`A cél sémában nincs "${targetTable}" tábla.`)
    return written
  }
  const targetInfo = tableColumns(ctx.target, targetTable)
  const rows: Row[] = []
  let sourceCount = 0

  const push = (id: string, name: string, body: string, styles: string, layout: Row, row: Row): void => {
    const kind = inUse.get(id)!
    const issues = validateTemplateBody(kind, body, {})
    if (issues.length > 0) {
      // A felmért állapotban mind a 7 áthozandó sablon hibátlan: egy bukás itt
      // KÓD-regressziót jelez (mezőkatalógus), nem adat-hibát — ezért hangos.
      ctx.reporter.schemaIssue(
        `A(z) ${id} ("${name}") sablon body-ja nem érvényes a(z) "${kind}" mezőkatalógus ellen: ` +
          issues.map((issue) => `{{${issue.placeholder}}} — ${issue.message}`).join('; '),
      )
      return
    }
    rows.push({
      id,
      kind,
      name,
      body,
      styles,
      layout: JSON.stringify(layout),
      translations: '{}',
      supports_items: deriveSupportsItems(body) ? 1 : 0,
      created_at: row.created_at,
      updated_at: row.updated_at,
    })
    written.add(id)
  }

  if (tableExists(ctx.source, 'saved_templates')) {
    const saved = ctx.source.prepare(`SELECT * FROM "saved_templates" ORDER BY created_at, id`).all() as Row[]
    sourceCount += saved.length
    for (const row of saved) {
      const id = String(row.id)
      if (!inUse.has(id)) {
        ctx.reporter.skippedRow({
          table: 'saved_templates',
          id: `${id} (${String(row.name ?? '')})`,
          reason: 'nincs használatban — se aktív sablon, se vevő/termék kötés nem hivatkozik rá',
        })
        continue
      }
      const data = parseJsonObject(row.data)
      if (!data.ok) {
        ctx.reporter.schemaIssue(`saved_templates.data sérült JSON (${id}): ${data.error}`)
        continue
      }
      const payload = data.value ?? {}
      push(
        id,
        String(payload.name ?? row.name ?? ''),
        String(payload.html ?? ''),
        String(payload.css ?? ''),
        {
          margins: payload.margins ?? {},
          gridRows: payload.gridRows ?? null,
          gridCols: payload.gridCols ?? null,
          cellPaddingH: payload.cellPaddingH ?? null,
          cellPaddingV: payload.cellPaddingV ?? null,
          description: payload.description ?? '',
        },
        row,
      )
    }
  }

  if (tableExists(ctx.source, 'label_templates')) {
    const labels = ctx.source.prepare(`SELECT * FROM "label_templates" ORDER BY created_at, id`).all() as Row[]
    sourceCount += labels.length
    for (const row of labels) {
      const id = String(row.id)
      if (!inUse.has(id)) {
        ctx.reporter.skippedRow({
          table: 'label_templates',
          id: `${id} (${String(row.name ?? '')})`,
          reason: 'nincs használatban — se aktív sablon, se vevő/termék kötés nem hivatkozik rá',
        })
        continue
      }
      if (written.has(id)) {
        ctx.reporter.schemaIssue(
          `Sablon-azonosító ütközés: ${id} a saved_templates és a label_templates táblában is szerepel.`,
        )
        continue
      }
      const marginsParsed = parseJsonObject(row.margins)
      if (!marginsParsed.ok) {
        ctx.reporter.schemaIssue(`label_templates.margins sérült JSON (${id}): ${marginsParsed.error}`)
      }
      push(
        id,
        String(row.name ?? ''),
        String(row.html ?? ''),
        String(row.css ?? ''),
        {
          margins: marginsParsed.ok ? (marginsParsed.value ?? {}) : {},
          labelsPerPage: row.labels_per_page ?? null,
          labelsPerRow: row.labels_per_row ?? null,
          labelsPerColumn: row.labels_per_column ?? null,
          cellSettings: row.cell_settings ?? null,
          fontSettings: row.font_settings ?? null,
          alignmentSettings: row.alignment_settings ?? null,
          printSettings: row.print_settings ?? null,
          paddingSettings: row.padding_settings ?? null,
          description: row.description ?? '',
        },
        row,
      )
    }
  }

  if (rows.length > 0) checkRequiredColumns(ctx, targetTable, targetInfo, new Set(Object.keys(rows[0]!)))
  const insertedCount = insertRows(ctx, targetTable, rows)
  ctx.reporter.count({
    table: 'saved_templates + label_templates → document_templates',
    source: sourceCount,
    expected: rows.length,
    target: insertedCount,
    note: `${sourceCount} forrás-sablonból ${inUse.size} van használatban; a kind a kötés helyéből jön, a body a mezőkatalógus ellen validálva`,
  })
  return written
}

/** 6. lépés (2/2): a szétszórt hozzárendelésekből template_bindings. */
function migrateTemplateBindings(ctx: Ctx, candidates: BindingCandidate[], knownTemplates: Set<string>): void {
  const targetTable = 'template_bindings'
  if (!tableExists(ctx.target, targetTable)) {
    ctx.reporter.schemaIssue(`A cél sémában nincs "${targetTable}" tábla.`)
    return
  }
  const targetInfo = tableColumns(ctx.target, targetTable)

  const now = new Date().toISOString()
  const byKey = new Map<string, BindingCandidate>()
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
  const rows: Row[] = Object.entries(maxByKind).map(([kind, max]) => ({ kind, next: max + 1, updated_at: now }))

  if (rows.length > 0) checkRequiredColumns(ctx, targetTable, targetInfo, new Set(Object.keys(rows[0]!)))
  const written = insertRows(ctx, targetTable, rows, 'kind')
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

/**
 * 8. lépés: a jelenlét ÜRES adatbázissal indul.
 *
 * A forrásban csak PRÓBA-bélyegzések vannak (mérve, 2026-10-29-én kettő, mind
 * Imi): egy LEZÁRATLAN (be 05:44, ki üres) és egy NULLA HOSSZÚ (14:03→14:03).
 * A lezáratlant átemelve nyitott sáv keletkezne, ami a következő kioszkos
 * bélyegzést 409-cel utasítaná el; a nulla hosszú pedig nem munkaidő.
 *
 * NEM a sorok SZÁMÁT nézzük — az minden új próba-bélyegzéssel elavulna, és egy
 * beégetett szám miatt a kapu akkor is megállna, amikor nem kell. A TARTALMAT
 * vizsgáljuk: valódi munkának az számít, aminek VAN kimenő bélyegzése, ÉS az
 * nem azonos a bejövővel. Ha ilyen akad, az séma-panasz, és a kapu megállítja
 * az élesítést, hogy ember döntsön — mert azt már nem szabad elhallgatni.
 */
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

  const sourceCount = tableCount(ctx.source, 'attendance_entries')
  const entries = ctx.source.prepare(`SELECT * FROM "attendance_entries" ORDER BY date, in_time, id`).all() as Row[]
  for (const entry of entries) {
    ctx.reporter.skippedRow({
      table: 'attendance_entries',
      id: `${String(entry.id)} (${String(entry.date)} ${String(entry.in_time)}→${String(entry.out_time ?? '')})`,
      reason: 'a jelenlét üres adatbázissal indul — a v3 próba-bélyegzés nyitott sávot hozna létre',
    })
  }
  const valodiak = entries.filter((entry) => {
    const be = String(entry.in_time ?? '').trim()
    const ki = String(entry.out_time ?? '').trim()
    return ki !== '' && ki !== be
  })
  if (valodiak.length > 0) {
    const lista = valodiak
      .map((e) => `${String(e.date)} ${String(e.in_time)}→${String(e.out_time)}`)
      .join(', ')
    ctx.reporter.schemaIssue(
      `attendance_entries: ${valodiak.length} sor VALÓDI munkaidőnek látszik (van kimenő bélyegzés, és nem azonos ` +
        `a bejövővel): ${lista}. A jelenlét egyébként ÜRES adatbázissal indulna — döntsd el kézzel, mi legyen ` +
        `ezekkel, mielőtt élesítesz.`,
    )
  } else if (sourceCount > 0) {
    ctx.reporter.note(
      `attendance_entries: ${sourceCount} sor van a forrásban, mind PRÓBA-bélyegzés (lezáratlan vagy nulla hosszú), ` +
        `ezért egyik sem jön át. A kapu nem áll meg emiatt — valódi munkaidő esetén megállna.`,
    )
  }

  ctx.reporter.count({
    table: 'attendance_entries → attendance_punches',
    source: sourceCount,
    expected: 0,
    target: 0,
    note: 'SZÁNDÉKOSAN üres: a forrás sorai mind próba-bélyegzések (lezáratlan vagy nulla hosszú); a TIR jelenlet.json sem jön át',
  })
}

/**
 * A forrás VALÓDI tábláinak felsorolása — enélkül a migrációs ciklus csak a
 * `PLANS`-t járja be, a kihagyott-táblák riportsor pedig csak a fix
 * `SKIPPED_TABLES`-t, tehát egy harmadik tábla (pl. a friss mentésben ott lévő
 * `tools`) NÉMÁN, zöld kapu mögött veszne el. Séma-panasz = a kapu megbukik.
 */
function checkUnplannedSourceTables(ctx: Ctx): void {
  const planned = new Set([...PLANS.map((plan) => plan.source), ...Object.keys(SKIPPED_TABLES), ...CUSTOM_STEP_SOURCES])
  const tables = ctx.source
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
    .all() as { name: string }[]
  for (const { name } of tables) {
    if (planned.has(name)) continue
    ctx.reporter.schemaIssue(
      `A forrásban van "${name}" (${tableCount(ctx.source, name)} sor), amit egyetlen terv sem visz át ` +
        `és nincs is tudatosan kihagyva. Vedd fel a PLANS tömbbe, vagy sorold a SKIPPED_TABLES közé indoklással.`,
    )
  }
}

/**
 * A lomtár retenciója az app SAJÁT dolga, de az operátorra nézve meglepetés:
 * az ELSŐ INDÍTÁSKOR a `TRASH_RETENTION_DAYS`-nél régebbi sorok VÉGLEG törlődnek
 * (mentés sem készül róluk, mert függő migráció nélkül az sem fut). A riport
 * „trash 6"-ot mutatna, az app meg 0-t — ezért itt előre szólunk.
 * A `deleted_at`-et SZÁNDÉKOSAN nem írjuk át: az a történelem meghamisítása volna.
 */
function warnAboutTrashRetention(ctx: Ctx, days: number): void {
  if (!tableExists(ctx.source, 'trash')) return
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString()
  const row = ctx.source.prepare(`SELECT COUNT(*) AS c FROM "trash" WHERE deleted_at < ?`).get(cutoff) as { c: number }
  if (row.c === 0) return
  ctx.reporter.note(
    `Lomtár: ${row.c} sor régebbi ${days} napnál (TRASH_RETENTION_DAYS). Ezeket az alkalmazás az ELSŐ ` +
      `INDÍTÁSKOR VÉGLEG törli, és mentés sem készül róluk. Ha meg akarod tartani őket, indítás előtt emeld meg a ` +
      `TRASH_RETENTION_DAYS értékét. (Az ETL a deleted_at-et szándékosan nem írja át.)`,
  )
}

// ----------------------------------------------------------------------
// Fő folyamat
// ----------------------------------------------------------------------

function openSource(file: string): Db {
  if (!fs.existsSync(file)) throw new Error(`A forrás adatbázis nem található: ${file}`)
  // A csak-olvasható megnyitás a legfontosabb védelem: az ETL akkor sem tud
  // írni, ha véletlenül egy éles fájlra mutatnál.
  return new Database(file, { readonly: true, fileMustExist: true })
}

/**
 * A cél adatbázist a VALÓDI v4 migrációk építik fel — kézzel írt DDL nincs.
 *
 * A migrálás után a nyilvántartást a journal TAG-jeire cseréljük: a drizzle
 * migrátora tartalom-hasht ír a `__drizzle_migrations.hash` mezőbe, az API saját
 * futtatója (`apps/api/src/db/migrate.ts`) viszont a taget olvassa onnan. Enélkül
 * az API az első induláskor mind a három migrációt újra végigfuttatná (92 „már
 * alkalmazva” figyelmeztetés és egy fölösleges indulás előtti mentés).
 */
function buildTarget(workFile: string, migrationsFolder: string): Db {
  for (const suffix of ['', '-wal', '-shm']) {
    const candidate = `${workFile}${suffix}`
    if (fs.existsSync(candidate)) fs.rmSync(candidate)
  }
  // Az elgépelt --cel némán egész könyvtárfát húzna fel — legalább szóljunk róla.
  const parent = path.dirname(workFile)
  if (!fs.existsSync(parent)) out(`[migrate] FIGYELEM: a cél szülőkönyvtára nem létezett, létrehozom: ${parent}`)
  fs.mkdirSync(parent, { recursive: true })
  if (!fs.existsSync(migrationsFolder)) throw new Error(`A v4 migrációs mappa nem található: ${migrationsFolder}`)
  const db = new Database(workFile)
  db.pragma('journal_mode = WAL')
  migrate(drizzle(db), { migrationsFolder })

  const journal = JSON.parse(fs.readFileSync(path.join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as {
    entries?: { idx: number; tag: string }[]
  }
  const tags = [...(journal.entries ?? [])].sort((a, b) => a.idx - b.idx).map((entry) => entry.tag)
  // A tábla is az API alakjában épül újra (ld. ensureMigrationsTable): a drizzle
  // `SERIAL PRIMARY KEY`-je SQLite-ban NULL id-ket enged, amikre az `ORDER BY id`
  // már nem determinisztikus.
  db.exec(
    'DROP TABLE IF EXISTS __drizzle_migrations;' +
      'CREATE TABLE __drizzle_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL UNIQUE, created_at NUMERIC)',
  )
  const insert = db.prepare('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)')
  for (const tag of tags) insert.run(tag, Date.now())

  db.pragma('foreign_keys = ON')
  return db
}

export function main(argv?: string[]): number {
  const options = readOptions(argv)

  if (options.targetFile !== null) {
    if (options.sourceFile === options.targetFile) {
      err('[migrate] A forrás és a cél nem lehet ugyanaz a fájl.')
      return 1
    }
    if (fs.existsSync(options.targetFile) && !options.overwrite) {
      err(`[migrate] A cél fájl már létezik: ${options.targetFile}`)
      err('[migrate] Add meg a --felulir kapcsolót, ha TÉNYLEG felül akarod írni. Semmi nem történt.')
      return 1
    }
  }

  const decisions = readDecisions(options.decisionsFile)
  // Próbafuttatásnál cél nélkül is kell egy építési hely — eldobható mappába.
  const scratchDir = options.targetFile === null ? fs.mkdtempSync(path.join(os.tmpdir(), 'produktivpro-etl-')) : null
  const workFile = options.targetFile !== null ? `${options.targetFile}.epito` : path.join(scratchDir!, 'epito.sqlite')
  const reportFile = options.reportFile ?? path.join(scratchDir!, 'migration-report.md')

  out(`[migrate] ETL v${APP_VERSION}`)
  out(`[migrate] forrás (csak olvasás): ${options.sourceFile}`)
  out(
    `[migrate] cél:                   ${options.targetFile ?? '(nincs — próbafuttatás eldobható mappába épít)'}` +
      `${options.targetFile !== null && options.dryRun ? '  (próbafuttatás — nem jön létre)' : ''}`,
  )
  out(`[migrate] riport:                ${reportFile}`)

  const source = openSource(options.sourceFile)
  const target = buildTarget(workFile, options.migrationsFolder)
  // Csak akkor kerül a helyére a cél adatbázis, ha ez igazra vált. Kivétel
  // esetén is hamis marad — tehát félkész fájl soha nem marad hátra.
  let publish = false
  const reporter = createReporter({
    appVersion: APP_VERSION,
    sourceFile: options.sourceFile,
    targetFile: options.targetFile ?? '(nincs — próbafuttatás)',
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

    const customerRows = source.prepare(`SELECT * FROM "customers"`).all() as Row[]
    const customerIndex = buildNameIndex(
      customerRows.map((row) => ({ id: String(row.id), name: String(row.name ?? '') })),
    )
    const customerRowById = new Map(customerRows.map((row) => [String(row.id), row]))
    const merged = resolveDuplicateCustomers(
      reporter,
      customerIndex,
      customerRowById,
      decisions.duplicateCustomers,
    )
    decisions.duplicateCustomers = merged.decisions
    reporter.report.duplicateNames = customerIndex.duplicates.map((dup) => ({
      ...dup,
      resolvedTo: merged.decisions[dup.key] ?? null,
    }))
    const customerNameById = new Map(customerRows.map((row) => [String(row.id), String(row.name ?? '')]))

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
      droppedCustomers: merged.dropped,
      productIndex,
      statusCounts: new Map(),
      languageCounts: new Map(),
    }

    // Egyetlen tranzakció: vagy minden bekerül, vagy semmi.
    target.transaction(() => {
      for (const plan of PLANS) runPlan(ctx, plan)
      migrateMaintenance(ctx)
      const candidates = collectBindings(ctx)
      const inUse = templateKindsInUse(ctx, candidates)
      const knownTemplates = migrateTemplates(ctx, inUse)
      migrateTemplateBindings(ctx, candidates, knownTemplates)
      migrateSequences(ctx)
      migrateAttendance(ctx)
    })()

    // Melyik régi állapotból hány sor lett melyik újjá (53. döntés).
    for (const [key, count] of [...ctx.statusCounts].sort((a, b) => a[0].localeCompare(b[0], 'hu'))) {
      reporter.note(`orders.status képzés: ${key} — ${count} sor`)
    }
    // Melyik régi nyelv-alakból hány vevő lett melyik kanonikus kóddá.
    for (const [key, count] of [...ctx.languageCounts].sort((a, b) => a[0].localeCompare(b[0], 'hu'))) {
      reporter.note(`customers.language képzés: ${key} — ${count} sor`)
    }

    for (const [table, reason] of Object.entries(SKIPPED_TABLES)) {
      reporter.skippedTable({ table, rows: tableExists(source, table) ? tableCount(source, table) : 0, reason })
    }
    checkUnplannedSourceTables(ctx)
    warnAboutTrashRetention(ctx, options.trashRetentionDays)

    const failures = gateFailures(reporter.report)
    fs.mkdirSync(path.dirname(reportFile), { recursive: true })
    fs.writeFileSync(reportFile, renderReport(reporter.report), 'utf8')
    out(`[migrate] riport kiírva: ${reportFile}`)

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
      err(`[migrate] részletek: ${reportFile}`)
      return 1
    }

    publish = true
    return 0
  } finally {
    if (source.open) source.close()
    if (target.open) target.close()
    if (publish && options.targetFile !== null) {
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
    // Az eldobható mappát NEM töröljük: a riport benne van, és az a futtatás
    // egyetlen kimenete. Csak az építési fájlok tűnnek el (fent).
  }
}

// Csak közvetlen futtatáskor indul — a teszt így importálhatja a PLANS-t.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main()
  } catch (error) {
    err(`[migrate] HIBA: ${error instanceof Error ? error.message : String(error)}`)
    if (error instanceof Error && error.stack) err(error.stack)
    process.exitCode = 1
  }
}
