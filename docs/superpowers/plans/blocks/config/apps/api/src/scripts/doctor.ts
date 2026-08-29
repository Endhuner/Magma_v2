/**
 * `npm run doctor` — kiírja a feloldott konfigurációt, az adatbázis állapotát,
 * a migrációs driftet és az admin-számot, a SZERVER INDÍTÁSA NÉLKÜL.
 *
 * Az adatbázist kizárólag olvasásra nyitja meg: ez a parancs soha nem ír semmit.
 * A `--data` kapcsoló ezen felül kilistázza a szövegként tárolt, gyanús számértékeket
 * (a v3-ból hozott ' kg' utótagos és vesszős tizedesű adatok).
 *
 * Kilépési kód: 0 = rendben (figyelmeztetésekkel is), 1 = indulást blokkoló hiba.
 * Naplózás helyett közvetlen stdout: ez CLI, nem szerverfolyamat.
 */
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { config, configSummary } from '../config.js'
import { APP_VERSION } from '../version.js'

type Journal = { entries: Array<{ idx: number; when: number; tag: string }> }

const out = (line = ''): void => {
  process.stdout.write(`${line}\n`)
}

/** Kulcs–érték sor a rögzített szélességű riportban. */
const row = (label: string, value: string): void => {
  out(`  ${label.padEnd(16)}${value}`)
}

/** Hosszú listák megszelídítése: a riport maradjon olvasható. */
function listCapped(items: string[], limit = 10): string[] {
  if (items.length <= limit) return items
  return [...items.slice(0, limit), `… és még ${items.length - limit} db`]
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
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
 * Migrációs drift (fájl ↔ journal ↔ __drizzle_migrations)
 * ------------------------------------------------------------------ */

interface DriftReport {
  fileCount: number
  journalCount: number
  appliedCount: number
  orphanFiles: string[]
  missingFiles: string[]
  pending: string[]
  orphanApplied: number[]
}

function readJournal(): Journal | null {
  const journalFile = path.join(config.migrationsDir, 'meta', '_journal.json')
  if (!fs.existsSync(journalFile)) return null
  return JSON.parse(fs.readFileSync(journalFile, 'utf8')) as Journal
}

function readMigrationFiles(): string[] {
  if (!fs.existsSync(config.migrationsDir)) return []
  return fs
    .readdirSync(config.migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .map((name) => name.slice(0, -4))
    .sort()
}

function computeDrift(db: Database.Database | null): DriftReport | null {
  const journal = readJournal()
  if (journal === null) return null
  const files = readMigrationFiles()
  const fileSet = new Set(files)
  const journalTags = new Set(journal.entries.map((entry) => entry.tag))

  const appliedStamps = new Set<number>()
  if (db !== null && tableExists(db, '__drizzle_migrations')) {
    for (const record of db
      .prepare('select created_at as createdAt from __drizzle_migrations')
      .all() as Array<{ createdAt: number }>) {
      appliedStamps.add(Number(record.createdAt))
    }
  }

  return {
    fileCount: files.length,
    journalCount: journal.entries.length,
    appliedCount: appliedStamps.size,
    orphanFiles: files.filter((tag) => !journalTags.has(tag)),
    missingFiles: journal.entries.filter((entry) => !fileSet.has(entry.tag)).map((entry) => entry.tag),
    pending: journal.entries.filter((entry) => !appliedStamps.has(entry.when)).map((entry) => entry.tag),
    orphanApplied: [...appliedStamps].filter(
      (stamp) => !journal.entries.some((entry) => entry.when === stamp),
    ),
  }
}

function tableExists(db: Database.Database, name: string): boolean {
  const found = db
    .prepare("select name from sqlite_master where type = 'table' and name = ?")
    .get(name)
  return found !== undefined
}

/* ------------------------------------------------------------------ *
 * Gyanús, szövegként tárolt számok (--data)
 * ------------------------------------------------------------------ */

/** Szám, ami mértékegység-utótaggal vagy magyar vesszős tizedessel van tárolva. */
const SUSPICIOUS = /^\s*-?\d+(?:[.,]\d+)?\s*(?:[a-zA-ZáéíóöőúüűÁÉÍÓÖŐÚÜŰ%]+)?\s*$/
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/

function reportSuspiciousValues(db: Database.Database): number {
  out()
  out('Adat — szövegként tárolt számok')
  const tables = (
    db
      .prepare(
        "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '__drizzle%' order by name",
      )
      .all() as Array<{ name: string }>
  ).map((record) => record.name)

  let findings = 0
  for (const table of tables) {
    const columns = (
      db.prepare(`pragma table_info("${table}")`).all() as Array<{ name: string; type: string }>
    ).filter((column) => column.type.toUpperCase().startsWith('TEXT'))

    for (const column of columns) {
      // ponytail: oszloponként legfeljebb 5000 sort nézünk — riportnak elég,
      // ha egyszer nagyobb táblák lesznek, ez a limit a hangolható pont.
      const values = (
        db
          .prepare(`select "${column.name}" as v from "${table}" where "${column.name}" is not null limit 5000`)
          .all() as Array<{ v: unknown }>
      )
        .map((record) => String(record.v))
        .filter((value) => value.trim() !== '')

      const suspicious = values.filter(
        (value) => SUSPICIOUS.test(value) && !PLAIN_NUMBER.test(value.trim()),
      )
      if (suspicious.length === 0) continue
      findings += 1
      const samples = [...new Set(suspicious)].slice(0, 3).map((value) => `'${value}'`).join(', ')
      out(`  ${`${table}.${column.name}`.padEnd(38)}${suspicious.length}/${values.length} érték: ${samples}`)
      if (suspicious.some((value) => value.includes(','))) {
        out(`  ${''.padEnd(38)}FIGYELEM: vesszős tizedes — CAST-tal csonkulna`)
      }
    }
  }
  if (findings === 0) out('  nincs gyanús érték')
  out('  konverziós sorrend: (1) egység levágása, (2) \',\' → \'.\', (3) parse')
  return findings
}

/* ------------------------------------------------------------------ *
 * Futtatás
 * ------------------------------------------------------------------ */

function main(): number {
  reportConfig()

  const withData = process.argv.slice(2).includes('--data')
  let blocking = false

  out()
  out('Adatbázis')

  if (config.databaseIsNew) {
    row('állapot', `nincs még adatbázisfájl: ${config.databaseFile} (az első indulás létrehozza)`)
    const drift = computeDrift(null)
    if (drift !== null) row('migrációk', `0/${drift.journalCount} alkalmazva — minden migráció le fog futni`)
    return blocking ? 1 : 0
  }

  let db: Database.Database
  try {
    db = new Database(config.databaseFile, { readonly: true, fileMustExist: true })
  } catch (error) {
    row('állapot', `NEM NYITHATÓ MEG: ${(error as Error).message}`)
    return 1
  }

  try {
    const size = fs.statSync(config.databaseFile).size
    const journalMode = (db.pragma('journal_mode') as Array<{ journal_mode: string }>)[0]?.journal_mode ?? '?'
    row('fájl', `${config.databaseFile} (${humanSize(size)}, ${journalMode.toUpperCase()})`)

    const quickCheck = (db.pragma('quick_check') as Array<{ quick_check: string }>)
      .map((record) => record.quick_check)
      .join('; ')
    row('quick_check', quickCheck)
    if (quickCheck !== 'ok') blocking = true

    const drift = computeDrift(db)
    if (drift === null) {
      row('migrációk', `nincs _journal.json a(z) ${config.migrationsDir} mappában`)
      blocking = true
    } else {
      const clean =
        drift.orphanFiles.length === 0 &&
        drift.missingFiles.length === 0 &&
        drift.pending.length === 0 &&
        drift.orphanApplied.length === 0
      row(
        'migrációk',
        `${drift.fileCount} fájl / ${drift.journalCount} journal / ${drift.appliedCount} alkalmazva — ${clean ? 'nincs drift' : 'DRIFT'}`,
      )
      for (const tag of listCapped(drift.pending)) out(`    alkalmazatlan:  ${tag}`)
      for (const tag of listCapped(drift.orphanFiles)) out(`    árva fájl:      ${tag}.sql (nincs a journalban)`)
      for (const tag of listCapped(drift.missingFiles)) out(`    hiányzó fájl:   ${tag}.sql (a journalban szerepel)`)
      if (drift.orphanApplied.length > 0) {
        out(`    ismeretlen bejegyzés: ${drift.orphanApplied.length} db a __drizzle_migrations táblában,`)
        out('      aminek nincs journal-párja — jellemzően v3-ból hozott adatbázis, ahol a')
        out('      migrációk kézzel lettek beírva. A drizzle a legnagyobb created_at fölötti')
        out(`      bejegyzéseket futtatja: ${new Date(Math.max(...drift.orphanApplied)).toISOString()}`)
      }
      if (!clean) blocking = true
    }

    if (tableExists(db, 'users')) {
      const admins = db.prepare("select count(*) as count from users where role = 'admin'").get() as {
        count: number
      }
      const total = db.prepare('select count(*) as count from users').get() as { count: number }
      row('admin', `${admins.count} db (összes felhasználó: ${total.count})`)
      if (admins.count === 0) out('    ! nincs admin — az első indulás a SEED_ADMIN_* értékekkel hoz létre egyet')
    } else {
      row('admin', 'nincs users tábla (a migráció még nem futott le)')
    }

    if (withData) {
      reportSuspiciousValues(db)
    }
  } finally {
    db.close()
  }

  out()
  out(blocking ? 'EREDMÉNY: indulást blokkoló hiba van (lásd fent).' : 'EREDMÉNY: rendben.')
  return blocking ? 1 : 0
}

process.exitCode = main()
