/**
 * A migrációk és a séma EGYÜTT: a `schema.ts` és a `migrations/*.sql` ugyanazt
 * az adatbázist kell hogy leírja. A v3-ban ez a két forrás szabadon elcsúszhatott,
 * mert semmi nem vetette össze őket.
 */
import { readFileSync } from 'node:fs'
import { dedupePriceListItems } from '@produktivpro/contracts'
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

/* ------------------------------------------------------------------ *
 * 0010 — árlista-duplikátumok (11. terv 1. feladat, 68. döntés)
 * ------------------------------------------------------------------ */

/**
 * A tisztítási szabály KÉT helyen fut (SQL a meglévő adatbázisokra,
 * TS az ETL-ben, mert a migrációk a betöltés ELŐTT futnak). Ez a blokk az,
 * ami a kettőt összeköti: ugyanaz a bemenet, ugyanaz a kimenet.
 *
 * A bemenet a VALÓS három árlista alakja, a scratch-másolaton mérve:
 * Ela 44 → 44 (tiszta), Seidel 35 → 12 (11 cikkszám háromszor, egy kétszer),
 * Systec 39 → 18 (21 bájtra azonos ismétlés, plusz 6 olyan cikkszám, ami alatt
 * KÉT, betű szerint eltérő sor él — azokat gép nem dönti el).
 */
const ELA_TETELEK = Array.from({ length: 44 }, (_, i) => ({
  partNumber: `ELA-${String(i).padStart(3, '0')}`,
  name: `Ela tétel ${i}`,
  lotSize: '',
  weightG: 10 + i,
  basePricePer100Eur: 20 + i,
}))

/** 11 cikkszám HÁROMSZOR, egy (`MB44`) kétszer — bájtra azonos másolatokkal. */
const SEIDEL_TETELEK = (() => {
  const egyedi = Array.from({ length: 12 }, (_, i) => ({
    partNumber: i === 11 ? 'MB44' : `SEI-${i}`,
    name: `Seidel tétel ${i}`,
    lotSize: '',
    weightG: 30 + i,
    basePricePer100Eur: 15 + i,
  }))
  const ki: Array<Record<string, unknown>> = []
  for (const t of egyedi) {
    const db = t.partNumber === 'MB44' ? 2 : 3
    for (let n = 0; n < db; n += 1) ki.push({ ...t })
  }
  return ki
})()

/**
 * 18 egyedi sor: 6 magányos + 6 olyan cikkszám, ami alatt KÉT eltérő nevű sor
 * él (négy „(kód)"-utótagos pár, a `W1L+R` alatti két valódi termék, és a két
 * üres cikkszámú sor). A 39-hez 21 bájtra azonos másolat jön.
 */
const SYSTEC_TETELEK = (() => {
  const parok = [
    ['1.902.01.05-ZN-S', 'Euroloc 2 sperrhacken Zn S (37409027)', 'Euroloc 2 sperrhacken Zn S'],
    ['6.50.00.00.04-2-a1', 'Smartstop-2 Kamm-125-2 (31410201)', 'Smartstop-2 Kamm-125-2'],
    ['6.50.10.00.18-W4L', 'Verdrehsicherung W4L-S6 (31102055)', 'Verdrehsicherung W4L-S6'],
    ['6.50.10.00.30-C3R', 'Verdrehsicherung C3R Flanch (31102014)', 'Verdrehsicherung C3R Flanch'],
    ['6.50.10.00.20-W1L+R', 'Verdrehsicherung W1L-S6 (31102015)', 'Verdrehsicherung W1R-S6 (31102006)'],
    ['', 'Euroloc 3 sperrhacken Zn M(E208)', 'VARIL/3DURAL2'],
  ]
  const egyedi: Array<Record<string, unknown>> = []
  for (const [pn, a, b] of parok) {
    egyedi.push({ partNumber: pn, name: a, lotSize: '10000', weightG: 18.5, basePricePer100Eur: 12 })
    egyedi.push({ partNumber: pn, name: b, lotSize: '10000', weightG: 18.5, basePricePer100Eur: 12 })
  }
  for (let i = 0; i < 6; i += 1) {
    egyedi.push({
      partNumber: `SYS-${i}`, name: `Systec tétel ${i}`, lotSize: '10000',
      weightG: 20 + i, basePricePer100Eur: 25 + i,
    })
  }
  // 18 egyedi + 21 bájtra azonos másolat = 39.
  const ki = [...egyedi]
  for (let i = 0; i < 21; i += 1) ki.push({ ...egyedi[i % egyedi.length] })
  return ki
})()

const EREDETI: Record<string, Array<Record<string, unknown>>> = {
  'pl-ela': ELA_TETELEK,
  'pl-seidel': SEIDEL_TETELEK,
  'pl-systec': SYSTEC_TETELEK,
}

/** A 0010 SQL kézzel futtatva — a `freshDatabase` üres táblán már lefuttatta. */
function futtasdA0010Migraciot(conn: Database.Database): void {
  const sql = readFileSync(path.join(MIGRATIONS_DIR, '0010_arlista_duplikatumok.sql'), 'utf8')
  for (const darab of sql.split('--> statement-breakpoint')) {
    if (darab.trim() !== '') conn.exec(darab)
  }
}

function tetelek(id: string): Array<Record<string, unknown>> {
  const row = sqlite.prepare(`SELECT items FROM price_lists WHERE id = ?`).get(id) as { items: string }
  return JSON.parse(row.items) as Array<Record<string, unknown>>
}

function auditSorok(): Array<{ entityName: string; userName: string; changes: string }> {
  return sqlite
    .prepare(
      `SELECT entity_name AS entityName, user_name AS userName, changes
         FROM audit_log WHERE entity_type = 'priceList' ORDER BY entity_name`,
    )
    .all() as Array<{ entityName: string; userName: string; changes: string }>
}

describe('0010 — árlista-duplikátumok (68. döntés)', () => {
  beforeEach(() => {
    const beszur = sqlite.prepare(
      `INSERT INTO price_lists (id, customer_name, burn_rate, mpb_eur_per_kg, current_mp_eur_per_kg, items)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    beszur.run('pl-ela', 'Ela', 0.06, 2.33, 3.35, JSON.stringify(ELA_TETELEK))
    beszur.run('pl-seidel', 'Seidel', 0.06, 3.0, 3.57, JSON.stringify(SEIDEL_TETELEK))
    beszur.run('pl-systec', 'Systec', 0.05, 1.53, 3.35, JSON.stringify(SYSTEC_TETELEK))
  })

  it('a migráció ÉS a dedupePriceListItems ugyanazt adja a három árlistára', () => {
    futtasdA0010Migraciot(sqlite)
    for (const id of Object.keys(EREDETI)) {
      expect(tetelek(id), id).toEqual(dedupePriceListItems(EREDETI[id]).items)
    }
    expect(tetelek('pl-seidel')).toHaveLength(12)
    expect(tetelek('pl-systec')).toHaveLength(18)
    // A TISZTA lista nem változik.
    expect(tetelek('pl-ela')).toHaveLength(44)
  })

  it('minden ÉRINTETT árlistára pontosan egy audit-sor, a régi és az új darabszámmal', () => {
    futtasdA0010Migraciot(sqlite)
    const sorok = auditSorok()
    expect(sorok.map((r) => r.entityName)).toEqual(['Seidel', 'Systec'])
    expect(sorok[0].userName).toBe('migráció (0010)')
    expect(JSON.parse(sorok[0].changes)).toEqual([
      { field: 'items', before: 35, after: 12 },
    ])
    expect(JSON.parse(sorok[1].changes)).toEqual([
      { field: 'items', before: 39, after: 18 },
    ])
  })

  it('ELTÉRŐ nevű, azonos cikkszámú sor MARAD (a Systec 5 jelöltje + 2 üres)', () => {
    futtasdA0010Migraciot(sqlite)
    const systec = tetelek('pl-systec')
    expect(systec.filter((t) => t.partNumber === '6.50.10.00.20-W1L+R')).toHaveLength(2)
    expect(systec.filter((t) => t.partNumber === '')).toHaveLength(2)
    // ELTÉRŐ ÁRÚT sem törölhet — a képlet-invariáns mellett ez a másik
    // pénzügyi biztonsági állítás.
    expect(new Set(systec.map((t) => JSON.stringify(t))).size).toBe(18)
  })

  /**
   * A KÉT implementáció EGY pontban szándékosan eltér, és ezt ki kell mondani,
   * nem elfedni: az SQL a tétel NYERS JSON-szövegére csoportosít (kulcssorrend-
   * FÜGGŐ), a `dedupePriceListItems` kulcsa viszont rendezi a kulcsneveket.
   *
   * Az eltérés IRÁNYA a helyes: a migráció az ÓVATOSABB — pénzügyi adatból nem
   * törölhet olyat, amit szövegben más alakban látunk. A valós adaton nincs
   * hatása (mindkét író ugyanabból az objektum-alakból szerializál), de ha egy
   * jövőbeli író megkeveri a kulcssorrendet, ez a teszt mondja meg, melyik
   * viselkedésre számíthatunk.
   */
  it('kulcssorrend-permutált tétel: a TS összevonja, az SQL MEGTARTJA (szándékos aszimmetria)', () => {
    const a = '{"partNumber":"P1","name":"N","weightG":10,"basePricePer100Eur":5}'
    const b = '{"basePricePer100Eur":5,"weightG":10,"name":"N","partNumber":"P1"}'
    sqlite
      .prepare(
        `INSERT INTO price_lists (id, customer_name, burn_rate, mpb_eur_per_kg, current_mp_eur_per_kg, items)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run('pl-permut', 'Permutált', 0.06, 2.33, 3.35, `[${a},${b}]`)

    futtasdA0010Migraciot(sqlite)

    // SQL: két külön sor marad — a szöveg nem azonos.
    expect(tetelek('pl-permut')).toHaveLength(2)
    // TS: egy sor — a kulcsokat rendezi.
    expect(
      dedupePriceListItems([JSON.parse(a), JSON.parse(b)] as Array<Record<string, unknown>>).items,
    ).toHaveLength(1)
  })

  it('idempotens — másodszor futtatva semmi nem változik és nincs új audit-sor', () => {
    futtasdA0010Migraciot(sqlite)
    const elso = Object.fromEntries(Object.keys(EREDETI).map((id) => [id, tetelek(id)]))
    const auditElso = auditSorok().length

    futtasdA0010Migraciot(sqlite)
    for (const id of Object.keys(EREDETI)) expect(tetelek(id)).toEqual(elso[id])
    expect(auditSorok()).toHaveLength(auditElso)
  })
})
