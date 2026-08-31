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
import { DEFAULT_ROLE_PERMISSIONS } from '@produktivpro/contracts'
import { buildTestApp, sessionCookies } from '../test/helpers.js'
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

/**
 * A PDF-út JOGOSULTSÁGI tesztjei (biztonsági vizsgálat, F1 + F2).
 *
 * A `pdf` szint önmagában CSAK a nyomtatás-képességet nyitja meg; a betöltő
 * ezen felül rendeléseket, vevőket, termékeket és sablonokat OLVAS, a
 * szállítójegy első nyomtatása pedig ÍR (sorszám-pecsét). Ezért a hívónak
 * mindkettőre kell joga — ez a két describe azt méri, hogy a `pdf: read`
 * önmagában semmit nem ad ki és semmit nem ír.
 */
const MINDEN_OLVASAS = {
  ...DEFAULT_ROLE_PERMISSIONS.operator,
  orders: 'read',
  customers: 'read',
  products: 'read',
  templates: 'read',
} as const

describe('POST /generate-pdf — a hívónak a betöltött ERŐFORRÁSOKRA is kell joga (F1)', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>
  let admin: Record<string, string>
  let operator: Record<string, string>

  beforeEach(async () => {
    app = await buildTestApp({ auth: true })
    admin = sessionCookies(app, 'admin')
    operator = sessionCookies(app, 'operator')
  })

  /** A mátrix mentése a VALÓDI végponton — ahogy a beállító képernyő is teszi. */
  async function matrix(operatorSzintek: Record<string, string>): Promise<void> {
    const res = await app.inject({
      method: 'PUT', url: '/api/v1/settings/role-permissions', cookies: admin,
      payload: { operator: operatorSzintek, viewer: DEFAULT_ROLE_PERMISSIONS.viewer },
    })
    expect(res.statusCode).toBe(200)
  }

  /** A jegy első rendelésének azonosítója (a címke-út bemenete). */
  function orderIdOf(noteId: string): string {
    const row = getSqlite().prepare('SELECT order_ids AS o FROM delivery_notes WHERE id = ?').get(noteId) as { o: string }
    return (JSON.parse(row.o) as string[])[0]
  }

  it("szállítólevél `orders: none` mellett 403 — az alapértelmezett operátor pont ilyen", async () => {
    const { noteId } = seedPrintable()
    // Alapértelmezés: pdf 'read', orders/customers/templates 'none'.
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'delivery', entityId: noteId },
    })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('FORBIDDEN')
    // …és tényleg nem is pecsételt: a 403 nem „majdnem sikerült".
    const row = getSqlite().prepare('SELECT sequence_number AS s FROM delivery_notes WHERE id = ?').get(noteId) as { s: string }
    expect(row.s).toBe('')
  })

  it('szállítólevél `customers: none` mellett is 403 (a vevő címe és adószáma a papíron van)', async () => {
    const { noteId } = seedPrintable()
    await matrix({ ...MINDEN_OLVASAS, customers: 'none' })
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'delivery', entityId: noteId },
    })
    expect(res.statusCode).toBe(403)
  })

  it('doboz-etikett `products: none` mellett 403 (a rajzszám és a termék-megjegyzés a címkén van)', async () => {
    const { noteId } = seedPrintable()
    const s = getSqlite()
    const tBox = randomUUID()
    s.prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, 'box-label', 'Doboz', '<div>{{drawingNumber}} {{customer}}</div>')`).run(tBox)
    s.prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'box-label', 'default', NULL, ?)`).run(randomUUID(), tBox)
    await matrix({ ...MINDEN_OLVASAS, products: 'none' })

    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'box-label', entityId: orderIdOf(noteId) },
    })
    expect(res.statusCode).toBe(403)
  })

  it("minden fajta `templates: none` mellett 403 — a sablon TÖRZSE is kiadott adat", async () => {
    const { noteId } = seedPrintable()
    await matrix({ ...MINDEN_OLVASAS, templates: 'none' })
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'delivery', entityId: noteId },
    })
    expect(res.statusCode).toBe(403)
  })

  it('a `pdf: none` továbbra is a KÜLSŐ kapu — a többi szint sem nyitja meg', async () => {
    const { noteId } = seedPrintable()
    await matrix({ ...MINDEN_OLVASAS, orders: 'write', pdf: 'none' })
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'delivery', entityId: noteId },
    })
    expect(res.statusCode).toBe(403)
  })

  describe('a sorszám-pecsét ÍRÁS, nem olvasás (F2)', () => {
    it('csak olvasó jogokkal az ELSŐ nyomtatás 403 — és a számláló nem mozdul', async () => {
      const { noteId } = seedPrintable()
      await matrix(MINDEN_OLVASAS)
      const elotte = getSqlite().prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`).get() as { next: number } | undefined

      const res = await app.inject({
        method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
        payload: { kind: 'delivery', entityId: noteId },
      })
      expect(res.statusCode).toBe(403)

      const utana = getSqlite().prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`).get() as { next: number } | undefined
      expect(utana?.next).toBe(elotte?.next)
      const row = getSqlite().prepare('SELECT sequence_number AS s FROM delivery_notes WHERE id = ?').get(noteId) as { s: string }
      expect(row.s).toBe('')
    })

    it('ÚJRANYOMTATÁS viszont olvasó joggal is megy — az nem foglal semmit', async () => {
      const { noteId } = seedPrintable()
      // Az első (pecsételő) nyomtatás adminnal — innentől a jegynek VAN száma.
      const elso = await app.inject({
        method: 'POST', url: '/api/v1/generate-pdf', cookies: admin,
        payload: { kind: 'delivery', entityId: noteId },
      })
      expect(elso.statusCode).toBe(200)
      const seq = (elso.json() as { sequenceNumber: string }).sequenceNumber

      await matrix(MINDEN_OLVASAS)
      const ujra = await app.inject({
        method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
        payload: { kind: 'delivery', entityId: noteId },
      })
      expect(ujra.statusCode).toBe(200)
      expect((ujra.json() as { sequenceNumber: string }).sequenceNumber).toBe(seq)
    })

    it('`orders: write` mellett az első nyomtatás is megy', async () => {
      const { noteId } = seedPrintable()
      await matrix({ ...MINDEN_OLVASAS, orders: 'write' })
      const res = await app.inject({
        method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
        payload: { kind: 'delivery', entityId: noteId },
      })
      expect(res.statusCode).toBe(200)
      expect((res.json() as { sequenceNumber: string }).sequenceNumber).toMatch(/^SZL\d{4,}$/)
    })

    it('a címke-út olvasó joggal megy — ott nincs mit foglalni', async () => {
      const { noteId } = seedPrintable()
      const s = getSqlite()
      const tBox = randomUUID()
      s.prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, 'box-label', 'Doboz', '<div>{{drawingNumber}}</div>')`).run(tBox)
      s.prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'box-label', 'default', NULL, ?)`).run(randomUUID(), tBox)
      await matrix(MINDEN_OLVASAS)

      const res = await app.inject({
        method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
        payload: { kind: 'box-label', entityId: orderIdOf(noteId) },
      })
      expect(res.statusCode).toBe(200)
      expect((res.json() as { sequenceNumber: string | null }).sequenceNumber).toBeNull()
    })
  })
})
