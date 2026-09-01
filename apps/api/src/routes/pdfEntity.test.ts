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
 * A PDF-út JOGOSULTSÁGI tesztjei (F1 + F2, majd a 2. kör KETTÉOSZTÁSA).
 *
 * A mérendő szabály fajtánként MÁS, és pont ez a lényeg:
 *
 *   címke  → `pdf-label` ÖNMAGÁBAN elég (képesség-jog). Se `orders`, se
 *            `products`, se `customers`, se `templates` nem kell hozzá —
 *            különben a műhely a saját címkéjét sem tudná kinyomtatni anélkül,
 *            hogy megnyitnánk neki a teljes vevő- és rendelés-listát.
 *   jegy   → `pdf-document` **és** `orders` **és** `customers` **és**
 *            `templates` — a papíron a vevő teljes címe és adószáma van.
 *
 * A sorszám-pecsét szabálya (F2) érintetlen: az ÍRÁS, tehát `orders: write`.
 */
const MINDEN_OLVASAS = {
  ...DEFAULT_ROLE_PERMISSIONS.operator,
  orders: 'read',
  customers: 'read',
  products: 'read',
  templates: 'read',
  'pdf-document': 'read',
} as const

describe('POST /generate-pdf — fajtánként más jog-lista (F1 + kettéosztás)', () => {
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

  /** Doboz- és raklap-sablon default kötéssel (a címke-út enélkül 404-et adna). */
  function seedLabelTemplates(): void {
    const s = getSqlite()
    for (const [kind, body] of [
      ['box-label', '<div>{{drawingNumber}} {{customer}}</div>'],
      ['pallet-label', '<div>{{customerName}} {{customerCity}}</div>'],
    ] as const) {
      const id = randomUUID()
      s.prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, ?, ?, ?)`).run(id, kind, kind, body)
      s.prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, ?, 'default', NULL, ?)`)
        .run(randomUUID(), kind, id)
    }
  }

  // --- A címke KÉPESSÉG-jog ------------------------------------------------

  it('ALAPÉRTELMEZETT operátor: a doboz-etikett 200 — ezért létezik a `pdf-label`', async () => {
    const { noteId } = seedPrintable()
    seedLabelTemplates()
    // Semmi mátrix-mentés: a gyári alapérték (pdf-label: read, minden lista: none).
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'box-label', entityId: orderIdOf(noteId) },
    })
    expect(res.statusCode).toBe(200)
    expect((res.json() as { sequenceNumber: string | null }).sequenceNumber).toBeNull()
  })

  it('ALAPÉRTELMEZETT operátor: a szállítólevél és a CMR viszont 403', async () => {
    const { noteId } = seedPrintable()
    const szl = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'delivery', entityId: noteId },
    })
    expect(szl.statusCode).toBe(403)
    expect(szl.json().error.code).toBe('FORBIDDEN')
    // …és tényleg nem is pecsételt: a 403 nem „majdnem sikerült".
    const row = getSqlite().prepare('SELECT sequence_number AS s FROM delivery_notes WHERE id = ?').get(noteId) as { s: string }
    expect(row.s).toBe('')

    const cmr = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'cmr', entityId: noteId },
    })
    expect(cmr.statusCode).toBe(403)
  })

  it('`pdf-label` MELLETT `orders/products/customers/templates: none` — a címke akkor is 200', async () => {
    const { noteId } = seedPrintable()
    seedLabelTemplates()
    const orderId = orderIdOf(noteId)
    await matrix({
      ...DEFAULT_ROLE_PERMISSIONS.operator,
      orders: 'none', products: 'none', customers: 'none', templates: 'none',
      'pdf-label': 'read',
    })

    for (const kind of ['box-label', 'pallet-label'] as const) {
      const res = await app.inject({
        method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
        payload: { kind, entityId: orderId },
      })
      expect(res.statusCode, kind).toBe(200)
    }

    // …a szállítólevél viszont ettől NEM nyílik meg.
    const szl = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'delivery', entityId: noteId },
    })
    expect(szl.statusCode).toBe(403)
  })

  it('`pdf-label: none` — a címke 403, akkor is, ha MINDEN lista olvasható', async () => {
    const { noteId } = seedPrintable()
    seedLabelTemplates()
    await matrix({ ...MINDEN_OLVASAS, 'pdf-label': 'none' })
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'box-label', entityId: orderIdOf(noteId) },
    })
    expect(res.statusCode).toBe(403)
  })

  // --- A dokumentum SZIGORÚ marad ------------------------------------------

  it('`pdf-document` MELLETT `customers: none` — 403 (a cím és az adószám a papíron van)', async () => {
    const { noteId } = seedPrintable()
    await matrix({ ...MINDEN_OLVASAS, customers: 'none' })
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'delivery', entityId: noteId },
    })
    expect(res.statusCode).toBe(403)
  })

  it('`pdf-document` MELLETT `orders: none` — 403', async () => {
    const { noteId } = seedPrintable()
    await matrix({ ...MINDEN_OLVASAS, orders: 'none' })
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'delivery', entityId: noteId },
    })
    expect(res.statusCode).toBe(403)
  })

  it('`templates: none` mellett is 403 — a sablon TÖRZSE is kiadott adat', async () => {
    const { noteId } = seedPrintable()
    await matrix({ ...MINDEN_OLVASAS, templates: 'none' })
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'delivery', entityId: noteId },
    })
    expect(res.statusCode).toBe(403)
  })

  it('`pdf-document: none` — minden lista olvasható, a jegy mégis 403', async () => {
    const { noteId } = seedPrintable()
    await matrix({ ...MINDEN_OLVASAS, orders: 'write', 'pdf-document': 'none' })
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'delivery', entityId: noteId },
    })
    expect(res.statusCode).toBe(403)
  })

  // --- Örökölt `pdf` kulcs (verziófrissítés) --------------------------------

  it('a RÉGI, egyetlen `pdf: read` kulcs → címke megy, szállítólevél nem', async () => {
    const { noteId } = seedPrintable()
    seedLabelTemplates()
    // Ahogy egy frissítés ELŐTT mentett sor néz ki: `pdf`, új kulcsok nélkül.
    // Kézzel a DB-be, mert a mai végpont (helyesen) 400-zal utasítaná el.
    getSqlite()
      .prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES ('role-permissions', ?, '')`)
      .run(JSON.stringify({
        operator: { orders: 'read', customers: 'read', products: 'read', templates: 'read', pdf: 'read' },
        viewer: { pdf: 'none' },
      }))

    const cimke = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'box-label', entityId: orderIdOf(noteId) },
    })
    expect(cimke.statusCode).toBe(200)

    // A `pdf-document` NEM jár automatikusan — ez a biztonságosabb olvasat.
    const szl = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'delivery', entityId: noteId },
    })
    expect(szl.statusCode).toBe(403)
  })

  it('ISMERETLEN (nem `pdf`) kulcs → zárva bukás, nem összeomlás', async () => {
    const { noteId } = seedPrintable()
    seedLabelTemplates()
    getSqlite()
      .prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES ('role-permissions', ?, '')`)
      .run(JSON.stringify({ operator: { kitalalt: 'write', 'pdf-label': 'read' }, viewer: {} }))

    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'box-label', entityId: orderIdOf(noteId) },
    })
    expect(res.statusCode).toBe(403)
  })

  it('SÉRÜLT blob → zárva bukás, nem összeomlás', async () => {
    const { noteId } = seedPrintable()
    seedLabelTemplates()
    getSqlite()
      .prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES ('role-permissions', '{ ez nem json', '')`)
      .run()

    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'box-label', entityId: orderIdOf(noteId) },
    })
    expect(res.statusCode).toBe(403)
    // Az admin ettől nem esik ki: ő sosem a tárolt mátrixból dolgozik.
    const adminRes = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: admin,
      payload: { kind: 'box-label', entityId: orderIdOf(noteId) },
    })
    expect(adminRes.statusCode).toBe(200)
  })

  // --- A sorszám-pecsét ÍRÁS (F2) — VÁLTOZATLAN ----------------------------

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

    it('a címke-út `orders: none` mellett is megy — ott nincs mit foglalni', async () => {
      const { noteId } = seedPrintable()
      seedLabelTemplates()
      await matrix({ ...DEFAULT_ROLE_PERMISSIONS.operator, orders: 'none' })
      const res = await app.inject({
        method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
        payload: { kind: 'box-label', entityId: orderIdOf(noteId) },
      })
      expect(res.statusCode).toBe(200)
      expect((res.json() as { sequenceNumber: string | null }).sequenceNumber).toBeNull()
    })
  })
})

/**
 * A PECSÉTELT BIZONYLAT ZÁRT (4.3.1, P2). A 4. kör a vevő-adatot fagyasztotta,
 * de az átnézés HÁROM mért rést talált: a kérés `language` mezője felülírta a
 * rögzített nyelvet, az `overrides` átírta a mezőket, és a sablon szerkesztése
 * megváltoztatta az újranyomtatást. Negyedikként: az üres-a-kiállításkor mező
 * a vevőtörzs KÉSŐBBI kitöltését mutatta vissza. Mind a négy itt van mérve.
 */
describe('pecsételt bizonylat — a kérés nem írhatja át', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>
  beforeEach(async () => { app = await buildTestApp() })

  function nyomtat(payload: Record<string, unknown>) {
    return app.inject({ method: 'POST', url: '/api/v1/generate-pdf', payload })
  }

  it('a rögzített nyelvű bizonylaton a `language` felülírás 400 — a papír nem vált nyelvet', async () => {
    const { noteId } = seedPrintable()
    getSqlite()
      .prepare(`UPDATE document_templates SET body = ?, translations = ? WHERE kind = 'delivery'`)
      .run(
        '<p>{{t.title}} {{customerName}}</p>',
        JSON.stringify({ title: { hu: 'SZÁLLÍTÓLEVÉL', en: 'DELIVERY NOTE', de: 'LIEFERSCHEIN' } }),
      )
    const elso = await nyomtat({ kind: 'delivery', entityId: noteId })
    expect(elso.statusCode).toBe(200)
    expect(captured.html).toContain('DELIVERY NOTE') // a vevő nyelve: en

    captured.html = ''
    const nemet = await nyomtat({ kind: 'delivery', entityId: noteId, language: 'de' })
    expect(nemet.statusCode).toBe(400)
    expect(captured.html).not.toContain('LIEFERSCHEIN') // nem is renderelt

    // Az AZONOS nyelv viszont nem hiba — nem változtatna semmin.
    const ugyanaz = await nyomtat({ kind: 'delivery', entityId: noteId, language: 'en' })
    expect(ugyanaz.statusCode).toBe(200)
    expect(captured.html).toContain('DELIVERY NOTE')
  })

  it('pecsételt bizonylaton az `overrides` 400 — a mezők nem írhatók át utólag', async () => {
    const { noteId } = seedPrintable()
    expect((await nyomtat({ kind: 'delivery', entityId: noteId })).statusCode).toBe(200)

    captured.html = ''
    const res = await nyomtat({
      kind: 'delivery', entityId: noteId, overrides: { customerName: 'Csaló Kft.' },
    })
    expect(res.statusCode).toBe(400)
    expect(captured.html).not.toContain('Csaló Kft.')
  })

  it('a sablon KÉSŐBBI szerkesztése nem változtatja meg az újranyomtatást', async () => {
    const { noteId } = seedPrintable()
    expect((await nyomtat({ kind: 'delivery', entityId: noteId })).statusCode).toBe(200)
    expect(captured.html).toContain('Minta GmbH')

    getSqlite()
      .prepare(`UPDATE document_templates SET body = '<p>ÁTÍRT TÖRZS {{customerName}}</p>' WHERE kind = 'delivery'`)
      .run()

    const ujra = await nyomtat({ kind: 'delivery', entityId: noteId })
    expect(ujra.statusCode).toBe(200)
    expect(captured.html).not.toContain('ÁTÍRT TÖRZS') // a kiállításkori sablon
    expect(captured.html).toContain('Minta GmbH')
  })

  it('az ÜRES-a-kiállításkor mező üres marad — a vevőtörzs későbbi kitöltése nem szivárog vissza', async () => {
    const { noteId } = seedPrintable()
    const s = getSqlite()
    s.prepare(`UPDATE document_templates SET body = '<p>{{customerName}} [{{customerCountry}}]</p>' WHERE kind = 'delivery'`).run()
    s.prepare(`UPDATE customers SET country = ''`).run() // a kiállításkor nincs ország

    expect((await nyomtat({ kind: 'delivery', entityId: noteId })).statusCode).toBe(200)

    s.prepare(`UPDATE customers SET country = 'Németország'`).run() // utólagos kitöltés
    const ujra = await nyomtat({ kind: 'delivery', entityId: noteId })
    expect(ujra.statusCode).toBe(200)
    expect(captured.html).not.toContain('Németország')
  })

  it('ÖRÖKÖLT (pillanatkép-jelölő nélküli) jegynél a vevőtörzs marad a tartalék', async () => {
    const { noteId } = seedPrintable()
    const s = getSqlite()
    // Egy v3-ból migrált jegy alakja: pecsételt, de pillanatkép és jelölő nélkül.
    s.prepare(`UPDATE delivery_notes SET sequence_number = 'SZL0022' WHERE id = ?`).run(noteId)

    const res = await nyomtat({ kind: 'delivery', entityId: noteId })
    expect(res.statusCode).toBe(200)
    expect(captured.html).toContain('Minta GmbH') // a törzsből — nincs pillanatkép
  })
})

/**
 * A VÉGIGJÁTSZOTT eset: kiállítunk egy szállítólevelet, utána a vevő nevet,
 * adószámot és nyelvet vált, majd ugyanazt a bizonylatot újranyomtatjuk.
 * A papírnak a RÉGI adatot kell hoznia — a sorszám ugyanaz.
 */
describe('újranyomtatás — a bizonylat a kiállításkori vevőt mutatja', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>
  beforeEach(async () => { app = await buildTestApp() })

  it('cégnév-, adószám- és nyelvváltás után is a régi papír jön ki', async () => {
    const { noteId } = seedPrintable()
    const s = getSqlite()
    // A sablon kiírja a nevet, az adószámot és egy SZÓTÁRAZOTT címet is:
    // így a nyelv-választás is látszik a kimeneten.
    s.prepare(`UPDATE document_templates SET body = ?, translations = ? WHERE kind = 'delivery'`)
      .run(
        '<p>{{t.title}} {{customerName}} {{customerTaxNumber}}</p>',
        JSON.stringify({ title: { hu: 'SZÁLLÍTÓLEVÉL', en: 'DELIVERY NOTE', de: 'LIEFERSCHEIN' } }),
      )
    const nyomtat = () =>
      app.inject({ method: 'POST', url: '/api/v1/generate-pdf', payload: { kind: 'delivery', entityId: noteId } })

    const first = (await nyomtat()).json() as { sequenceNumber: string }
    expect(captured.html).toContain('DELIVERY NOTE') // a vevő nyelve akkor: en
    expect(captured.html).toContain('Minta GmbH')
    expect(captured.html).toContain('DE123')

    // A vevő azóta átalakult: új cégnév, új adószám, új nyelv.
    s.prepare(`UPDATE customers SET name = 'Muster Holding AG', tax_number = 'DE999', language = 'de'`).run()

    const second = (await nyomtat()).json() as { sequenceNumber: string }
    expect(second.sequenceNumber).toBe(first.sequenceNumber) // UGYANAZ a bizonylat
    expect(captured.html).toContain('DELIVERY NOTE') // NEM 'LIEFERSCHEIN'
    expect(captured.html).toContain('Minta GmbH')
    expect(captured.html).toContain('DE123')
    expect(captured.html).not.toContain('Muster Holding AG')
    expect(captured.html).not.toContain('DE999')
  })
})
