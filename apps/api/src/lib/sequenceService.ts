/**
 * Szerver-oldali sorszám-foglalás (terv 2.2.5).
 *
 * A v3.5.1-ben a KLIENS számolta a következő számot az összes jegy
 * maximumából (+1). Két gép egyidejű exportja ugyanazt a `SZL0042`-t adta, és a
 * duplikátum csak a vevőnél derült ki. Innentől a foglalás egyetlen atomi
 * `UPDATE ... RETURNING` a `document_sequences` táblán, tranzakcióban.
 *
 * Egy formátum van: `SZL0001` / `CMR0001`. (A v3 harmadik, `SZL-2025-0001`
 * alakja és a halott `customer_sequences` tábla törölve.)
 */
import Database from 'better-sqlite3'
import { getSqlite } from '../db/connection.js'
import { DOCUMENT_SEQUENCE_KINDS } from '../db/schema.js'
import { InternalError } from './errors.js'

export type DocumentSequenceKind = (typeof DOCUMENT_SEQUENCE_KINDS)[number]

/** Fajta → sorszám-előtag. Teljes térkép: új fajta fordítási hibát ad. */
const PREFIX: Record<DocumentSequenceKind, string> = {
  delivery: 'SZL',
  cmr: 'CMR',
}

/**
 * `SZL0001` alak. Négy számjegyre tölt, de nem csonkol: a 10000. jegy
 * `SZL10000` lesz, nem `SZL0000` — a nyomtatott sorszám sosem ütközhet.
 */
export function formatSequence(kind: DocumentSequenceKind, value: number): string {
  return `${PREFIX[kind]}${String(value).padStart(4, '0')}`
}

const SEED_SQL = `INSERT OR IGNORE INTO document_sequences (kind, next, updated_at) VALUES (?, 1, ?)`
const BUMP_SQL = `
  UPDATE document_sequences
     SET next = next + 1, updated_at = ?
   WHERE kind = ?
  RETURNING next - 1 AS allocated
`

/**
 * A KÖVETKEZŐ sorszám kiosztása, formázva.
 *
 * Az `IMMEDIATE` tranzakció azonnal írózárat kér: két folyamat (vagy két
 * kapcsolat) nem tud egyszerre beolvasni-növelni. A `RETURNING next - 1`
 * ugyanabban az utasításban adja vissza a MOST kiosztott értéket, tehát
 * olvasás és írás közé sem fér be senki.
 *
 * A hívó saját tranzakciójából is hívható: a better-sqlite3 ilyenkor
 * SAVEPOINT-ot használ, így a sorszám a fő művelet visszagörgetésekor sem
 * marad elhasználva.
 */
export function allocateSequence(
  kind: DocumentSequenceKind,
  sqlite: Database.Database = getSqlite(),
): string {
  const allocate = sqlite.transaction((k: DocumentSequenceKind): number => {
    const now = new Date().toISOString()
    sqlite.prepare(SEED_SQL).run(k, now)
    const row = sqlite.prepare(BUMP_SQL).get(now, k) as { allocated?: number } | undefined
    if (row === undefined || typeof row.allocated !== 'number') {
      throw new InternalError('A sorszám kiosztása nem sikerült — próbáld újra.', {
        context: { kind: k },
      })
    }
    return row.allocated
  })
  return formatSequence(kind, allocate.immediate(kind))
}
