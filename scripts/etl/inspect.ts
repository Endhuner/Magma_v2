/**
 * Forrás- és cél-adatbázis felderítése.
 *
 * Két dolgot csinál, és mindkettőt azért, mert a terv szerint az ETL-nek
 * FEL KELL ISMERNIE a hiányosságokat, nem feltételeznie:
 *  - a forrás séma lemaradásának kimutatása (hiányzó tábla/oszlop),
 *  - a névfeloldás indexei, a duplikált nevek külön kigyűjtésével.
 */
import { normalizeName } from './convert.js'

/** A `PRAGMA table_info` egy sora. */
export type ColumnInfo = {
  name: string
  type: string
  notnull: number
  dflt_value: string | null
  pk: number
}

/** Minimális adatbázis-felület — csak amit ez a modul használ (better-sqlite3). */
export type SqliteLike = {
  prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown }
}

/**
 * A forrásban ELVÁRT séma-elemek, migrációnként.
 *
 * A rendelkezésre álló júliusi másolat ezekkel van lemaradva; a listát
 * bővíteni kell, ha a v3.5.1 újabb migrációt kap.
 */
export type SourceFeature = {
  table: string
  column?: string
  migration: string
  reason: string
}

export const EXPECTED_SOURCE_FEATURES: readonly SourceFeature[] = [
  { table: 'tools', migration: '0026_tools', reason: 'szerszám-nyilvántartás' },
  { table: 'tools', column: 'currency', migration: '0027_tools_currency', reason: 'szerszám pénznem' },
  {
    table: 'delivery_notes',
    column: 'shipped_quantities',
    migration: '0028_delivery_shipped',
    reason: 'rész-szállítási mennyiségek',
  },
]

export function tableExists(db: SqliteLike, table: string): boolean {
  const row = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(table) as { name?: string } | undefined
  return Boolean(row?.name)
}

export function tableColumns(db: SqliteLike, table: string): ColumnInfo[] {
  return db.prepare(`PRAGMA table_info("${table}")`).all() as ColumnInfo[]
}

export function tableCount(db: SqliteLike, table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS c FROM "${table}"`).get() as { c: number }
  return row.c
}

/** Az elvárt, de a forrásból hiányzó séma-elemek. */
export function missingSourceFeatures(db: SqliteLike): SourceFeature[] {
  const missing: SourceFeature[] = []
  for (const feature of EXPECTED_SOURCE_FEATURES) {
    if (!tableExists(db, feature.table)) {
      if (!feature.column) missing.push(feature)
      // Hiányzó tábla esetén az oszlopát nem jelentjük külön — a tábla hiánya elnyeli.
      continue
    }
    if (!feature.column) continue
    const columns = tableColumns(db, feature.table).map((c) => c.name)
    if (!columns.includes(feature.column)) missing.push(feature)
  }
  return missing
}

// ----------------------------------------------------------------------
// Névfeloldás
// ----------------------------------------------------------------------

export type NamedRow = { id: string; name: string }

export type DuplicateName = {
  /** A normalizált kulcs — ezzel hivatkozik rá a döntés-fájl. */
  key: string
  /** Az első előfordulás eredeti írásmódja, hogy ember is felismerje. */
  name: string
  ids: string[]
}

export type NameIndex = {
  byKey: Map<string, string[]>
  displayByKey: Map<string, string>
  duplicates: DuplicateName[]
}

/** Név → id index. Az azonos normalizált nevű rekordokat külön is kigyűjti. */
export function buildNameIndex(rows: NamedRow[]): NameIndex {
  const byKey = new Map<string, string[]>()
  const displayByKey = new Map<string, string>()
  for (const row of rows) {
    const key = normalizeName(row.name)
    if (key === '') continue
    const ids = byKey.get(key)
    if (ids) ids.push(row.id)
    else {
      byKey.set(key, [row.id])
      displayByKey.set(key, row.name)
    }
  }
  const duplicates: DuplicateName[] = []
  for (const [key, ids] of byKey) {
    if (ids.length > 1) duplicates.push({ key, name: displayByKey.get(key) ?? key, ids })
  }
  duplicates.sort((a, b) => a.key.localeCompare(b.key, 'hu'))
  return { byKey, displayByKey, duplicates }
}

export type ResolveResult = { ok: true; id: string } | { ok: false; error: string }

/**
 * Név feloldása azonosítóra.
 *
 * Duplikált névnél NEM választunk magunktól: kézi döntés kell
 * (`--dontesek` fájl), különben az ETL megáll. Egy rosszul választott
 * vevő az összes hozzá tartozó rendelést átírná.
 */
export function resolveByName(
  index: NameIndex,
  rawName: unknown,
  decisions: Record<string, string> = {},
): ResolveResult {
  const key = normalizeName(rawName)
  if (key === '') return { ok: false, error: 'üres név' }
  const ids = index.byKey.get(key)
  if (!ids || ids.length === 0) return { ok: false, error: 'nincs ilyen nevű rekord' }
  if (ids.length === 1) return { ok: true, id: ids[0]! }
  const chosen = decisions[key]
  if (!chosen) {
    return { ok: false, error: `duplikált név ${ids.length} rekorddal — kézi döntés kell (kulcs: "${key}")` }
  }
  if (!ids.includes(chosen)) {
    return { ok: false, error: `a döntésben megadott azonosító (${chosen}) nem tartozik ehhez a névhez` }
  }
  return { ok: true, id: chosen }
}

// ----------------------------------------------------------------------
// Termék-párosítás
// ----------------------------------------------------------------------

export type ProductRow = {
  id: string
  customerId: string
  productName: string
  drawingNumber: string
}

export type ProductIndex = {
  byId: Set<string>
  byCustomerAndName: Map<string, string[]>
}

const productKey = (customerId: string, name: unknown) => `${customerId}|${normalizeName(name)}`

export function buildProductIndex(rows: ProductRow[]): ProductIndex {
  const byId = new Set<string>()
  const byCustomerAndName = new Map<string, string[]>()
  for (const row of rows) {
    byId.add(row.id)
    for (const name of [row.productName, row.drawingNumber]) {
      const key = productKey(row.customerId, name)
      if (key.endsWith('|')) continue
      const ids = byCustomerAndName.get(key)
      if (ids) {
        if (!ids.includes(row.id)) ids.push(row.id)
      } else byCustomerAndName.set(key, [row.id])
    }
  }
  return { byId, byCustomerAndName }
}

/**
 * Rendelés → termék párosítás.
 *
 * Elsődlegesen a meglévő `product_id`; ha az üres vagy árva, akkor a
 * vevő + terméknév/megnevezés páros. Több találat = HIBA, nem az első.
 */
export function resolveProduct(
  index: ProductIndex,
  input: { productId: unknown; customerId: string; productName: unknown; designation: unknown },
): ResolveResult {
  const direct = typeof input.productId === 'string' ? input.productId.trim() : ''
  if (direct !== '') {
    if (index.byId.has(direct)) return { ok: true, id: direct }
    return { ok: false, error: `a product_id (${direct}) nem létező termékre mutat` }
  }
  for (const name of [input.productName, input.designation]) {
    const key = productKey(input.customerId, name)
    if (key.endsWith('|')) continue
    const ids = index.byCustomerAndName.get(key)
    if (!ids || ids.length === 0) continue
    if (ids.length > 1) {
      return { ok: false, error: `a vevő + név páros ${ids.length} termékre illeszkedik — kézi döntés kell` }
    }
    return { ok: true, id: ids[0]! }
  }
  return { ok: false, error: 'nincs product_id, és a vevő + név páros sem talál terméket' }
}
