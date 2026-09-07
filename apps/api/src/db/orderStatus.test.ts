/**
 * Rendelés-állapotok (53. döntés).
 *
 * A séma a v3 specből TÍZ állapotot örökölt, a valóságban NÉGY fordult elő, a
 * felhasználó pedig HATOT választott. Ez a teszt a hármas követelményt őrzi:
 * a hat új név beszúrható, a régiek NEM (nincs néma átírás), és a 0003 a
 * MEGLÉVŐ sorokat is átképezi — nem csak a CHECK-et cseréli le.
 */
import Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pino } from 'pino'
import { afterEach, describe, expect, it } from 'vitest'
import { runMigrations } from './migrate.js'

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'migrations')
const log = pino({ level: 'silent' })

/** Az 53. döntés hat állapota. */
const ENGEDETT_ALLAPOTOK = ['Felvéve', 'Gyártásban', 'Kész', 'Kiszállítva', 'Számlázva', 'Szünetel'] as const

let sqlite: Database.Database | undefined

afterEach(() => {
  sqlite?.close()
  sqlite = undefined
})

/** Vevő + termék, hogy a rendelésnek legyen mire hivatkoznia. */
function seedCustomerAndProduct(conn: Database.Database): void {
  conn.prepare(`INSERT INTO customers (id, name) VALUES ('vevo-1', 'Teszt Kft.')`).run()
  conn
    .prepare(
      `INSERT INTO products (id, customer_id, customer_name_snapshot, product_name)
       VALUES ('termek-1', 'vevo-1', 'Teszt Kft.', 'Fedél')`
    )
    .run()
}

function insertOrder(conn: Database.Database, id: string, status: string): void {
  conn
    .prepare(
      `INSERT INTO orders (id, customer_id, customer_name_snapshot, product_id, product_name, status)
       VALUES (?, 'vevo-1', 'Teszt Kft.', 'termek-1', 'Fedél', ?)`
    )
    .run(id, status)
}

/** Friss, TELJESEN lemigrált adatbázis vevővel és termékkel. */
async function freshDatabase(): Promise<Database.Database> {
  const conn = new Database(':memory:')
  conn.pragma('foreign_keys = ON')
  await runMigrations({ sqlite: conn, log, dir: MIGRATIONS_DIR })
  seedCustomerAndProduct(conn)
  return conn
}

/**
 * A 0003 ELŐTTI állapot: a migrációs mappa első három fájlja egy eldobható
 * másolatba, csonkolt journallal. Így a régi állapotok még beszúrhatók, a 0003
 * pedig utólag, ugyanazon a kapcsolaton futtatható a VALÓDI mappából — a
 * `__drizzle_migrations` szerint már csak az van hátra.
 */
async function migratedUpTo0002(): Promise<Database.Database> {
  const conn = new Database(':memory:')
  conn.pragma('foreign_keys = ON')

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-0002-'))
  try {
    fs.mkdirSync(path.join(dir, 'meta'))
    const journal = JSON.parse(
      fs.readFileSync(path.join(MIGRATIONS_DIR, 'meta', '_journal.json'), 'utf8')
    ) as { entries: { idx: number; tag: string }[] }
    journal.entries = journal.entries.filter((entry) => entry.idx <= 2)
    for (const entry of journal.entries) {
      fs.copyFileSync(path.join(MIGRATIONS_DIR, `${entry.tag}.sql`), path.join(dir, `${entry.tag}.sql`))
    }
    fs.writeFileSync(path.join(dir, 'meta', '_journal.json'), JSON.stringify(journal), 'utf8')
    await runMigrations({ sqlite: conn, log, dir })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }

  seedCustomerAndProduct(conn)
  return conn
}

describe('rendelés-állapotok (53. döntés)', () => {
  it('a hat engedett állapot beszúrható', async () => {
    sqlite = await freshDatabase()

    for (const [index, status] of ENGEDETT_ALLAPOTOK.entries()) {
      expect(() => insertOrder(sqlite!, `rendeles-${index}`, status), status).not.toThrow()
    }

    const rows = sqlite.prepare(`SELECT status FROM orders ORDER BY id`).all() as { status: string }[]
    expect(rows.map((r) => r.status).sort()).toEqual([...ENGEDETT_ALLAPOTOK].sort())
  })

  it('a v3 régi állapotai ELUTASÍTÁSRA kerülnek (nincs néma átírás)', async () => {
    sqlite = await freshDatabase()

    for (const status of [
      'Kiszállítva/Számlázva',
      'Folyamatban',
      'Elkészült',
      'Csomagolás alatt',
      'Előkészítve',
      'Javítás alatt',
      'Részben szállítva',
    ]) {
      expect(() => insertOrder(sqlite!, `regi-${status}`, status), status).toThrow(/CHECK/i)
    }
  })

  it('a migráció a MEGLÉVŐ sorokat átképezi', async () => {
    sqlite = await migratedUpTo0002()
    const regiek: [string, string][] = [
      ['r-1', 'Kiszállítva/Számlázva'],
      ['r-2', 'Folyamatban'],
      ['r-3', 'Elkészült'],
      ['r-4', 'Csomagolás alatt'],
      ['r-5', 'Előkészítve'],
      ['r-6', 'Javítás alatt'],
      ['r-7', 'Részben szállítva'],
      ['r-8', 'Felvéve'],
      ['r-9', 'Szünetel'],
      ['r-10', 'Kiszállítva'],
    ]
    for (const [id, status] of regiek) insertOrder(sqlite, id, status)

    await runMigrations({ sqlite, log, dir: MIGRATIONS_DIR })

    const byId = new Map(
      (sqlite.prepare(`SELECT id, status FROM orders`).all() as { id: string; status: string }[]).map((r) => [
        r.id,
        r.status,
      ])
    )
    expect(Object.fromEntries(byId)).toEqual({
      'r-1': 'Számlázva',
      'r-2': 'Gyártásban',
      'r-3': 'Kész',
      'r-4': 'Kész',
      'r-5': 'Gyártásban',
      'r-6': 'Gyártásban',
      'r-7': 'Gyártásban',
      'r-8': 'Felvéve',
      'r-9': 'Szünetel',
      'r-10': 'Kiszállítva',
    })
  })

  it('az újraépítés a status KIVÉTELÉVEL minden mezőt változatlanul visz át', async () => {
    // A másoló INSERT kiírja mind a 33 oszlopnevet; egy elcsúszott oszlop néma
    // adatcsere volna. Ezért minden mezőbe MEGKÜLÖNBÖZTETHETŐ érték kerül, és a
    // teljes sort vetjük össze a migráció előttivel.
    sqlite = await migratedUpTo0002()
    const oszlopok = (sqlite.prepare(`PRAGMA table_info('orders')`).all() as { name: string }[]).map((c) => c.name)
    const ertekek = Object.fromEntries(
      oszlopok.map((nev) => [
        nev,
        nev === 'customer_id' ? 'vevo-1' : nev === 'product_id' ? 'termek-1' : `ertek-${nev}`,
      ])
    )
    sqlite
      .prepare(
        `INSERT INTO orders (${oszlopok.map((c) => `"${c}"`).join(', ')}) ` +
          `VALUES (${oszlopok.map((c) => `@${c}`).join(', ')})`
      )
      .run({ ...ertekek, id: 'r-teljes', status: 'Folyamatban' })
    const elotte = sqlite.prepare(`SELECT * FROM orders WHERE id = 'r-teljes'`).get() as Record<string, unknown>

    await runMigrations({ sqlite, log, dir: MIGRATIONS_DIR })

    const utana = sqlite.prepare(`SELECT * FROM orders WHERE id = 'r-teljes'`).get() as Record<string, unknown>
    // A `pieces_per_box` (0005), a `weight_per_piece` és a `boxes_per_pallet`
    // (0012) ÚJ oszlopok: itt üresek maradnak, mert a teszt-termék megfelelő
    // mezői NULL-ok — nincs mit befagyasztani, és nem is találunk ki értéket.
    expect(utana).toEqual({
      ...elotte,
      status: 'Gyártásban',
      pieces_per_box: null,
      weight_per_piece: null,
      boxes_per_pallet: null,
    })
  })

  it('az újraépítés után az orders MINDEN oszlopa és indexe megmarad', async () => {
    sqlite = await migratedUpTo0002()
    const oszlopokElotte = (sqlite.prepare(`PRAGMA table_info('orders')`).all() as { name: string }[]).map(
      (c) => c.name
    )
    const indexekElotte = (
      sqlite
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'orders' ORDER BY name`)
        .all() as { name: string }[]
    ).map((i) => i.name)

    await runMigrations({ sqlite, log, dir: MIGRATIONS_DIR })

    const oszlopokUtana = (sqlite.prepare(`PRAGMA table_info('orders')`).all() as { name: string }[]).map(
      (c) => c.name
    )
    const indexekUtana = (
      sqlite
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'orders' ORDER BY name`)
        .all() as { name: string }[]
    ).map((i) => i.name)

    // A 0005 SZÁNDÉKOSAN HOZZÁTESZ egy oszlopot (`pieces_per_box`) — az őrzött
    // invariáns az, hogy a 0003 újraépítése nem VESZÍT el semmit.
    expect(oszlopokUtana).toEqual([
      ...oszlopokElotte,
      'pieces_per_box',
      'weight_per_piece',
      'boxes_per_pallet',
    ])
    expect(indexekUtana).toEqual(indexekElotte)
  })
})
