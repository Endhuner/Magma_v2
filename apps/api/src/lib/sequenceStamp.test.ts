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
    const seq = ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    expect(seq).toMatch(/^SZL\d{4,}$/)
    const row = getSqlite()
      .prepare('SELECT sequence_number AS s FROM delivery_notes WHERE id = ?')
      .get(noteId) as { s: string }
    expect(row.s).toBe(seq)
  })

  it('második hívás: NEM foglal újat — a számláló sem mozdul', () => {
    const noteId = seedNote()
    const first = ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    const counterBefore = getSqlite()
      .prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`)
      .get() as { next: number }
    const second = ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    expect(second).toBe(first)
    const counterAfter = getSqlite()
      .prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`)
      .get() as { next: number }
    expect(counterAfter.next).toBe(counterBefore.next)
  })

  it('nem létező jegy → 404-es tipizált hiba', () => {
    expect(() => ensureSequenceStamped('nincs', 'delivery', systemActor(), true, null)).toThrow(/nem található/i)
  })

  it('a pecsételésről audit-sor születik', () => {
    const noteId = seedNote()
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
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
    expect(() => ensureSequenceStamped(noteId, 'delivery', systemActor(), false, null)).toThrow(/írási jog/i)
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
    const seq = ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    expect(ensureSequenceStamped(noteId, 'delivery', systemActor(), false, null)).toBe(seq)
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
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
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
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    getSqlite()
      .prepare(`UPDATE customers SET name = 'Muster Holding AG', tax_number = 'DE999', language = 'de' WHERE id = ?`)
      .run(customerId)
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    const snapshot = snapshotOf(noteId)
    expect(snapshot.customer).toBe('Minta GmbH')
    expect(snapshot.taxNumber).toBe('DE123')
    expect(snapshot.language).toBe('en')
  })

  it('a jegyen MÁR meglévő címzett-nevet a pecsét nem írja felül', () => {
    const { noteId } = seedNoteWithCustomer()
    getSqlite().prepare(`UPDATE delivery_notes SET customer = 'Egyedi címzett' WHERE id = ?`).run(noteId)
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    const snapshot = snapshotOf(noteId)
    expect(snapshot.customer).toBe('Egyedi címzett')
    expect(snapshot.taxNumber).toBe('DE123') // az üres mezők viszont feltöltődnek
  })

  it('rendelés nélküli jegynél nincs mit befagyasztani — a pecsét ettől még megvan', () => {
    const noteId = seedNote() // order_ids = '[]'
    expect(ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)).toMatch(/^SZL\d{4,}$/)
    expect(snapshotOf(noteId).customer).toBe('')
  })

  it('a pecsét PILLANATKÉP-JELÖLŐT ír — az üres mező is „le van fényképezve" (4.3.1, P2)', () => {
    const { noteId, customerId } = seedNoteWithCustomer()
    getSqlite().prepare(`UPDATE customers SET country = '' WHERE id = ?`).run(customerId)
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    const row = getSqlite()
      .prepare(`SELECT customer_snapshot_at AS at, customer_country AS country FROM delivery_notes WHERE id = ?`)
      .get(noteId) as { at: string; country: string }
    expect(row.at).not.toBe('') // a jelölő áll
    expect(row.country).toBe('') // az üres a kiállításkori igazság, nem hiány
  })
})

/**
 * A SABLON is a kiállítás pillanatában kötődik a bizonylathoz (4.3.1, P2):
 * a pecsét elteszi a sablon AKKORI állapotát a verziótörténetbe, és a jegyre
 * írja a (sablon, verzió) párost — az újranyomtatás onnan olvas.
 */
describe('sablon-kötés a pecséttel', () => {
  beforeEach(async () => { await buildTestApp() })

  function seedTemplate(body = '<p>{{sequenceNumber}}</p>'): string {
    const id = randomUUID()
    getSqlite()
      .prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, 'delivery', 'Alap', ?)`)
      .run(id, body)
    return id
  }

  function bekotve(noteId: string): { templateId: string; version: number | null } {
    return getSqlite()
      .prepare(`SELECT template_id AS templateId, template_version AS version FROM delivery_notes WHERE id = ?`)
      .get(noteId) as { templateId: string; version: number | null }
  }

  it('az első pecsét elteszi a sablon állapotát és ráírja a jegyre', () => {
    const noteId = seedNote()
    const templateId = seedTemplate()
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, templateId)

    const kotes = bekotve(noteId)
    expect(kotes.templateId).toBe(templateId)
    expect(kotes.version).toBe(1)
    const verzio = getSqlite()
      .prepare(`SELECT body FROM document_template_versions WHERE template_id = ? AND version = 1`)
      .get(templateId) as { body: string } | undefined
    expect(verzio?.body).toBe('<p>{{sequenceNumber}}</p>')
  })

  it('változatlan sablonnál a második jegy UGYANARRA a verzióra köt — nincs sor-duplikálás', () => {
    const templateId = seedTemplate()
    const egyik = seedNote()
    const masik = seedNote()
    ensureSequenceStamped(egyik, 'delivery', systemActor(), true, templateId)
    ensureSequenceStamped(masik, 'delivery', systemActor(), true, templateId)

    expect(bekotve(masik).version).toBe(bekotve(egyik).version)
    const { n } = getSqlite()
      .prepare(`SELECT COUNT(*) AS n FROM document_template_versions WHERE template_id = ?`)
      .get(templateId) as { n: number }
    expect(n).toBe(1)
  })

  it('újranyomtatás nem köt újra — a jegy a kiállításkori verzión marad', () => {
    const noteId = seedNote()
    const templateId = seedTemplate()
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, templateId)
    getSqlite().prepare(`UPDATE document_templates SET body = '<p>ÚJ</p>' WHERE id = ?`).run(templateId)
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, templateId)

    expect(bekotve(noteId).version).toBe(1)
  })

  it('templateId nélkül (örökölt hívó) nincs kötés — a pecsét attól még megvan', () => {
    const noteId = seedNote()
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    const kotes = bekotve(noteId)
    expect(kotes.templateId).toBe('')
    expect(kotes.version).toBeNull()
  })
})

/**
 * A FELADÓ (saját cég) adata is a kiállításkor fagy a jegyre (0008): egy
 * későbbi székhely- vagy adószám-váltás nem írhatja át a kiadott papírt.
 * A jelölő UGYANAZ a customer_snapshot_at — egy pecsét-pillanat van.
 */
describe('feladó-pillanatkép — a kiállításkori cégadat a jegyre fagy', () => {
  beforeEach(async () => { await buildTestApp() })

  function cegBeallitas(value: Record<string, string>): void {
    getSqlite()
      .prepare(
        `INSERT INTO app_settings (key, value) VALUES ('company', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(JSON.stringify(value))
  }

  function feladoOf(noteId: string): Record<string, string> {
    return getSqlite()
      .prepare(
        `SELECT sender_name AS name, sender_address AS address, sender_city AS city,
                sender_country AS country, sender_tax_number AS taxNumber
           FROM delivery_notes WHERE id = ?`,
      )
      .get(noteId) as Record<string, string>
  }

  it('az első pecsét befagyasztja a feladó nevét, címét, városát, országát és adószámát', () => {
    cegBeallitas({ name: 'Régi Kft', address: 'Régi u. 1.', city: 'Győr', country: 'HU', taxNumber: 'HU111' })
    const noteId = seedNote()
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    expect(feladoOf(noteId)).toEqual({
      name: 'Régi Kft',
      address: 'Régi u. 1.',
      city: 'Győr',
      country: 'HU',
      taxNumber: 'HU111',
    })
  })

  it('újranyomtatás NEM frissíti a feladó-pillanatképet a MAI beállításra', () => {
    cegBeallitas({ name: 'Régi Kft', address: 'Régi u. 1.', city: 'Győr', country: 'HU', taxNumber: 'HU111' })
    const noteId = seedNote()
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    cegBeallitas({ name: 'Új Zrt', address: 'Új tér 2.', city: 'Pécs', country: 'HU', taxNumber: 'HU999' })
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    const felado = feladoOf(noteId)
    expect(felado.name).toBe('Régi Kft')
    expect(felado.address).toBe('Régi u. 1.')
    expect(felado.taxNumber).toBe('HU111')
  })

  it('beállítás-sor híján a beégetett alapérték fagy be — az is kiállításkori igazság', () => {
    const noteId = seedNote()
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)
    expect(feladoOf(noteId).name).toBe('Magma Kft')
    expect(feladoOf(noteId).taxNumber).toBe('HU10368152-2-43')
  })
})
