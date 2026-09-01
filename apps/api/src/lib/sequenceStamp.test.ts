import { describe, expect, it, beforeEach } from 'vitest'
import { randomUUID } from 'node:crypto'
import { buildTestApp } from '../test/helpers.js'
import { getSqlite } from '../db/connection.js'
import { systemActor } from './auditService.js'
import { ensureSequenceStamped } from './sequenceStamp.js'

function seedNote(): string {
  const id = randomUUID()
  getSqlite()
    .prepare(`INSERT INTO delivery_notes (id, type, order_ids) VALUES (?, 'delivery', '[]')`)
    .run(id)
  return id
}

describe('ensureSequenceStamped — a szám az entitásé (50. döntés)', () => {
  beforeEach(async () => { await buildTestApp() })

  it('első hívás: foglal ÉS pecsétel, egy tranzakcióban', () => {
    const noteId = seedNote()
    const seq = ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    expect(seq).toMatch(/^SZL\d{4,}$/)
    const row = getSqlite()
      .prepare('SELECT sequence_number AS s FROM delivery_notes WHERE id = ?')
      .get(noteId) as { s: string }
    expect(row.s).toBe(seq)
  })

  it('második hívás: NEM foglal újat — a számláló sem mozdul', () => {
    const noteId = seedNote()
    const first = ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    const counterBefore = getSqlite()
      .prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`)
      .get() as { next: number }
    const second = ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    expect(second).toBe(first)
    const counterAfter = getSqlite()
      .prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`)
      .get() as { next: number }
    expect(counterAfter.next).toBe(counterBefore.next)
  })

  it('nem létező jegy → 404-es tipizált hiba', () => {
    expect(() => ensureSequenceStamped('nincs', 'delivery', systemActor(), true)).toThrow(/nem található/i)
  })

  it('a pecsételésről audit-sor születik', () => {
    const noteId = seedNote()
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    const n = getSqlite()
      .prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE entity_type = 'deliveryNote' AND entity_id = ?`)
      .get(noteId) as { n: number }
    expect(n.n).toBe(1)
  })
})

/**
 * A pecsét ÍRÁS — a `mayAllocate: false` a hívó olvasó-jogát jelenti
 * (biztonsági vizsgálat, F2). A route-szintű mérés a `pdfEntity.test.ts`-ben van.
 */
describe('mayAllocate — foglalhat-e egyáltalán a hívó', () => {
  beforeEach(async () => { await buildTestApp() })

  it('pecsételetlen jegy + false → dobás, és a számláló SEM mozdul', () => {
    const noteId = seedNote()
    expect(() => ensureSequenceStamped(noteId, 'delivery', systemActor(), false)).toThrow(/írási jog/i)
    const counter = getSqlite()
      .prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`)
      .get() as { next: number } | undefined
    expect(counter?.next ?? 1).toBe(1)
    const row = getSqlite()
      .prepare('SELECT sequence_number AS s FROM delivery_notes WHERE id = ?')
      .get(noteId) as { s: string }
    expect(row.s).toBe('')
  })

  it('MÁR pecsételt jegy + false → visszaadja a meglévő számot (újranyomtatás)', () => {
    const noteId = seedNote()
    const seq = ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    expect(ensureSequenceStamped(noteId, 'delivery', systemActor(), false)).toBe(seq)
  })
})

/**
 * A KIÁLLÍTÁS pillanata = a jegy sorszámot kap. A vevő adatai ilyenkor
 * fagynak be a jegyre, hogy egy későbbi cégnév-, adószám-, cím- vagy
 * nyelvváltás ne írhassa át visszamenőleg a már kiadott papírt.
 */
describe('vevő-pillanatkép — a kiállításkori adat a jegyre fagy', () => {
  beforeEach(async () => { await buildTestApp() })

  /** vevő + rendelés + hozzájuk tartozó, még pecsételetlen jegy. */
  function seedNoteWithCustomer(): { noteId: string; customerId: string } {
    const s = getSqlite()
    const customerId = randomUUID()
    const productId = randomUUID()
    const orderId = randomUUID()
    const noteId = randomUUID()
    s.prepare(`INSERT INTO customers (id, name, language, city, country, full_address, tax_number)
               VALUES (?, 'Minta GmbH', 'en', 'Stuttgart', 'DE', 'Musterstr. 1, 70173 Stuttgart', 'DE123')`)
      .run(customerId)
    s.prepare(`INSERT INTO products (id, customer_id, product_name) VALUES (?, ?, 'Fedél 42')`)
      .run(productId, customerId)
    s.prepare(`INSERT INTO orders (id, customer_id, product_id, product_name, amount_pc)
               VALUES (?, ?, ?, 'Fedél 42', 100)`)
      .run(orderId, customerId, productId)
    s.prepare(`INSERT INTO delivery_notes (id, type, order_ids) VALUES (?, 'delivery', ?)`)
      .run(noteId, JSON.stringify([orderId]))
    return { noteId, customerId }
  }

  function snapshotOf(noteId: string): Record<string, string> {
    return getSqlite()
      .prepare(
        `SELECT customer, customer_address AS address, customer_city AS city, customer_country AS country,
                customer_tax_number AS taxNumber, customer_language AS language
           FROM delivery_notes WHERE id = ?`,
      )
      .get(noteId) as Record<string, string>
  }

  it('az első pecsét befagyasztja a vevő nevét, címét, adószámát, országát és nyelvét', () => {
    const { noteId } = seedNoteWithCustomer()
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    expect(snapshotOf(noteId)).toEqual({
      customer: 'Minta GmbH',
      address: 'Musterstr. 1, 70173 Stuttgart',
      city: 'Stuttgart',
      country: 'DE',
      taxNumber: 'DE123',
      language: 'en',
    })
  })

  it('újranyomtatás NEM frissíti a pillanatképet a vevő MAI adatára', () => {
    const { noteId, customerId } = seedNoteWithCustomer()
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    getSqlite()
      .prepare(`UPDATE customers SET name = 'Muster Holding AG', tax_number = 'DE999', language = 'de' WHERE id = ?`)
      .run(customerId)
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    const snapshot = snapshotOf(noteId)
    expect(snapshot.customer).toBe('Minta GmbH')
    expect(snapshot.taxNumber).toBe('DE123')
    expect(snapshot.language).toBe('en')
  })

  it('a jegyen MÁR meglévő címzett-nevet a pecsét nem írja felül', () => {
    const { noteId } = seedNoteWithCustomer()
    getSqlite().prepare(`UPDATE delivery_notes SET customer = 'Egyedi címzett' WHERE id = ?`).run(noteId)
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    const snapshot = snapshotOf(noteId)
    expect(snapshot.customer).toBe('Egyedi címzett')
    expect(snapshot.taxNumber).toBe('DE123') // az üres mezők viszont feltöltődnek
  })

  it('rendelés nélküli jegynél nincs mit befagyasztani — a pecsét ettől még megvan', () => {
    const noteId = seedNote() // order_ids = '[]'
    expect(ensureSequenceStamped(noteId, 'delivery', systemActor(), true)).toMatch(/^SZL\d{4,}$/)
    expect(snapshotOf(noteId).customer).toBe('')
  })
})
