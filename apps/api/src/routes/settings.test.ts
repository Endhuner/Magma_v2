/**
 * `/api/v1/settings/company` — a cégadat (feladó) kulcs írási útja (10. terv
 * 7. feladat). A `templateRender.ts` eddigi kommentje pont ezt kérte: „ha lesz
 * írási út, OTT validáljon".
 *
 * A méréssel bizonyított lényeg a FAGYASZTÁS: a cégadat-módosítás CSAK a
 * jövőbeli pecsétekre hat — egy már kiállított (sorszámozott) jegy feladója a
 * kiállításkori igazságot mondja (0008 migráció, `sender_*` oszlopok).
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
// A `helpers.js` ELSŐ importja nem stílus: az mockolja a `config.js`-t, és a
// `systemActor` induláskor olvassa a configot (vitest alatt egyébként null).
import { buildTestApp, sessionCookies } from '../test/helpers.js'
import { getSqlite } from '../db/connection.js'
import { systemActor } from '../lib/auditService.js'
import { companyInfo, loadTemplateJob } from '../lib/templateRender.js'
import { ensureSequenceStamped } from '../lib/sequenceStamp.js'

let app: FastifyInstance
let admin: Record<string, string>
let operator: Record<string, string>

/** Vevő + rendelés + jegy + alap sablon-kötés — épp annyi, amennyiből papír lesz. */
function seedNote(): string {
  const s = getSqlite()
  const customerId = randomUUID()
  const productId = randomUUID()
  const orderId = randomUUID()
  const noteId = randomUUID()
  const templateId = randomUUID()
  s.prepare(`INSERT INTO customers (id, name) VALUES (?, 'Minta GmbH')`).run(customerId)
  s.prepare(
    `INSERT INTO products (id, customer_id, product_name, drawing_number) VALUES (?, ?, 'Fedél 42', '42-A')`,
  ).run(productId, customerId)
  s.prepare(
    `INSERT INTO orders (id, customer_id, product_id, product_name, order_number, amount_pc)
     VALUES (?, ?, ?, 'Fedél 42', 'M-14', 1500)`,
  ).run(orderId, customerId, productId)
  s.prepare(
    `INSERT INTO delivery_notes (id, type, order_ids, issue_date) VALUES (?, 'delivery', ?, '2026-09-03')`,
  ).run(noteId, JSON.stringify([orderId]))
  s.prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, 'delivery', 'Alap', '<p>{{senderName}}</p>')`)
    .run(templateId)
  s.prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'delivery', 'default', NULL, ?)`)
    .run(randomUUID(), templateId)
  return noteId
}

beforeEach(async () => {
  app = await buildTestApp({ auth: true })
  admin = sessionCookies(app, 'admin')
  operator = sessionCookies(app, 'operator')
})

describe('GET/PUT /api/v1/settings/company', () => {
  it('GET beállítatlan kulcsnál a beégetett alapértéket adja (Magma Kft, HU10368152-2-43)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/settings/company', cookies: admin })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ name: 'Magma Kft', taxNumber: 'HU10368152-2-43' })
  })

  it('PUT validál: ismeretlen mező → 400 (strict); üres name → 400 fields.name', async () => {
    const idegen = await app.inject({
      method: 'PUT',
      url: '/api/v1/settings/company',
      cookies: admin,
      payload: { name: 'A Kft', address: '', city: '', country: '', taxNumber: '', bank: 'OTP' },
    })
    expect(idegen.statusCode).toBe(400)

    const ures = await app.inject({
      method: 'PUT',
      url: '/api/v1/settings/company',
      cookies: admin,
      payload: { name: '', address: '', city: '', country: '', taxNumber: '' },
    })
    expect(ures.statusCode).toBe(400)
    const boritek = ures.json() as { error: { fields?: Record<string, string> } }
    expect(boritek.error.fields).toHaveProperty('name')
  })

  it('PUT után a companyInfo() az újat adja; egy KORÁBBAN pecsételt jegy feladója változatlan (fagyasztás)', async () => {
    const noteId = seedNote()
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true, null)

    const res = await app.inject({
      method: 'PUT',
      url: '/api/v1/settings/company',
      cookies: admin,
      payload: {
        name: 'Új Kft',
        address: 'H-1000 Budapest, Új utca 1.',
        city: 'Budapest',
        country: 'Magyarország',
        taxNumber: 'HU99999999-9-99',
      },
    })
    expect(res.statusCode).toBe(200)
    expect(companyInfo().name).toBe('Új Kft')

    const row = getSqlite()
      .prepare('SELECT sender_name AS n FROM delivery_notes WHERE id = ?')
      .get(noteId) as { n: string }
    expect(row.n).toBe('Magma Kft')
    expect(loadTemplateJob('delivery', noteId).data.fields.senderName).toBe('Magma Kft')
  })

  it('IDEGEN kulcsot tartalmazó tárolt blob: az ismeretlen mező kiesik, a mentett név MEGMARAD (nem esik teljes alapértékre)', () => {
    // Kézzel szerkesztett (vagy régebbi) beállítás-blob: a `.partial()` a
    // `.strict()`-et örökölné, és az `email` miatt az EGÉSZ olvasás elbukna —
    // a nyomtatott bizonylatra a beégetett 'Magma Kft' kerülne a mentett név
    // helyett. Élőben mérve a 7. feladat ellenőrzésén.
    getSqlite()
      .prepare(`INSERT INTO app_settings (key, value) VALUES ('company', ?)`)
      .run(JSON.stringify({ name: 'Kezi Kft', email: 'iroda@kezi.hu' }))
    expect(companyInfo().name).toBe('Kezi Kft')
    expect(companyInfo().taxNumber).toBe('HU10368152-2-43') // a hiányzót az alapérték tölti
  })

  it('PUT adminjog; a settings:read szerep GET-je 200 (a feladó a nyomtatott papíron úgyis publikus)', async () => {
    const get = await app.inject({ method: 'GET', url: '/api/v1/settings/company', cookies: operator })
    expect(get.statusCode).toBe(200)

    const put = await app.inject({
      method: 'PUT',
      url: '/api/v1/settings/company',
      cookies: operator,
      payload: { name: 'Tiltott Kft', address: '', city: '', country: '', taxNumber: '' },
    })
    expect(put.statusCode).toBe(403)
  })
})
