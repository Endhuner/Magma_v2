/**
 * inventoryService — a gyártásból kiemelt közös készlet-segédek (10. terv
 * 1. feladat). A kiemelés KÉT bővítéssel jár: a bookInventory auditot ír
 * (a keszlet-feltárás kimondott adóssága), és visszaadja az érintett
 * tétel-azonosítót, hogy a hívó a commit UTÁN broadcastolhasson.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { getSqlite } from '../db/connection.js'
import type { AuditActor } from './auditService.js'
import { buildTestApp } from '../test/helpers.js'
import { bookInventory, findInventoryItem, receiveInventory } from './inventoryService.js'

const actor: AuditActor = { userId: 'user-1', userName: 'Teszt Elek', requestId: null }

/** Vevő + termékek + készlet-tételek — közvetlen INSERT (freshDatabase-minta). */
function seed(): void {
  const conn = getSqlite()
  conn.prepare(`insert into customers (id, name) values ('vevo-1', 'Seidel')`).run()
  conn
    .prepare(`insert into users (id, name, role, active) values ('user-1', 'Teszt Elek', 'operator', 1)`)
    .run()
  const termek = conn.prepare(
    `insert into products (id, customer_id, customer_name_snapshot, product_name, drawing_number, nest_count)
     values (?, 'vevo-1', 'Seidel', ?, ?, ?)`,
  )
  termek.run('termek-1', 'Fedél', 'RSZ-1', 4)
  termek.run('termek-2', 'Persely', 'RSZ-9', 2)

  const tetel = conn.prepare(
    `insert into inventory_items
       (id, product_id, product_name, drawing_number, customer_id, customer_name_snapshot,
        quantity, total_shots, item_type)
     values (?, ?, ?, ?, 'vevo-1', 'Seidel', ?, 0, 'termek')`,
  )
  tetel.run('t-a', 'termek-1', 'Fedél', 'RSZ-1', 100)
  tetel.run('t-b', 'nincs-ilyen-pid', 'Alj', 'RSZ-2', 10)
  tetel.run('t-c', 'masik-pid', 'Tető', '', 5)
}

function itemQty(id: string): number {
  return (getSqlite().prepare(`select quantity from inventory_items where id = ?`).get(id) as {
    quantity: number
  }).quantity
}

function lastTx(itemId: string): Record<string, unknown> {
  return getSqlite()
    .prepare(
      `select * from inventory_transactions where inventory_item_id = ? order by created_at desc, rowid desc limit 1`,
    )
    .get(itemId) as Record<string, unknown>
}

function auditRowsFor(entityId: string): Array<{ action: string; changes: string | null }> {
  return getSqlite()
    .prepare(
      `select action, changes from audit_log where entity_type = 'inventory' and entity_id = ? order by created_at`,
    )
    .all(entityId) as Array<{ action: string; changes: string | null }>
}

beforeEach(async () => {
  await buildTestApp()
  seed()
})

describe('inventoryService — kiemelés + audit-pótlás', () => {
  it('findInventoryItem háromlépcsős: productId → vevő+rajzszám → vevő+terméknév; üres string nem találat', () => {
    // 1. lépcső: productId-egyezés
    const elso = findInventoryItem(
      { id: 'r1', product_id: 'termek-1', product_name: 'X', customer_id: 'vevo-1', customer_name_snapshot: 'Seidel' },
      undefined,
    )
    expect(elso?.id).toBe('t-a')

    // 2. lépcső: üres product_id, de vevő+rajzszám egyezik
    const masodik = findInventoryItem(
      { id: 'r2', product_id: '', product_name: 'Nem ez', customer_id: 'vevo-1', customer_name_snapshot: 'Seidel' },
      { id: 'p', product_name: 'Alj', drawing_number: 'RSZ-2', nest_count: null, auto_update_inventory: 1 },
    )
    expect(masodik?.id).toBe('t-b')

    // 3. lépcső: vevő+terméknév
    const harmadik = findInventoryItem(
      { id: 'r3', product_id: '', product_name: 'Tető', customer_id: 'vevo-1', customer_name_snapshot: 'Seidel' },
      { id: 'p', product_name: 'Tető', drawing_number: '', nest_count: null, auto_update_inventory: 1 },
    )
    expect(harmadik?.id).toBe('t-c')

    // Minden mező üres → nem találat (az üres string sosem kulcs)
    const semmi = findInventoryItem(
      { id: 'r4', product_id: '', product_name: '', customer_id: '', customer_name_snapshot: '' },
      undefined,
    )
    expect(semmi).toBeUndefined()
  })

  it('bookInventory auditot ír (a gyártás-terv adóssága): inventory/update sor a quantity-diffel, és visszaadja az itemId-t', () => {
    const itemId = bookInventory(
      { id: 'r1', product_id: 'termek-1', product_name: 'Fedél', customer_id: 'vevo-1', customer_name_snapshot: 'Seidel' },
      { id: 'termek-1', product_name: 'Fedél', drawing_number: 'RSZ-1', nest_count: 4, auto_update_inventory: 1 },
      200,
      100,
      'in',
      'muszak-1',
      actor,
    )
    expect(itemId).toBe('t-a')
    expect(itemQty('t-a')).toBe(300)

    const audit = auditRowsFor('t-a')
    expect(audit.at(-1)?.action).toBe('update')
    expect(JSON.stringify(audit.at(-1)?.changes)).toContain('quantity')
  })

  it('receiveInventory: meglévő tételnél quantity += és location frissül; tranzakció-sor "Raktári bevét" notes-szal, shift_id NULL, order_id NULL', () => {
    const r = receiveInventory(
      { productId: 'termek-1', quantity: 50, location: 'A-1-1', supplier: 'BASF', notes: '' },
      actor,
    )
    expect(r.itemId).toBe('t-a')
    expect(itemQty('t-a')).toBe(150)
    const sor = getSqlite()
      .prepare(`select location from inventory_items where id = 't-a'`)
      .get() as { location: string }
    expect(sor.location).toBe('A-1-1')
    expect(lastTx('t-a')).toMatchObject({ type: 'in', quantity: 50, shift_id: null, order_id: null })
    expect(String(lastTx('t-a').notes)).toContain('Raktári bevét')
    expect(String(lastTx('t-a').notes)).toContain('BASF')
  })

  it('receiveInventory: új terméknél tétel születik totalShots=0-val', () => {
    const r = receiveInventory(
      { productId: 'termek-2', quantity: 50, location: '', supplier: '', notes: '' },
      actor,
    )
    expect(itemQty(r.itemId)).toBe(50)
    const sor = getSqlite()
      .prepare(`select total_shots, product_name from inventory_items where id = ?`)
      .get(r.itemId) as { total_shots: number; product_name: string }
    expect(sor.total_shots).toBe(0)
    expect(sor.product_name).toBe('Persely')
    expect(lastTx(r.itemId)).toMatchObject({ type: 'in', quantity: 50, shift_id: null, order_id: null })
    // Audit is született — a create is nyomot hagy
    expect(auditRowsFor(r.itemId).length).toBeGreaterThan(0)
  })

  it('quantity <= 0 bevét → ValidationError (fields.quantity)', () => {
    expect(() =>
      receiveInventory({ productId: 'termek-1', quantity: 0, location: '', supplier: '', notes: '' }, actor),
    ).toThrowError(/mennyiség/i)
  })
})

/**
 * BIZTONSÁGI FELMÉRÉS — a `bookInventory` két hiányzó bizalmi-határ-őre.
 *
 * 1. A `netDeductedForOrder` a SZÁLLÍTÁS-forrást a `shift_id IS NULL` +
 *    'Selejt%' szöveges jelölőn különbözteti meg. A szabály sehol nem volt
 *    kikényszerítve: egy jövőbeli, `notes` nélküli, műszak nélküli hívó
 *    NÉMÁN újra elfogyasztotta volna a szállítási plafont (az F3 osztálya).
 * 2. A készlet-egyenlegre nem volt >= 0 invariáns (keszlet-pénz F1): a
 *    `bookInventory` plafon nélkül adott hozzá, míg a `deliveryService`
 *    `MAX(0, …)`-lal ír — az aszimmetriából negatív polc lett.
 */
describe('bookInventory — bizalmi-határ őrök', () => {
  const rendeles = {
    id: 'rend-1',
    product_id: 'termek-1',
    product_name: 'Fedél',
    customer_id: 'vevo-1',
    customer_name_snapshot: 'Seidel',
  }

  it('műszak nélküli (shift_id = null) könyvelés forrás-jelölő NÉLKÜL elutasítva', () => {
    expect(() => bookInventory(rendeles, undefined, -10, 0, 'out', null, actor)).toThrowError(
      /forrás-jelölő/i,
    )
    expect(itemQty('t-a')).toBe(100)
  })

  it('műszakos könyvelésnek továbbra sem kell jelölő (a mai hívók így hívnak)', () => {
    expect(() => bookInventory(rendeles, undefined, 10, 20, 'in', 'muszak-1', actor)).not.toThrow()
    expect(itemQty('t-a')).toBe(110)
  })

  it('a készlet nem mehet 0 alá — a túl nagy kivét ValidationError', () => {
    expect(() => bookInventory(rendeles, undefined, -101, 0, 'out', 'muszak-1', actor)).toThrowError(
      /készlet/i,
    )
    expect(itemQty('t-a')).toBe(100)
    // Pontosan 0-ig viszont mehet.
    bookInventory(rendeles, undefined, -100, 0, 'out', 'muszak-1', actor)
    expect(itemQty('t-a')).toBe(0)
  })
})
