/**
 * `npm run doctor` — kiírja a feloldott konfigurációt, az adatbázis állapotát,
 * a migrációs driftet és az admin-számot, A SZERVER INDÍTÁSA NÉLKÜL.
 *
 * Az adatbázist kizárólag olvasásra nyitja meg (`readonly: true`): ez a parancs
 * soha nem ír semmit a valódi adatfájlba. Ha a fájl még nem létezik, a migrációs
 * állapothoz egy ideiglenes, kizárólag memóriabeli (`:memory:`) kapcsolatot nyit —
 * ez sem érint lemezt.
 *
 * A `--data` kapcsoló a v3-ból hozott, szövegként tárolt gyanús számértékek
 * kilistázását adná (a 4. terv ETL `--dry-run` motorja) — ITT MÉG NEM KÉSZÜLT EL,
 * a kapcsoló ezt kimondja, nem fut le némán.
 *
 * Kilépési kód: 0 = rendben (figyelmeztetésekkel is), 1 = indulást blokkoló hiba.
 * Naplózás helyett közvetlen stdout: ez CLI, nem szerverfolyamat (ld. eslint.config.js
 * — a no-console szabály ezért `process.stdout.write`-tal van megkerülve, nem kikapcsolva).
 */
import Database from 'better-sqlite3'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { config, configSummary } from '../config.js'
import { quickCheck } from '../db/connection.js'
import { MigrationSetupError, inspectMigrations } from '../db/migrate.js'
import { APP_VERSION } from '../version.js'

const out = (line = ''): void => {
  process.stdout.write(`${line}\n`)
}

/** Kulcs–érték sor a rögzített szélességű riportban. */
const row = (label: string, value: string): void => {
  out(`  ${label.padEnd(14)}${value}`)
}

/** Hosszú listák megszelídítése: a riport maradjon olvasható. */
function listCapped(items: readonly string[], limit = 10): string[] {
  if (items.length <= limit) return [...items]
  return [...items.slice(0, limit), `… és még ${items.length - limit} db`]
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function tableExists(sqlite: Database.Database, name: string): boolean {
  const found = sqlite
    .prepare("select name from sqlite_master where type = 'table' and name = ?")
    .get(name)
  return found !== undefined
}

/* ------------------------------------------------------------------ *
 * Parancssori kapcsolók
 * ------------------------------------------------------------------ *
 * 00-dontesek.md 6. döntés: a --migraciok és --forras alapértéke
 * config.migrationsDir / config.databaseFile — beírt relatív út sehol.
 */

interface Args {
  withData: boolean
  migrationsDir: string
  databaseFile: string
}

function readOption(argv: readonly string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag)
  if (idx === -1) return undefined
  const value = argv[idx + 1]
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`a ${flag} kapcsolóhoz hiányzik az érték`)
  }
  return value
}

function parseArgs(argv: readonly string[]): Args {
  const migrationsOpt = readOption(argv, '--migraciok')
  const databaseOpt = readOption(argv, '--forras')
  return {
    withData: argv.includes('--data'),
    migrationsDir: migrationsOpt !== undefined ? path.resolve(migrationsOpt) : config.migrationsDir,
    databaseFile: databaseOpt !== undefined ? path.resolve(databaseOpt) : config.databaseFile,
  }
}

/* ------------------------------------------------------------------ *
 * Konfiguráció
 * ------------------------------------------------------------------ */

function reportConfig(): void {
  out(`ProduktívPro doctor — v${APP_VERSION}`)
  out()
  out('Konfiguráció')
  for (const [key, value] of Object.entries(configSummary())) row(key, value)
  if (config.warnings.length > 0) {
    out()
    out('Figyelmeztetések')
    for (const warning of config.warnings) out(`  ! ${warning}`)
  }
}

/* ------------------------------------------------------------------ *
 * Migrációs drift — kizárólag az inspectMigrations(sqlite, dir?) adja
 * (00-dontesek.md 5. döntés: nincs saját, párhuzamos journal-olvasás)
 * ------------------------------------------------------------------ */

/**
 * true, ha blokkolja az indulást.
 *
 * `isNew` esetén (még nem létező adatbázis) MINDEN migráció "alkalmazatlan" —
 * ez a várt állapot, az első indulás lefuttatja őket, tehát önmagában NEM
 * blokkol. Csak a szerkezeti eltérés (árva/hiányzó fájl, ismeretlen bejegyzés)
 * számít blokkolónak ilyenkor is.
 */
function reportMigrations(sqlite: Database.Database, migrationsDir: string, isNew: boolean): boolean {
  let status
  try {
    status = inspectMigrations(sqlite, migrationsDir)
  } catch (error) {
    if (error instanceof MigrationSetupError) {
      row('migrációk', error.message)
      return true
    }
    throw error
  }

  const note = migrationsDir !== config.migrationsDir ? ` (mappa: ${migrationsDir})` : ''
  const structuralDrift =
    status.orphanFiles.length > 0 || status.missingFiles.length > 0 || status.unknownApplied.length > 0
  const blocking = isNew ? structuralDrift : !status.ok
  const driftLabel = isNew
    ? structuralDrift
      ? 'DRIFT'
      : 'minden migráció le fog futni az első induláskor'
    : status.ok
      ? 'nincs drift'
      : 'DRIFT'

  row(
    'migrációk',
    `${status.files.length} fájl / ${status.journal.length} journal / ${status.applied.length} alkalmazva — ${driftLabel}${note}`
  )
  for (const tag of listCapped(status.pending)) out(`    alkalmazatlan:  ${tag}`)
  for (const tag of listCapped(status.orphanFiles)) out(`    árva fájl:      ${tag}.sql (nincs a journalban)`)
  for (const tag of listCapped(status.missingFiles)) out(`    hiányzó fájl:   ${tag}.sql (a journalban szerepel)`)
  for (const tag of listCapped(status.unknownApplied))
    out(`    ismeretlen:     ${tag} (alkalmazva, de nincs a journalban — újabb kóddal készült adatbázis?)`)

  return blocking
}

/* ------------------------------------------------------------------ *
 * Adat — még nem kész (a 4. terv, ETL --dry-run)
 * ------------------------------------------------------------------ */

/** Egységes lezárás a korai kilépő ágakon (rossz fájl, sérült migrációs mappa stb.). */
function reportBlocking(): number {
  out()
  out('EREDMÉNY: indulást blokkoló hiba van (lásd fent).')
  return 1
}

function reportDataStub(hasDatabase: boolean): void {
  out()
  out('Adat — szövegként tárolt gyanús számértékek (--data)')
  out('  MÉG NINCS MEGVALÓSÍTVA — ez a részletes ellenőrzés a 4. tervben (ETL --dry-run) készül el.')
  out('  Ez a sor NEM azt jelenti, hogy nincs gyanús érték — a doctor egyszerűen még nem nézte meg.')
  if (!hasDatabase) out('  (adatbázis egyébként sincs még, úgyhogy jelenleg nem is lenne mit.)')
}

/* ------------------------------------------------------------------ *
 * Futtatás
 * ------------------------------------------------------------------ */

function main(): number {
  const args = parseArgs(process.argv.slice(2))

  reportConfig()

  out()
  out('Adatbázis')

  const isNew = !existsSync(args.databaseFile)
  let blocking = false

  // Ha nincs még adatfájl, a migrációs állapotot egy tisztán memóriabeli
  // kapcsolattal nézzük meg (nem érint lemezt) — így az inspectMigrations
  // marad az EGYETLEN forrás, akkor is, ha az adatbázis még nem létezik.
  let sqlite: Database.Database
  if (isNew) {
    sqlite = new Database(':memory:')
  } else {
    try {
      sqlite = new Database(args.databaseFile, { readonly: true, fileMustExist: true })
    } catch (error) {
      row('adatbázis', `NEM NYITHATÓ MEG: ${(error as Error).message}`)
      return reportBlocking()
    }
  }

  try {
    if (isNew) {
      row('adatbázis', `nincs még adatbázisfájl: ${args.databaseFile} (az első indulás létrehozza)`)
    } else {
      // A better-sqlite3 konstruktora `fileMustExist`-tel sem mindig dob azonnal egy
      // nem-SQLite tartalmú fájlra — csak az első tényleges pragma-hívásnál derül ki
      // ("file is not a database"). Itt kapjuk el, hogy a hiba a strukturált
      // riportba kerüljön, ne egy váratlan kivétellé váljon.
      try {
        const size = statSync(args.databaseFile).size
        const journalMode = String(sqlite.pragma('journal_mode', { simple: true }) ?? '?')
        row('adatbázis', `${args.databaseFile} (${humanSize(size)}, ${journalMode.toUpperCase()})`)
      } catch (error) {
        row('adatbázis', `NEM OLVASHATÓ (nem tűnik érvényes SQLite-fájlnak): ${(error as Error).message}`)
        return reportBlocking()
      }

      const check = quickCheck(sqlite)
      row('quick_check', check)
      if (check !== 'ok') blocking = true
    }

    if (reportMigrations(sqlite, args.migrationsDir, isNew)) blocking = true

    if (!isNew && tableExists(sqlite, 'users')) {
      // Ugyanaz a szűrés, mint a runSelfTest()-ben (bootstrap.ts) — ezt olvassa a
      // /api/v1/ready is. Egy inaktivált admin ne mondjon mást a doctor és a ready.
      const admins = (
        sqlite
          .prepare("select count(*) as count from users where role = 'admin' and active = 1")
          .get() as { count: number }
      ).count
      const adminsInactive = (
        sqlite
          .prepare("select count(*) as count from users where role = 'admin' and active = 0")
          .get() as { count: number }
      ).count
      const total = (sqlite.prepare('select count(*) as count from users').get() as { count: number })
        .count
      const inactivNote = adminsInactive > 0 ? ` (${adminsInactive} inaktív)` : ''
      row('admin', `${admins} db${inactivNote} (összes felhasználó: ${total})`)
      if (admins === 0) out('    ! nincs admin — az első indulás a SEED_ADMIN_* értékekkel hoz létre egyet')
    } else if (!isNew) {
      row('admin', 'nincs users tábla (a migráció még nem futott le)')
    } else {
      row('admin', 'nincs még adatbázis — az admin-szám csak az első indulás után derül ki')
    }

    if (args.withData) reportDataStub(!isNew)
  } finally {
    sqlite.close()
  }

  out()
  out(blocking ? 'EREDMÉNY: indulást blokkoló hiba van (lásd fent).' : 'EREDMÉNY: rendben.')
  return blocking ? 1 : 0
}

try {
  process.exitCode = main()
} catch (error) {
  out()
  out(`VÁRATLAN HIBA: ${(error as Error).message}`)
  process.exitCode = 1
}
