/**
 * Migráció-futtató háromirányú drift-ellenőrzéssel.
 *
 * A három forrás, aminek egybe kell esnie:
 *   1. a migrációs mappa `.sql` fájljai,
 *   2. a `meta/_journal.json` bejegyzései,
 *   3. a `__drizzle_migrations` táblában nyilvántartott alkalmazások.
 *
 * A v3-ban ez az összevetés nem létezett: az árva `.sql` fájlról (ami nincs a
 * journalban, tehát SOHA nem futna le) semmilyen jelzés nem volt, a migráció
 * pedig csak a konténer indítószkriptjéből futott.
 *
 * SZABÁLY: árva fájl és hiányzó fájl külön hibaosztály, mindkettő fail-fast.
 * SZABÁLY: alkalmazatlan migráció előtt online mentés (`.backup()`), NEM `cp` —
 * a v3 shell-mentése a WAL-társfájl nélkül másolt, tehát fél állományt mentett.
 *
 * SZABÁLY (00-dontesek.md 6. döntés): a migrációs mappa EGYETLEN alapértéke
 * `config.migrationsDir` — itt nem születhet második, beírt relatív útvonal.
 */
import type BetterSqlite3 from 'better-sqlite3'
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import type { Logger } from 'pino'
import { config } from '../config.js'

const TRACKING_TABLE = '__drizzle_migrations'

/** A migrációs készlet maga hibás (hiányzó mappa, olvashatatlan journal). */
export class MigrationSetupError extends Error {
  readonly code = 'INTEGRITY' as const
  constructor(message: string) {
    super(message)
    this.name = 'MigrationSetupError'
  }
}

/** Közös ős a drift-hibáknak, hogy a hívó egyben is elkaphassa őket. */
export class MigrationDriftError extends Error {
  readonly code = 'INTEGRITY' as const
  constructor(
    message: string,
    readonly tags: string[]
  ) {
    super(message)
    this.name = 'MigrationDriftError'
  }
}

/** Van `.sql` fájl, de nincs journal-bejegyzése — sosem futna le. */
export class OrphanMigrationFileError extends MigrationDriftError {
  constructor(tags: string[]) {
    super(
      `[migrate] árva migrációs fájl (nincs a meta/_journal.json-ban, tehát SOHA nem fut le): ${tags.join(', ')} — ` +
        'vedd fel a journalba, vagy töröld a fájlt',
      tags
    )
    this.name = 'OrphanMigrationFileError'
  }
}

/** Van journal-bejegyzés, de nincs hozzá `.sql` fájl. */
export class MissingMigrationFileError extends MigrationDriftError {
  constructor(tags: string[]) {
    super(
      `[migrate] hiányzó migrációs fájl (a meta/_journal.json hivatkozik rá, de a .sql nincs meg): ${tags.join(', ')} — ` +
        'állítsd vissza a fájlt a verziókezelőből',
      tags
    )
    this.name = 'MissingMigrationFileError'
  }
}

/**
 * A migráció ELŐTTI mentés nem készült el — a migráció ilyenkor el sem indul.
 *
 * A 0003 óta a migrációk nem kizárólag additívak (tábla-újraépítés + adat-
 * átképzés), így egy SIKERES, de rosszul képző futásból a mentés az egyetlen
 * visszaút. Mentés nélkül nem vállaljuk.
 */
export class MigrationBackupError extends Error {
  readonly code = 'INTEGRITY' as const
  constructor(backupDir: string, cause: unknown) {
    super(
      `[migrate] a migráció ELŐTTI mentés nem sikerült (${backupDir}): ` +
        `${cause instanceof Error ? cause.message : String(cause)} — a migrációk a 0003 óta nem ` +
        'kizárólag additívak (tábla-újraépítés), ezért mentés nélkül nem futnak le. ' +
        'Tedd írhatóvá a mentési mappát, vagy állítsd a BACKUP_DIR-t egy írható helyre.'
    )
    this.name = 'MigrationBackupError'
    this.cause = cause
  }
}

/** Egy migráció SQL-je szállt el. */
export class MigrationFailedError extends Error {
  readonly code = 'INTEGRITY' as const
  constructor(
    readonly tag: string,
    cause: unknown
  ) {
    super(
      `[migrate] a(z) ${tag} migráció hibára futott: ${cause instanceof Error ? cause.message : String(cause)}`
    )
    this.name = 'MigrationFailedError'
    this.cause = cause
  }
}

export interface MigrationStatus {
  /** A mappában talált `.sql` fájlok tagjei, ábécésorrendben. */
  files: string[]
  /** A journal bejegyzései, futtatási sorrendben. */
  journal: string[]
  /** A `__drizzle_migrations` szerint alkalmazott tagek. */
  applied: string[]
  /** Journalban van, fájl is van, de még nincs alkalmazva. */
  pending: string[]
  /** Fájl van, journal-bejegyzés nincs. */
  orphanFiles: string[]
  /** Journal-bejegyzés van, fájl nincs. */
  missingFiles: string[]
  /** Alkalmazva van, de a journal nem ismeri (újabb DB régebbi kóddal). */
  unknownApplied: string[]
  /** true, ha nincs semmilyen eltérés. */
  ok: boolean
}

interface JournalEntry {
  idx: number
  tag: string
  when?: number
}

function readJournal(dir: string): string[] {
  if (!existsSync(dir)) {
    throw new MigrationSetupError(
      `[migrate] a migrációs mappa nem létezik: ${dir} — futtasd: npm run db:generate -w @produktivpro/api`
    )
  }
  const journalPath = path.join(dir, 'meta', '_journal.json')
  if (!existsSync(journalPath)) {
    throw new MigrationSetupError(
      `[migrate] hiányzik a migrációs journal: ${journalPath} — futtasd: npm run db:generate -w @produktivpro/api`
    )
  }
  let parsed: { entries?: JournalEntry[] }
  try {
    parsed = JSON.parse(readFileSync(journalPath, 'utf-8')) as { entries?: JournalEntry[] }
  } catch (err) {
    throw new MigrationSetupError(
      `[migrate] a journal nem olvasható JSON: ${journalPath} — ${err instanceof Error ? err.message : String(err)}`
    )
  }
  if (!Array.isArray(parsed.entries)) {
    throw new MigrationSetupError(`[migrate] a journal 'entries' tömbje hiányzik: ${journalPath}`)
  }
  return [...parsed.entries]
    .sort((a, b) => a.idx - b.idx)
    .map((e) => {
      if (typeof e.tag !== 'string' || e.tag.length === 0) {
        throw new MigrationSetupError(
          `[migrate] érvénytelen journal-bejegyzés (hiányzó 'tag'): ${JSON.stringify(e)}`
        )
      }
      return e.tag
    })
}

function readSqlFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => f.slice(0, -4))
    .sort()
}

function trackingTableExists(sqlite: BetterSqlite3.Database): boolean {
  const row = sqlite
    .prepare(`SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(TRACKING_TABLE) as { present: number } | undefined
  return Boolean(row)
}

/** Létrehozza a nyilvántartó táblát, ha még nincs. */
export function ensureMigrationsTable(sqlite: BetterSqlite3.Database): void {
  sqlite.exec(
    `CREATE TABLE IF NOT EXISTS ${TRACKING_TABLE} (` +
      'id INTEGER PRIMARY KEY AUTOINCREMENT, ' +
      'hash TEXT NOT NULL UNIQUE, ' +
      'created_at NUMERIC)'
  )
}

function readApplied(sqlite: BetterSqlite3.Database): string[] {
  if (!trackingTableExists(sqlite)) return []
  const rows = sqlite
    .prepare(`SELECT hash FROM ${TRACKING_TABLE} ORDER BY id`)
    .all() as Array<{ hash: string }>
  return rows.map((r) => r.hash)
}

/**
 * Csak OLVAS: a `/api/v1/ready` és a `npm run doctor` is ezt hívja, ezért
 * szándékosan nem hozza létre a nyilvántartó táblát.
 *
 * FIGYELEM tesztíróknak: a `dir` alapértéke `config.migrationsDir`, a `config`
 * singleton viszont tesztkörnyezetben `null` (ld. a config.ts tesztkapuját).
 * Tesztből MINDIG adj át explicit `dir`-t — enélkül kriptikus TypeError-t kapsz
 * a beszédes MigrationSetupError helyett.
 */
export function inspectMigrations(
  sqlite: BetterSqlite3.Database,
  dir: string = config.migrationsDir
): MigrationStatus {
  const journal = readJournal(dir)
  const files = readSqlFiles(dir)
  const applied = readApplied(sqlite)

  const journalSet = new Set(journal)
  const fileSet = new Set(files)
  const appliedSet = new Set(applied)

  const orphanFiles = files.filter((t) => !journalSet.has(t))
  const missingFiles = journal.filter((t) => !fileSet.has(t))
  const pending = journal.filter((t) => fileSet.has(t) && !appliedSet.has(t))
  const unknownApplied = applied.filter((t) => !journalSet.has(t))

  return {
    files,
    journal,
    applied,
    pending,
    orphanFiles,
    missingFiles,
    unknownApplied,
    ok: orphanFiles.length === 0 && missingFiles.length === 0 && pending.length === 0,
  }
}

/** Fail-fast az árva és a hiányzó fájlokra. */
export function assertNoStructuralDrift(status: MigrationStatus): void {
  if (status.orphanFiles.length > 0) throw new OrphanMigrationFileError(status.orphanFiles)
  if (status.missingFiles.length > 0) throw new MissingMigrationFileError(status.missingFiles)
}

/**
 * Online mentés a migráció ELŐTT.
 *
 * `better-sqlite3` `.backup()` — konzisztens másolatot ad futó kapcsolat mellett
 * is. A `cp` WAL módban a -wal társfájl nélkül másol, tehát a legutóbbi
 * tranzakciókat elveszti.
 */
export async function backupBeforeMigration(
  sqlite: BetterSqlite3.Database,
  backupDir: string,
  log: Logger
): Promise<string> {
  mkdirSync(backupDir, { recursive: true })
  const stamp = new Date()
    .toISOString()
    .replace(/\.\d+Z$/, '')
    .replace(/[-:]/g, '')
    .replace('T', '_')
  const dest = path.join(backupDir, `produktivpro_${stamp}_migracio-elott.sqlite`)
  await sqlite.backup(dest)
  log.info(`[migrate] mentés a migráció előtt: ${dest}`)
  return dest
}

/**
 * „Már korábban alkalmazva" jellegű SQLite-hibák — idempotencia miatt tűrjük.
 *
 * ponytail: hibaüzenet-tartalom alapú heurisztika. A better-sqlite3 nem ad külön
 * hibakódot erre az esetre, ezért a szövegre kell szűrni. Plafonja: ha az SQLite
 * valaha átfogalmazza ezeket az üzeneteket, a tolerancia némán megszűnik, és egy
 * újrafuttatott migráció hibára fut. Felfelé vezető út: a migrációk írása
 * `IF NOT EXISTS` alakban, hogy a tolerancia egyáltalán ne kelljen.
 */
function isAlreadyApplied(message: string): boolean {
  return message.includes('duplicate column name') || message.includes('already exists')
}

export interface RunMigrationsOptions {
  sqlite: BetterSqlite3.Database
  log: Logger
  /** A mentések mappája. Ha nincs megadva, nem készül mentés. */
  backupDir?: string
  dir?: string
}

/**
 * Lefuttatja az alkalmazatlan migrációkat. Fail-fast minden drift-esetre.
 * A visszatérő állapot a `/api/v1/ready` válaszába kerül.
 */
export async function runMigrations(opts: RunMigrationsOptions): Promise<MigrationStatus> {
  const { sqlite, log, backupDir } = opts
  const dir = opts.dir ?? config.migrationsDir

  ensureMigrationsTable(sqlite)
  const before = inspectMigrations(sqlite, dir)
  assertNoStructuralDrift(before)

  if (before.unknownApplied.length > 0) {
    log.warn(
      `[migrate] az adatbázis olyan migrációkat ismer, amiket ez a kód nem: ${before.unknownApplied.join(', ')} — ` +
        'valószínűleg újabb verzióval készült adatfájlt nyitottál meg'
    )
  }

  if (before.pending.length === 0) {
    log.info(
      `[migrate] ${before.files.length} fájl / ${before.journal.length} journal / ${before.applied.length} alkalmazva — nincs drift`
    )
    return before
  }

  log.info(
    `[migrate] ${before.files.length} fájl / ${before.journal.length} journal / ${before.applied.length} alkalmazva → ` +
      `${before.pending.length} migráció futtatása…`
  )

  // Üres, most létrejött adatbázisnál nincs mit menteni: ott a hibás mentési
  // útvonal sem akadály (nincs mit elveszíteni).
  //
  // Ha VAN mit menteni, a sikeres mentés KÖTELEZŐ. A migrációk a 0003 óta nem
  // kizárólag additívak — az `orders` tábláját újraépíti és az állapotokat
  // átképezi. A migrációnkénti tranzakció csak a futás KÖZBENI összeomlás ellen
  // véd; egy sikeresen lefutó, de éles adaton rosszul képző migrációból
  // kizárólag a mentés a visszaút.
  if (backupDir && before.applied.length > 0) {
    try {
      await backupBeforeMigration(sqlite, backupDir, log)
    } catch (err) {
      throw new MigrationBackupError(backupDir, err)
    }
  }

  for (const tag of before.pending) {
    const sqlText = readFileSync(path.join(dir, `${tag}.sql`), 'utf-8')
    const statements = sqlText
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)

    // ponytail: migrációnként egy tranzakció. A SQLite-ban a DDL tranzakcionális,
    // de a tábla-újraépítéshez szükséges `PRAGMA foreign_keys=OFF` tranzakción
    // belül nem hat — additív migrációk mellett ez minket nem érint.
    const apply = sqlite.transaction(() => {
      for (const statement of statements) {
        try {
          sqlite.exec(statement)
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          if (isAlreadyApplied(message)) {
            log.warn(
              `[migrate] ${tag}: az utasítás már alkalmazva volt, kihagyva — ${statement.slice(0, 80).replace(/\s+/g, ' ')}`
            )
            continue
          }
          throw new MigrationFailedError(tag, err)
        }
      }
      sqlite
        .prepare(`INSERT OR IGNORE INTO ${TRACKING_TABLE} (hash, created_at) VALUES (?, ?)`)
        .run(tag, Date.now())
    })

    apply()
    log.info(`[migrate] alkalmazva: ${tag}`)
  }

  const after = inspectMigrations(sqlite, dir)
  if (after.pending.length > 0) {
    throw new MigrationDriftError(
      `[migrate] a futtatás után is maradt alkalmazatlan migráció: ${after.pending.join(', ')}`,
      after.pending
    )
  }
  log.info(`[migrate] kész: ${before.pending.length} alkalmazva, nincs drift`)
  return after
}
