/**
 * SQLite kapcsolat (better-sqlite3 + Drizzle) — egy példány a folyamatban.
 *
 * SZABÁLY: ez a modul NEM olvas configot. Az útvonalat a `bootstrap.ts` adja át
 * a `config.databaseFile`-ból, így itt nem születhet második alapérték (a v3-ban
 * a `config.ts` `./data/...`-t, a `routes/backup.ts` `/data/...`-t használt, és
 * dev-ben a mentés-letöltő más fájlt keresett, mint amit az app írt).
 *
 * SZABÁLY: `console.*` tilos — minden napló a hívótól kapott pino-példányon megy.
 *
 * MEGJEGYZÉS a fejléc-ellenőrzésről: a `config.ts` a `config.databaseFile`-ra
 * MÁR elvégzi ugyanezt a vizsgálatot indulláskor (fail-fast, mielőtt a bootstrap
 * egyáltalán lefutna) — az a tényleges éles fájlt védi. Ez a modul viszont
 * szándékosan config-mentes és közvetlenül, tetszőleges útvonallal hívható
 * (lásd a tesztet), ezért NEM támaszkodhat a config-beli ellenőrzésre: saját
 * maga végzi el, ugyanazzal a 16 bájtos, NUL-lal záruló fejléc-konstanssal, amit
 * a config.ts használ. A két hely tehát tudatosan kettőzött védelem (a config a
 * production-útvonalat védi induláskor, ez a modul pedig minden hívóját, hiszen
 * bármilyen útvonallal meghívható), nem két eltérő implementáció.
 */
import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { closeSync, mkdirSync, openSync, readSync, statSync } from 'node:fs'
import path from 'node:path'
import type { Logger } from 'pino'
import * as schema from './schema.js'

export type AppDb = BetterSQLite3Database<typeof schema>

/** Minden SQLite-fájl első 16 bájtja pontosan ez (ld. config.ts SQLITE_HEADER). */
const SQLITE_HEADER = 'SQLite format 3\0'

/** Az adatbázis-fájl maga alkalmatlan (nem SQLite, nem fájl, olvashatatlan). */
export class DatabaseFileError extends Error {
  readonly code = 'INTEGRITY' as const
  constructor(message: string) {
    super(message)
    this.name = 'DatabaseFileError'
  }
}

let sqliteRef: Database.Database | null = null
let dbRef: AppDb | null = null

export interface OpenResult {
  sqlite: Database.Database
  db: AppDb
  /** true, ha a fájl most jött létre (nem létezett, vagy 0 bájt volt). */
  created: boolean
  file: string
}

interface FileInfo {
  exists: boolean
  empty: boolean
  size: number
  header: string
}

function inspectFile(file: string): FileInfo {
  let st
  try {
    st = statSync(file)
  } catch (err) {
    // A hiányzó fájl normál eset: ilyenkor ÚJ adatbázis jön létre.
    // Minden más statSync-hiba (pl. EACCES jogosultsági hiba) viszont VALÓDI hiba —
    // ha azt is "új adatbázis"-ként kezelnénk, a jogosultsági probléma csak jóval
    // később, a `new Database(...)` hívásnál bukna ki, félrevezető üzenettel.
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw new DatabaseFileError(
        `[db] az adatbázisfájl nem vizsgálható: ${file} — ${(err as Error).message}`
      )
    }
    return { exists: false, empty: true, size: 0, header: '' }
  }
  if (!st.isFile()) {
    throw new DatabaseFileError(
      `[db] az adatbázis-útvonal nem közönséges fájl: ${file} — ellenőrizd a DATABASE_FILE értékét`
    )
  }
  if (st.size === 0) return { exists: true, empty: true, size: 0, header: '' }

  const fd = openSync(file, 'r')
  try {
    const buf = Buffer.alloc(16)
    const read = readSync(fd, buf, 0, 16, 0)
    return {
      exists: true,
      empty: false,
      size: st.size,
      header: buf.subarray(0, read).toString('latin1'),
    }
  } finally {
    closeSync(fd)
  }
}

/**
 * Megnyitja (vagy létrehozza) az adatbázist, és beállítja a pragmákat.
 * Idempotens: másodszor hívva ugyanazt a példányt adja vissza.
 */
export function openDatabase(file: string, log: Logger): OpenResult {
  const resolved = path.resolve(file)

  if (sqliteRef && dbRef) {
    if (path.resolve(sqliteRef.name) !== resolved) {
      throw new DatabaseFileError(
        `[db] már meg van nyitva egy másik adatbázis: ${sqliteRef.name} — előbb zárd le (closeDatabase)`
      )
    }
    return { sqlite: sqliteRef, db: dbRef, created: false, file: resolved }
  }

  const info = inspectFile(resolved)
  if (info.exists && !info.empty && info.header !== SQLITE_HEADER) {
    throw new DatabaseFileError(
      `[db] a fájl nem SQLite adatbázis (hiányzik a 'SQLite format 3' fejléc): ${resolved} — ` +
        'rossz DATABASE_FILE értéket adtál meg, vagy a fájl sérült'
    )
  }

  const created = !info.exists || info.empty
  mkdirSync(path.dirname(resolved), { recursive: true })

  const conn = new Database(resolved)
  // A pragmák SORRENDJE kötött: a WAL-váltás után van értelme a synchronous-nak,
  // a foreign_keys pedig SQLite-ban alapból KI van kapcsolva.
  conn.pragma('journal_mode = WAL')
  conn.pragma('synchronous = NORMAL')
  conn.pragma('foreign_keys = ON')
  conn.pragma('busy_timeout = 5000')

  const mode = String(conn.pragma('journal_mode', { simple: true }) ?? '')
  if (mode.toLowerCase() !== 'wal') {
    log.warn(
      `[db] a WAL mód NEM aktiválódott (journal_mode=${mode}) — hálózati meghajtón fut az adatfájl? ` +
        'Egyidejű olvasás-írás mellett SQLITE_BUSY hibákra számíts.'
    )
  }

  sqliteRef = conn
  dbRef = drizzle(conn, { schema, logger: false })

  if (created) {
    log.info(`[db] ÚJ, üres adatbázis jön létre: ${resolved}`)
  } else {
    log.info(
      `[db] meglévő adatbázis megnyitva: ${resolved} (${(info.size / 1024 / 1024).toFixed(1)} MB)`
    )
  }

  return { sqlite: conn, db: dbRef, created, file: resolved }
}

/** A nyers better-sqlite3 kapcsolat. Csak `openDatabase` után használható. */
export function getSqlite(): Database.Database {
  if (!sqliteRef) {
    throw new DatabaseFileError(
      '[db] az adatbázis még nincs megnyitva — a bootstrap() előtt nem szabad lekérdezni'
    )
  }
  return sqliteRef
}

/** A Drizzle-példány. Csak `openDatabase` után használható. */
export function getDb(): AppDb {
  if (!dbRef) {
    throw new DatabaseFileError(
      '[db] az adatbázis még nincs megnyitva — a bootstrap() előtt nem szabad lekérdezni'
    )
  }
  return dbRef
}

/** `PRAGMA quick_check` — 'ok', ha a fájl épnek látszik. */
export function quickCheck(conn: Database.Database = getSqlite()): string {
  const rows = conn.pragma('quick_check') as Array<Record<string, unknown>>
  const first = rows[0]
  if (!first) return 'ok'
  return String(Object.values(first)[0] ?? 'ok')
}

/**
 * Lezárja a kapcsolatot. Előtte WAL-checkpointot futtat, hogy ne maradjon
 * -wal/-shm szemét, és a mentések teljes állományt lássanak.
 */
export function closeDatabase(log?: Logger): void {
  if (!sqliteRef) return
  try {
    sqliteRef.pragma('wal_checkpoint(TRUNCATE)')
  } catch (err) {
    log?.warn({ err }, '[db] a WAL-checkpoint nem sikerült a lezárás előtt')
  }
  sqliteRef.close()
  sqliteRef = null
  dbRef = null
  log?.info('[db] adatbázis-kapcsolat lezárva')
}

/** Ennyit várunk a szabályos leállásra, mielőtt mindenképp kilépünk. */
const GRACEFUL_SHUTDOWN_TIMEOUT_MS = 5000

/**
 * SIGTERM/SIGINT kezelő regisztrálása.
 *
 * A v3.5.1-ben nem volt ilyen kezelő (0 találat `SIGTERM`/`SIGINT`-re) —
 * egy konténer-leállítás (`docker stop`) így a WAL-checkpoint nélkül,
 * kapkodva zárta le a folyamatot, és `-wal`/`-shm` szemetet hagyott az
 * adatfájl mellett. Itt a `closeDatabase` fut le a jel érkezésekor, ami a
 * checkpointot is elvégzi.
 *
 * A `bootstrap()` egyszer, indításkor hívja; a visszaadott leiratkozó
 * függvény kizárólag teszteknek kell, hogy ne maradjon process-listener a
 * vizsgálatok között.
 */
export function registerGracefulShutdown(
  log: Logger,
  onShutdown?: () => void | Promise<void>
): () => void {
  let shuttingDown = false

  const handler = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return
    shuttingDown = true

    log.info(`[shutdown] ${signal} — kapcsolat lezárása és kilépés`)

    // Vészfék: ha a leállás beragad, akkor is kilépünk.
    const timer = setTimeout(() => process.exit(0), GRACEFUL_SHUTDOWN_TIMEOUT_MS)
    timer.unref()

    void Promise.resolve()
      .then(() => onShutdown?.())
      .catch((err: unknown) => {
        log.error({ err }, '[shutdown] a leállás közbeni teendő hibára futott')
      })
      .finally(() => {
        closeDatabase(log)
        clearTimeout(timer)
        process.exit(0)
      })
  }

  process.on('SIGTERM', handler)
  process.on('SIGINT', handler)

  return () => {
    process.off('SIGTERM', handler)
    process.off('SIGINT', handler)
  }
}
