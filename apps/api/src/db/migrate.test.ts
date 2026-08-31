import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pino from 'pino'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  MigrationBackupError,
  MigrationSetupError,
  MissingMigrationFileError,
  OrphanMigrationFileError,
  inspectMigrations,
  runMigrations,
} from './migrate.js'

const log = pino({ level: 'silent' })

let root: string
let migrationsDir: string
let backupDir: string
let sqlite: Database.Database

function writeMigration(tag: string, sqlText: string): void {
  writeFileSync(path.join(migrationsDir, `${tag}.sql`), sqlText, 'utf-8')
}

function writeJournal(tags: string[]): void {
  const entries = tags.map((tag, idx) => ({ idx, version: '6', when: 1_700_000_000_000 + idx, tag }))
  writeFileSync(
    path.join(migrationsDir, 'meta', '_journal.json'),
    JSON.stringify({ version: '7', dialect: 'sqlite', entries }, null, 2),
    'utf-8'
  )
}

function tableExists(name: string): boolean {
  return Boolean(
    sqlite.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(name)
  )
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'pp-migrate-'))
  migrationsDir = path.join(root, 'migrations')
  backupDir = path.join(root, 'backups')
  mkdirSync(path.join(migrationsDir, 'meta'), { recursive: true })
  mkdirSync(backupDir, { recursive: true })
  sqlite = new Database(path.join(root, 'test.sqlite'))
})

afterEach(() => {
  sqlite.close()
  rmSync(root, { recursive: true, force: true })
})

describe('runMigrations', () => {
  it('lefuttatja az alkalmazatlan migrációkat, másodszorra pedig nem csinál semmit', async () => {
    writeMigration('0000_alap', 'CREATE TABLE alap (id TEXT PRIMARY KEY);')
    writeMigration('0001_masodik', 'CREATE TABLE masodik (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap', '0001_masodik'])

    const first = await runMigrations({ sqlite, log, dir: migrationsDir, backupDir })
    expect(first.applied).toEqual(['0000_alap', '0001_masodik'])
    expect(first.pending).toEqual([])
    expect(first.ok).toBe(true)
    expect(tableExists('alap')).toBe(true)
    expect(tableExists('masodik')).toBe(true)

    const second = await runMigrations({ sqlite, log, dir: migrationsDir, backupDir })
    expect(second.pending).toEqual([])
    expect(second.applied).toHaveLength(2)
  })

  it('árva .sql fájlnál (nincs journalban) fail-fast, és semmit nem alkalmaz', async () => {
    writeMigration('0000_alap', 'CREATE TABLE alap (id TEXT PRIMARY KEY);')
    writeMigration('0001_arva', 'CREATE TABLE arva (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap'])

    await expect(
      runMigrations({ sqlite, log, dir: migrationsDir, backupDir })
    ).rejects.toBeInstanceOf(OrphanMigrationFileError)
    expect(tableExists('alap')).toBe(false)
  })

  it('journalban szereplő, de hiányzó fájlnál fail-fast', async () => {
    writeMigration('0000_alap', 'CREATE TABLE alap (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap', '0001_nincs_meg'])

    await expect(
      runMigrations({ sqlite, log, dir: migrationsDir, backupDir })
    ).rejects.toBeInstanceOf(MissingMigrationFileError)
  })

  it('mentést készít, mielőtt egy már migrált adatbázisra újabb migrációt alkalmaz', async () => {
    writeMigration('0000_alap', 'CREATE TABLE alap (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap'])
    await runMigrations({ sqlite, log, dir: migrationsDir, backupDir })
    expect(readdirSync(backupDir)).toHaveLength(0)

    writeMigration('0001_uj', 'ALTER TABLE alap ADD COLUMN nev TEXT;')
    writeJournal(['0000_alap', '0001_uj'])
    await runMigrations({ sqlite, log, dir: migrationsDir, backupDir })

    const backups = readdirSync(backupDir).filter((f) => f.endsWith('.sqlite'))
    expect(backups).toHaveLength(1)
    expect(backups[0]).toMatch(/migracio-elott\.sqlite$/)
  })

  /**
   * Elrontott mentési útvonal: a helyén FÁJL áll, így a `mkdirSync` biztosan
   * elszáll — jogosultság-piszkálás nélkül, rendszergazdaként futtatva is.
   */
  function brokenBackupDir(): string {
    const file = path.join(root, 'mentesek-fajl')
    writeFileSync(file, 'ez nem mappa', 'utf-8')
    return file
  }

  it('a sikertelen migráció-előtti mentés MEGÁLLÍTJA a futást, az adatbázis migrálatlan marad', async () => {
    writeMigration('0000_alap', 'CREATE TABLE alap (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap'])
    await runMigrations({ sqlite, log, dir: migrationsDir, backupDir })

    writeMigration('0001_uj', 'CREATE TABLE uj (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap', '0001_uj'])

    await expect(
      runMigrations({ sqlite, log, dir: migrationsDir, backupDir: brokenBackupDir() })
    ).rejects.toBeInstanceOf(MigrationBackupError)

    // A 0003 óta a migrációk tábla-újraépítést is végeznek: mentés nélkül egy
    // rosszul sikerült futásból nincs visszaút, ezért el sem indulhat.
    expect(tableExists('uj')).toBe(false)
    expect(inspectMigrations(sqlite, migrationsDir).applied).toEqual(['0000_alap'])
  })

  it('ha nincs függő migráció, a mentés meg sem próbálkozik (a rossz mentés-útvonal sem baj)', async () => {
    writeMigration('0000_alap', 'CREATE TABLE alap (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap'])
    await runMigrations({ sqlite, log, dir: migrationsDir, backupDir })

    const status = await runMigrations({ sqlite, log, dir: migrationsDir, backupDir: brokenBackupDir() })

    expect(status.ok).toBe(true)
    expect(status.pending).toEqual([])
  })

  it('az "already exists" hibát tűri (idempotencia), de a migrációt alkalmazottnak jelöli', async () => {
    sqlite.exec('CREATE TABLE kezzel (id TEXT PRIMARY KEY);')
    writeMigration('0000_kezzel', 'CREATE TABLE kezzel (id TEXT PRIMARY KEY);')
    writeJournal(['0000_kezzel'])

    const status = await runMigrations({ sqlite, log, dir: migrationsDir, backupDir })
    expect(status.applied).toEqual(['0000_kezzel'])
    expect(status.ok).toBe(true)
  })

  it('hiányzó journalnál érthető hibát ad, nem néma nulla migrációt', () => {
    rmSync(path.join(migrationsDir, 'meta', '_journal.json'), { force: true })
    expect(() => inspectMigrations(sqlite, migrationsDir)).toThrow(MigrationSetupError)
  })

  it('az inspectMigrations nem hozza létre a nyilvántartó táblát (csak olvas)', () => {
    writeMigration('0000_alap', 'CREATE TABLE alap (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap'])

    const status = inspectMigrations(sqlite, migrationsDir)
    expect(status.pending).toEqual(['0000_alap'])
    expect(tableExists('__drizzle_migrations')).toBe(false)
  })
})
