/**
 * A migrációk és a séma EGYÜTT: a `schema.ts` és a `migrations/*.sql` ugyanazt
 * az adatbázist kell hogy leírja. A v3-ban ez a két forrás szabadon elcsúszhatott,
 * mert semmi nem vetette össze őket.
 */
import { getTableName, is } from 'drizzle-orm'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'
import Database from 'better-sqlite3'
import { pino } from 'pino'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from './migrate.js'
import * as schema from './schema.js'

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'migrations')
const log = pino({ level: 'silent' })

/**
 * A `schema.ts` összes tábla-exportjának DB-neve.
 *
 * ELTÉRÉS a feladatfájl szó szerinti tesztjétől: a `.filter((value): value is
 * SQLiteTable => …)` saját típus-predikátuma nem fordul le — a `schema.ts`
 * egyszerre exportál tábla-objektumokat és értékkészlet-konstansokat (tömböket,
 * a `CONTRACT_NAMES` objektumot), ezért az `Object.values(schema)` elemtípusa
 * túl heterogén ahhoz, hogy a predikátum saját típusa ráilleszkedjen (TS2677).
 * A `scripts/generate-contracts.ts` ugyanezt egy sima `if (is(value, …))`
 * ággal oldja meg — az `is()` saját beépített predikátumát használva, kézzel
 * írt predikátum nélkül. Ugyanaz a minta itt.
 */
const schemaTableNames: string[] = []
for (const value of Object.values(schema)) {
  if (is(value, SQLiteTable)) schemaTableNames.push(getTableName(value))
}
schemaTableNames.sort()

let sqlite: Database.Database

/** Friss, üres adatbázis lemigrálva — minden teszt sajátot kap. */
async function freshDatabase(): Promise<Database.Database> {
  const conn = new Database(':memory:')
  // A SQLite-ban az idegenkulcs-ellenőrzés alapból KI van kapcsolva; a
  // `connection.ts` élesben bekapcsolja, itt ugyanezt kell tennünk, különben az
  // árva-rendelés teszt hamis zöldet adna.
  conn.pragma('foreign_keys = ON')
  await runMigrations({ sqlite: conn, log, dir: MIGRATIONS_DIR })
  return conn
}

function existingTables(conn: Database.Database): string[] {
  const rows = conn
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all() as Array<{ name: string }>
  return rows.map((r) => r.name).sort()
}

/** Vevő + termék, hogy a rendelés-tesztnek legyen mire hivatkoznia. */
function seedCustomerAndProduct(conn: Database.Database): { customerId: string; productId: string } {
  conn.prepare(`INSERT INTO customers (id, name) VALUES ('vevo-1', 'Teszt Kft.')`).run()
  conn
    .prepare(
      `INSERT INTO products (id, customer_id, customer_name_snapshot, product_name)
       VALUES ('termek-1', 'vevo-1', 'Teszt Kft.', 'Fedél')`
    )
    .run()
  return { customerId: 'vevo-1', productId: 'termek-1' }
}

beforeEach(async () => {
  sqlite = await freshDatabase()
})

afterEach(() => {
  sqlite.close()
})

describe('migrációk', () => {
  it('a schema.ts MINDEN táblája létrejön', () => {
    const created = existingTables(sqlite)

    expect(schemaTableNames.length).toBeGreaterThan(0)
    for (const name of schemaTableNames) {
      expect(created, `hiányzó tábla a migrációk után: ${name}`).toContain(name)
    }
  })

  it('nem jön létre olyan tábla, ami a sémában nincs (a törölt v3-táblák sem)', () => {
    const extra = existingTables(sqlite).filter(
      (name) => name !== '__drizzle_migrations' && !schemaTableNames.includes(name)
    )

    expect(extra, `a migráció olyan táblát hoz létre, ami nincs a schema.ts-ben: ${extra.join(', ')}`)
      .toEqual([])
    // A két kifejezetten törölt tábla nevesítve is, hogy a hiba beszédes legyen.
    expect(existingTables(sqlite)).not.toContain('employees')
    expect(existingTables(sqlite)).not.toContain('customer_sequences')
  })

  it('kétszer futtatva sem marad alkalmazatlan migráció', async () => {
    const status = await runMigrations({ sqlite, log, dir: MIGRATIONS_DIR })

    expect(status.ok).toBe(true)
    expect(status.pending).toEqual([])
    expect(status.orphanFiles).toEqual([])
    expect(status.missingFiles).toEqual([])
  })
})

describe('template_bindings — egy hatókör, egy sablon', () => {
  beforeEach(() => {
    sqlite
      .prepare(`INSERT INTO document_templates (id, kind, name) VALUES ('sablon-1', 'delivery', 'Alap')`)
      .run()
    sqlite
      .prepare(`INSERT INTO document_templates (id, kind, name) VALUES ('sablon-2', 'delivery', 'Másik')`)
      .run()
    sqlite.prepare(`INSERT INTO customers (id, name) VALUES ('vevo-1', 'Teszt Kft.')`).run()
  })

  const insertBinding = (id: string, scope: string, scopeId: string | null, templateId: string): void => {
    sqlite
      .prepare(
        `INSERT INTO template_bindings (id, kind, scope, scope_id, template_id)
         VALUES (?, 'delivery', ?, ?, ?)`
      )
      .run(id, scope, scopeId, templateId)
  }

  it('ugyanahhoz a vevőhöz nem köthető kétszer ugyanaz a sablonfajta', () => {
    insertBinding('kotes-1', 'customer', 'vevo-1', 'sablon-1')

    expect(() => insertBinding('kotes-2', 'customer', 'vevo-1', 'sablon-2')).toThrow(/UNIQUE/i)
  })

  it('fajtánként csak EGY alapértelmezett sablon lehet (a NULL scope_id ellenére)', () => {
    insertBinding('kotes-1', 'default', null, 'sablon-1')

    // Ezt a spec szerinti UNIQUE(kind, scope, scope_id) önmagában NEM fogná meg:
    // a SQLite-ban két NULL nem egyenlő. A részleges index zárja be a rést.
    expect(() => insertBinding('kotes-2', 'default', null, 'sablon-2')).toThrow(/UNIQUE/i)
  })

  it('a default hatókörhöz nem tartozhat azonosító, a vevőihez viszont kötelező', () => {
    expect(() => insertBinding('kotes-1', 'default', 'vevo-1', 'sablon-1')).toThrow(/CHECK/i)
    expect(() => insertBinding('kotes-2', 'customer', null, 'sablon-1')).toThrow(/CHECK/i)
  })

  it('nem létező sablonra nem lehet kötni', () => {
    expect(() => insertBinding('kotes-1', 'customer', 'vevo-1', 'nincs-ilyen')).toThrow(
      /FOREIGN KEY/i
    )
  })
})

describe('delivery_notes — a CMR ↔ szállítólevél párosítás', () => {
  it('a jegy nem hivatkozhat önmagára párként', () => {
    expect(() =>
      sqlite
        .prepare(`INSERT INTO delivery_notes (id, type, linked_note_id) VALUES ('jegy-1', 'cmr', 'jegy-1')`)
        .run()
    ).toThrow(/CHECK/i)
  })

  it('a pár kölcsönösen hivatkozhat egymásra, és a mennyiség MINDKÉT jegybe bekerül', () => {
    const shipped = JSON.stringify({ 'rendeles-1': { qtyPc: 10, boxes: 1, pallets: 0, grossWeightKg: 12.5 } })
    sqlite
      .prepare(
        `INSERT INTO delivery_notes (id, type, shipped_quantities) VALUES ('cmr-1', 'cmr', ?), ('szl-1', 'delivery', ?)`
      )
      .run(shipped, shipped)
    sqlite.prepare(`UPDATE delivery_notes SET linked_note_id = 'szl-1' WHERE id = 'cmr-1'`).run()
    sqlite.prepare(`UPDATE delivery_notes SET linked_note_id = 'cmr-1' WHERE id = 'szl-1'`).run()

    const rows = sqlite
      .prepare(`SELECT id, linked_note_id, shipped_quantities FROM delivery_notes ORDER BY id`)
      .all() as Array<{ id: string; linked_note_id: string; shipped_quantities: string }>

    expect(rows).toEqual([
      { id: 'cmr-1', linked_note_id: 'szl-1', shipped_quantities: shipped },
      { id: 'szl-1', linked_note_id: 'cmr-1', shipped_quantities: shipped },
    ])
  })
})

describe('orders — nincs árva rendelés', () => {
  const insertOrder = (customerId: string, productId: string): void => {
    sqlite
      .prepare(
        `INSERT INTO orders (id, customer_id, customer_name_snapshot, product_id, product_name)
         VALUES ('rendeles-1', ?, 'Teszt Kft.', ?, 'Fedél')`
      )
      .run(customerId, productId)
  }

  it('ismeretlen vevőre nem menthető rendelés', () => {
    const { productId } = seedCustomerAndProduct(sqlite)

    expect(() => insertOrder('nincs-ilyen-vevo', productId)).toThrow(/FOREIGN KEY/i)
  })

  it('ismeretlen termékre sem menthető rendelés', () => {
    const { customerId } = seedCustomerAndProduct(sqlite)

    expect(() => insertOrder(customerId, 'nincs-ilyen-termek')).toThrow(/FOREIGN KEY/i)
  })

  it('létező vevő + termék mellett viszont menthető', () => {
    const { customerId, productId } = seedCustomerAndProduct(sqlite)

    expect(() => insertOrder(customerId, productId)).not.toThrow()
  })

  it('ismeretlen státuszt a CHECK is elutasít, nem íródik át némán Felvéve-re', () => {
    const { customerId, productId } = seedCustomerAndProduct(sqlite)

    expect(() =>
      sqlite
        .prepare(
          `INSERT INTO orders (id, customer_id, product_id, status)
           VALUES ('rendeles-2', ?, ?, 'Nincs ilyen státusz')`
        )
        .run(customerId, productId)
    ).toThrow(/CHECK/i)
  })
})

describe('production_shifts — műszak-egyediség (0009)', () => {
  const insertShift = (id: string, orderId: string, date: string, shift: string): void => {
    sqlite
      .prepare(
        `INSERT INTO production_shifts (id, order_id, date, shift, shots_count, produced_quantity)
         VALUES (?, ?, ?, ?, 100, 200)`
      )
      .run(id, orderId, date, shift)
  }

  it('egy rendelés + nap + műszak hármasra csak EGY rögzítés lehet', () => {
    insertShift('m-1', 'rend-1', '2026-09-01', 'de')

    expect(() => insertShift('m-2', 'rend-1', '2026-09-01', 'de')).toThrow(/UNIQUE/i)
  })

  it('másik műszakra, napra vagy rendelésre viszont menthető', () => {
    insertShift('m-1', 'rend-1', '2026-09-01', 'de')

    expect(() => insertShift('m-2', 'rend-1', '2026-09-01', 'du')).not.toThrow()
    expect(() => insertShift('m-3', 'rend-1', '2026-09-02', 'de')).not.toThrow()
    expect(() => insertShift('m-4', 'rend-2', '2026-09-01', 'de')).not.toThrow()
  })
})
