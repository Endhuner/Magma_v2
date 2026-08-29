import Database from 'better-sqlite3'
import { pino } from 'pino'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from './migrate.js'

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'migrations')
const log = pino({ level: 'silent' })

let sqlite: Database.Database

/** Friss, üres adatbázis lemigrálva — ld. migrations.test.ts freshDatabase(). */
async function freshDatabase(): Promise<Database.Database> {
  const conn = new Database(':memory:')
  // A SQLite-ban az idegenkulcs-ellenőrzés alapból KI van kapcsolva; a
  // `connection.ts` élesben bekapcsolja, itt ugyanezt kell tennünk, különben az
  // árva-verzió teszt hamis zöldet adna.
  conn.pragma('foreign_keys = ON')
  await runMigrations({ sqlite: conn, log, dir: MIGRATIONS_DIR })
  return conn
}

beforeEach(async () => {
  sqlite = await freshDatabase()
})

afterEach(() => {
  sqlite.close()
})

function insertTemplate(id: string): void {
  sqlite
    .prepare(`INSERT INTO document_templates (id, kind, name) VALUES (?, 'delivery', 'T')`)
    .run(id)
}

describe('document_template_versions', () => {
  it('a translations oszlop alapértéke {} — a translations-t nem említő INSERT is {}-t kap', () => {
    insertTemplate('t1')
    const row = sqlite
      .prepare('SELECT translations FROM document_templates WHERE id = ?')
      .get('t1') as { translations: string }
    expect(row.translations).toBe('{}')
  })

  it('sablononként növekvő verzió: a (template_id, version) páros egyedi', () => {
    insertTemplate('t1')
    const ins = sqlite.prepare(
      `INSERT INTO document_template_versions (id, template_id, version) VALUES (?, ?, ?)`,
    )
    ins.run('v1', 't1', 1)
    expect(() => ins.run('v2', 't1', 1)).toThrow(/UNIQUE/i)
    ins.run('v3', 't1', 2) // a következő szám átmegy
  })

  it('NINCS idegen kulcs: a lomtárba tett sablon verziói megmaradnak (45. döntés)', () => {
    // Nem létező template_id-ra hivatkozó verziósor NEM dobhat FK-hibát —
    // pontosan ez teszi lomtár-kompatibilissé a történetet.
    sqlite
      .prepare(`INSERT INTO document_template_versions (id, template_id, version) VALUES (?, ?, ?)`)
      .run('arva', 'mar-torolt-sablon', 1)
    const n = sqlite
      .prepare('SELECT COUNT(*) AS n FROM document_template_versions')
      .get() as { n: number }
    expect(n.n).toBe(1)
  })
})
