/**
 * A `{ kind, entityId }` sablon-út route-tesztjei (43+50. döntés).
 *
 * KÜLÖN fájl a pdf.test.ts mellett, mert más harness kell: itt a
 * `test/helpers.js` `buildTestApp()`-ja fut (valódi tmp-SQLite + migrációk +
 * admin dev-bypass), a pdf.test.ts viszont DB nélkül, mockolt configgal méri
 * a `{ html }`-ág jogosultságait.
 */
import { describe, expect, it, beforeEach, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { buildTestApp } from '../test/helpers.js'
import { getSqlite } from '../db/connection.js'

// A pdf.test.ts puppeteer-core mockja — a renderPdf így valódi Chromium
// nélkül ad vissza Buffer-t ('%PDF' fejléc). A setContent argumentumát
// elfogjuk: így az override-ok tényleges renderelése is állítható.
const captured = vi.hoisted(() => ({ html: '' }))
vi.mock('puppeteer-core', () => ({
  default: {
    launch: async () => ({
      newPage: async () => ({
        emulateMediaType: async () => {},
        setContent: async (html: string) => { captured.html = html },
        pdf: async () => new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      }),
      close: async () => {},
    }),
  },
}))

/** seed: vevő + termék + rendelés + jegy + delivery-sablon default kötéssel
 *  (a templateRender.test.ts seedForest-mintája, rövidítve). */
function seedPrintable(): { noteId: string } {
  const s = getSqlite()
  const customerId = randomUUID()
  const productId = randomUUID()
  const orderId = randomUUID()
  const noteId = randomUUID()
  const templateId = randomUUID()
  s.prepare(`INSERT INTO customers (id, name, language, city, street, postal_code, country, full_address, tax_number)
             VALUES (?, 'Minta GmbH', 'en', 'Stuttgart', 'Musterstr. 1', '70173', 'DE', 'Musterstr. 1, 70173 Stuttgart', 'DE123')`)
    .run(customerId)
  s.prepare(`INSERT INTO products (id, customer_id, product_name, drawing_number, pieces_per_box, boxes_per_pallet, weight_per_piece, notes)
             VALUES (?, ?, 'Fedél 42', '42-A', 50, 15, 320, 'törékeny')`)
    .run(productId, customerId)
  s.prepare(`INSERT INTO orders (id, customer_id, product_id, product_name, designation, order_number, own_order_number,
               amount_pc, boxes_count, pallets_count, gross_weight_kg, material, required_date)
             VALUES (?, ?, ?, 'Fedél 42', 'Öntvény fedél', 'M-14', '450099', 1500, 30, 2, 480, 'AlSi9Cu3', '2026-09-15')`)
    .run(orderId, customerId, productId)
  s.prepare(`INSERT INTO delivery_notes (id, type, order_ids, issue_date) VALUES (?, 'delivery', ?, '2026-08-29')`)
    .run(noteId, JSON.stringify([orderId]))
  s.prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, 'delivery', 'Alap', '<p>{{sequenceNumber}} {{customerName}}</p>')`)
    .run(templateId)
  s.prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'delivery', 'default', NULL, ?)`)
    .run(randomUUID(), templateId)
  return { noteId }
}

describe('POST /generate-pdf { kind, entityId }', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>
  beforeEach(async () => { app = await buildTestApp() })

  it('első hívás: 200, a válaszban a pecsételt sorszám', async () => {
    const { noteId } = seedPrintable()
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf',
      payload: { kind: 'delivery', entityId: noteId },
    })
    expect(res.statusCode).toBe(200)
    const out = res.json() as { sequenceNumber: string | null; filename: string }
    expect(out.sequenceNumber).toMatch(/^SZL\d{4,}$/)
    const row = getSqlite().prepare('SELECT sequence_number AS s FROM delivery_notes WHERE id = ?').get(noteId) as { s: string }
    expect(row.s).toBe(out.sequenceNumber)
  })

  it('újrahívás: ugyanaz a sorszám, a számláló nem mozdul', async () => {
    const { noteId } = seedPrintable()
    const call = () => app.inject({ method: 'POST', url: '/api/v1/generate-pdf', payload: { kind: 'delivery', entityId: noteId } })
    const first = (await call()).json() as { sequenceNumber: string }
    const counter = getSqlite().prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`).get() as { next: number }
    const second = (await call()).json() as { sequenceNumber: string }
    expect(second.sequenceNumber).toBe(first.sequenceNumber)
    const after = getSqlite().prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`).get() as { next: number }
    expect(after.next).toBe(counter.next)
  })

  it('cmr: CMR-prefixű pecsét, az overrides bekerül a renderelt HTML-be', async () => {
    const { noteId } = seedPrintable()
    const s = getSqlite()
    // cmr sablon + default kötés + cmr jegy ugyanarra a rendelésre
    const orderIds = (s.prepare('SELECT order_ids AS o FROM delivery_notes WHERE id = ?').get(noteId) as { o: string }).o
    const tCmr = randomUUID()
    s.prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, 'cmr', 'CMR', '<p>{{sequenceNumber}} {{carrierName}}</p>')`)
      .run(tCmr)
    s.prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'cmr', 'default', NULL, ?)`)
      .run(randomUUID(), tCmr)
    const cmrNoteId = randomUUID()
    s.prepare(`INSERT INTO delivery_notes (id, type, order_ids, issue_date) VALUES (?, 'cmr', ?, '2026-08-29')`)
      .run(cmrNoteId, orderIds)

    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf',
      payload: { kind: 'cmr', entityId: cmrNoteId, overrides: { carrierName: 'Trans Kft.' } },
    })
    expect(res.statusCode).toBe(200)
    expect((res.json() as { sequenceNumber: string }).sequenceNumber).toMatch(/^CMR\d{4,}$/)
    expect(captured.html).toContain('Trans Kft.')
  })

  it('címke-út: az override a címke-cellákba is bekerül (pallet-label)', async () => {
    const { noteId } = seedPrintable()
    const s = getSqlite()
    const tPallet = randomUUID()
    s.prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, 'pallet-label', 'Raklap', '<div>{{customerCity}}</div>')`)
      .run(tPallet)
    s.prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'pallet-label', 'default', NULL, ?)`)
      .run(randomUUID(), tPallet)
    const orderId = (JSON.parse((s.prepare('SELECT order_ids AS o FROM delivery_notes WHERE id = ?').get(noteId) as { o: string }).o) as string[])[0]

    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf',
      payload: { kind: 'pallet-label', entityId: orderId, overrides: { customerCity: 'Győr' } },
    })
    expect(res.statusCode).toBe(200)
    expect((res.json() as { sequenceNumber: string | null }).sequenceNumber).toBeNull()
    expect(captured.html).toContain('Győr') // a label.fields-ből renderel, nem a data.fields-ből
  })

  it('fajta-őr: delivery-jegyre kind=cmr → 400, és a jegy nem pecsételődik', async () => {
    const { noteId } = seedPrintable()
    const s = getSqlite()
    // cmr sablon+kötés IS van — őr nélkül a kérés sikerülne, és CMR-előtagú
    // számot pecsételne egy szállítólevélre (50. döntés sérülne).
    const tCmr = randomUUID()
    s.prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, 'cmr', 'CMR', '<p>{{sequenceNumber}}</p>')`)
      .run(tCmr)
    s.prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'cmr', 'default', NULL, ?)`)
      .run(randomUUID(), tCmr)

    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf',
      payload: { kind: 'cmr', entityId: noteId }, // a jegy típusa 'delivery'!
    })
    expect(res.statusCode).toBe(400)
    const row = s.prepare('SELECT sequence_number AS s FROM delivery_notes WHERE id = ?').get(noteId) as { s: string }
    expect(row.s).toBe('') // nem pecsételődött
  })

  it('ismeretlen overrides-kulcs → 400', async () => {
    const { noteId } = seedPrintable()
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf',
      payload: { kind: 'delivery', entityId: noteId, overrides: { nemLetezo: 'x' } },
    })
    expect(res.statusCode).toBe(400)
  })
})
