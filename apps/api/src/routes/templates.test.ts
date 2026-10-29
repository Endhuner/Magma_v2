import { describe, expect, it, beforeEach } from 'vitest'
import { buildTestApp } from '../test/helpers.js'
import { getSqlite } from '../db/connection.js'

type App = Awaited<ReturnType<typeof buildTestApp>>

async function createTemplate(app: App, overrides: Record<string, unknown> = {}) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/document-templates',
    payload: {
      kind: 'delivery',
      name: 'Teszt sablon',
      body: '<h1>{{sequenceNumber}}</h1>{{#items}}<p>{{productName}}</p>{{/items}}',
      styles: 'h1 { margin: 0; }',
      layout: { page: 'A4' },
      translations: {},
      ...overrides,
    },
  })
  return res
}

describe('document-templates — mentéskori validálás (47. döntés)', () => {
  let app: App
  beforeEach(async () => { app = await buildTestApp() })

  it('érvényes sablon 201, a supportsItems SZÁMOLT érték', async () => {
    const res = await createTemplate(app)
    expect(res.statusCode).toBe(201)
    const row = res.json() as { id: string; supportsItems: boolean; translations: unknown }
    expect(row.supportsItems).toBe(true) // a body-ból, nem a kérésből
    expect(row.translations).toEqual({})
  })

  it('ismeretlen helyőrző → 400, a hibaüzenet megnevezi', async () => {
    const res = await createTemplate(app, { body: '<p>{{customerNev}}</p>' })
    expect(res.statusCode).toBe(400)
    expect(res.body).toContain('customerNev')
  })

  it('lezáratlan ciklus → 400', async () => {
    const res = await createTemplate(app, { body: '{{#items}}{{productName}}' })
    expect(res.statusCode).toBe(400)
  })

  it('a PATCH is validál — a sor kind-ja szerint', async () => {
    const created = (await createTemplate(app)).json() as { id: string; updatedAt: string }
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/document-templates/${created.id}`,
      headers: { 'x-if-unmodified-since': created.updatedAt },
      payload: { body: '<p>{{palletIndex}}</p>' }, // pallet-mező delivery-sablonban
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('document-templates — verziótörténet (45. döntés)', () => {
  let app: App
  beforeEach(async () => { app = await buildTestApp() })

  it('tartalmi PATCH elteszi a RÉGI állapotot; a nem-tartalmi nem', async () => {
    const created = (await createTemplate(app)).json() as { id: string; updatedAt: string }

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/v1/document-templates/${created.id}`,
      headers: { 'x-if-unmodified-since': created.updatedAt },
      payload: { body: '<h1>{{sequenceNumber}}</h1>' },
    })
    expect(patched.statusCode).toBe(200)

    const versions = getSqlite()
      .prepare('SELECT version, body FROM document_template_versions WHERE template_id = ? ORDER BY version')
      .all(created.id) as Array<{ version: number; body: string }>
    expect(versions).toHaveLength(1)
    expect(versions[0].version).toBe(1)
    expect(versions[0].body).toContain('{{#items}}') // a RÉGI body került el

    // Ugyanazzal a tartalommal küldött PATCH nem képez új verziót.
    const row = patched.json() as { updatedAt: string }
    const noop = await app.inject({
      method: 'PATCH',
      url: `/api/v1/document-templates/${created.id}`,
      headers: { 'x-if-unmodified-since': row.updatedAt },
      payload: { body: '<h1>{{sequenceNumber}}</h1>' },
    })
    expect(noop.statusCode).toBe(200)
    const after = getSqlite()
      .prepare('SELECT COUNT(*) AS n FROM document_template_versions WHERE template_id = ?')
      .get(created.id) as { n: number }
    expect(after.n).toBe(1)
  })

  it('a verziólista és egy verzió tartalma lekérdezhető', async () => {
    // Nem-üres szótárral seedelünk, hogy a roundtrip (objektum → DB-string →
    // objektum) tényleges tartalmon mérődjön.
    const seededTranslations = { cim: { hu: 'Cím', en: 'Title', de: 'Titel' } }
    const created = (await createTemplate(app, { translations: seededTranslations }))
      .json() as { id: string; updatedAt: string }
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/document-templates/${created.id}`,
      headers: { 'x-if-unmodified-since': created.updatedAt },
      payload: { body: '<h1>{{sequenceNumber}}</h1>' },
    })
    const list = await app.inject({ method: 'GET', url: `/api/v1/document-templates/${created.id}/versions` })
    expect(list.statusCode).toBe(200)
    const items = (list.json() as { items: Array<{ version: number }> }).items
    expect(items).toHaveLength(1)

    const one = await app.inject({ method: 'GET', url: `/api/v1/document-templates/${created.id}/versions/1` })
    expect(one.statusCode).toBe(200)
    const content = one.json() as { body: string; layout: unknown; translations: unknown }
    expect(content.body).toContain('{{#items}}')
    // A JSON-mezők OBJEKTUMKÉNT jönnek vissza, nem DB-beli stringként.
    expect(content.layout).toEqual({ page: 'A4' })
    expect(content.translations).toEqual(seededTranslations)

    const missing = await app.inject({ method: 'GET', url: `/api/v1/document-templates/${created.id}/versions/9` })
    expect(missing.statusCode).toBe(404)
  })

  it('a visszaállítás-folyam: verzió-tartalom → PATCH → új verzió is születik', async () => {
    const created = (await createTemplate(app)).json() as { id: string; updatedAt: string }
    const p1 = await app.inject({
      method: 'PATCH', url: `/api/v1/document-templates/${created.id}`,
      headers: { 'x-if-unmodified-since': created.updatedAt },
      payload: { body: '<h1>köztes</h1>' },
    })
    const v1 = (await app.inject({ method: 'GET', url: `/api/v1/document-templates/${created.id}/versions/1` }))
      .json() as { body: string }
    const restored = await app.inject({
      method: 'PATCH', url: `/api/v1/document-templates/${created.id}`,
      headers: { 'x-if-unmodified-since': (p1.json() as { updatedAt: string }).updatedAt },
      payload: { body: v1.body },
    })
    expect(restored.statusCode).toBe(200)
    expect((restored.json() as { body: string }).body).toContain('{{#items}}')
    const n = getSqlite()
      .prepare('SELECT COUNT(*) AS n FROM document_template_versions WHERE template_id = ?')
      .get(created.id) as { n: number }
    expect(n.n).toBe(2) // az eredeti eltevése + a "köztes" eltevése
  })
})

describe('template-bindings — a kötés és a sablon fajtája egyezik', () => {
  let app: App
  beforeEach(async () => { app = await buildTestApp() })

  it('egyező fajta → 201; eltérő → 400; nem létező sablon → 400', async () => {
    const t = (await createTemplate(app)).json() as { id: string }
    const ok = await app.inject({
      method: 'POST', url: '/api/v1/template-bindings',
      payload: { kind: 'delivery', scope: 'default', scopeId: null, templateId: t.id },
    })
    expect(ok.statusCode).toBe(201)

    const rossz = await app.inject({
      method: 'POST', url: '/api/v1/template-bindings',
      payload: { kind: 'cmr', scope: 'default', scopeId: null, templateId: t.id },
    })
    expect(rossz.statusCode).toBe(400)

    const nincs = await app.inject({
      method: 'POST', url: '/api/v1/template-bindings',
      payload: { kind: 'delivery', scope: 'customer', scopeId: 'c1', templateId: 'nem-letezo' },
    })
    expect(nincs.statusCode).toBe(400)
  })

  it("üres scopeId-jú customer-kötés → 400 (scope_id-eltérítés a határon lezárva)", async () => {
    const t = (await createTemplate(app)).json() as { id: string }
    const res = await app.inject({
      method: 'POST', url: '/api/v1/template-bindings',
      payload: { kind: 'delivery', scope: 'customer', scopeId: '', templateId: t.id },
    })
    expect(res.statusCode).toBe(400)
    expect(res.body).toContain('scopeId')
  })
})

/**
 * TÖRLÉS-ŐR (a `beforeDelete` horog a crudFactory-ban).
 *
 * MIÉRT KELL: a `template_bindings.template_id` idegen kulcs a sablonra, és
 * NINCS rajta `onDelete`. Őr nélkül egy használatban lévő sablon törlése nyers
 * SQLite idegenkulcs-hibát adott volna — a tulajdonos pedig pont azt kérdezte,
 * hol tudja törölni a sablonokat, tehát ez az út most élesben jár.
 *
 * A gomb letiltása a felületen csak KÉNYELEM; a védelem a szerveré.
 */
describe('document-templates — törlés csak hozzárendelés nélkül', () => {
  let app: App
  beforeEach(async () => {
    app = await buildTestApp()
  })

  it('kötés NÉLKÜL törölhető, és a LOMTÁRBA kerül (visszaállítható)', async () => {
    const t = (await createTemplate(app)).json() as { id: string }
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/document-templates/${t.id}` })
    expect(res.statusCode).toBe(204)

    // Puha törlés: az eredeti sor eltűnt, de a lomtárban ott van.
    const maradt = getSqlite()
      .prepare('select count(*) as db from document_templates where id = ?')
      .get(t.id) as { db: number }
    expect(maradt.db).toBe(0)
    const lomtar = getSqlite()
      .prepare("select count(*) as db from trash where entity_id = ?")
      .get(t.id) as { db: number }
    expect(lomtar.db).toBe(1)
  })

  it('KÖTÉSBEN lévő sablon NEM törölhető — emberi mondat, és a sablon megmarad', async () => {
    const t = (await createTemplate(app)).json() as { id: string }
    const kotes = await app.inject({
      method: 'POST',
      url: '/api/v1/template-bindings',
      payload: { kind: 'delivery', scope: 'default', scopeId: null, templateId: t.id },
    })
    expect(kotes.statusCode).toBe(201)

    const res = await app.inject({ method: 'DELETE', url: `/api/v1/document-templates/${t.id}` })
    expect(res.statusCode).toBe(400)
    const uzenet = String(res.json().error.message)
    // A mondat MEGMONDJA, mennyi és milyen hozzárendelés tartja, és mit kell tenni.
    expect(uzenet).toContain('HASZNÁLATBAN')
    expect(uzenet).toContain('alapértelmezett: 1')
    expect(uzenet).toContain('Sablonok képernyőn')

    // És tényleg nem történt semmi — se a sablonnal, se a lomtárral.
    const maradt = getSqlite()
      .prepare('select count(*) as db from document_templates where id = ?')
      .get(t.id) as { db: number }
    expect(maradt.db).toBe(1)
    const lomtar = getSqlite()
      .prepare("select count(*) as db from trash where entity_id = ?")
      .get(t.id) as { db: number }
    expect(lomtar.db).toBe(0)
  })

  it('a kötés bontása UTÁN törölhető', async () => {
    const t = (await createTemplate(app)).json() as { id: string }
    const k = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/template-bindings',
        payload: { kind: 'delivery', scope: 'default', scopeId: null, templateId: t.id },
      })
    ).json() as { id: string }

    expect(
      (await app.inject({ method: 'DELETE', url: `/api/v1/document-templates/${t.id}` })).statusCode,
    ).toBe(400)

    await app.inject({ method: 'DELETE', url: `/api/v1/template-bindings/${k.id}` })
    expect(
      (await app.inject({ method: 'DELETE', url: `/api/v1/document-templates/${t.id}` })).statusCode,
    ).toBe(204)
  })
})
