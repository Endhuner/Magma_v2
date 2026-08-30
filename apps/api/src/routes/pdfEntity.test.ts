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
// nélkül ad vissza Buffer-t ('%PDF' fejléc; a tartalom itt mindegy).
vi.mock('puppeteer-core', () => ({
  default: {
    launch: async () => ({
      newPage: async () => ({
        emulateMediaType: async () => {},
        setContent: async () => {},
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

  it('ismeretlen overrides-kulcs → 400', async () => {
    const { noteId } = seedPrintable()
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf',
      payload: { kind: 'delivery', entityId: noteId, overrides: { nemLetezo: 'x' } },
    })
    expect(res.statusCode).toBe(400)
  })
})
