/**
 * /api/v1/quotes — ajánlati lap (fej + tételsorok) a CRUD-gyárral
 * (12. terv 1. feladat; 69–73. döntés).
 *
 * A seed a VALÓS „Csaba" munkalap két sora: ugyanaz a `700-00039 Rasterring
 * small`, két szerszám-változatban (4 g / 10,8 g), 355-ös árfolyammal és
 * 3,57 €/kg MPB-vel a fejen.
 *
 * A jogosultság a MEGLÉVŐ `price-lists` mátrix-sor (73. döntés): az URL-szegmens
 * `quotes`, az erőforrás `price-lists` — a `document-templates → templates` esete.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import {
  DEFAULT_QUOTE_CALC_SETTINGS,
  QUOTE_MAX_ROWS,
  DEFAULT_ROLE_PERMISSIONS,
} from '@produktivpro/contracts'
import { getSqlite } from '../db/connection.js'
import { buildTestApp, sessionCookies } from '../test/helpers.js'
import { canSeeSseType } from '../lib/permissions.js'

let app: FastifyInstance

/** Csaba 2. sor — 700-00039, 246x196, 4 g. */
const SOR2 = {
  id: 'r1',
  partNumber: '700-00039',
  name: 'Rasterring small',
  material: 'z-410',
  toolSizeNote: '246x196',
  note: '',
  cavityCount: 8,
  weightG: 4,
  cycleTimeS: 20,
  yearlyQty: 200000,
  machineName: 'Agrati',
  postProcessEur: 0,
  coatingEur: 0,
  toolBlockEur: 4000,
  toolMachiningEur: 4500,
  toolSlideEur: 0,
  toolHotRunnerEur: 0,
  toolTrialEur: 0,
}
/** Csaba 3. sor — UGYANAZ a rajzszám, 246x296, 10,8 g. */
const SOR3 = { ...SOR2, id: 'r2', toolSizeNote: '246x296', weightG: 10.8 }

/** A „Csaba" lap feje: AD1 = 355, AG1 = 3,57. */
const FEJ = { ...DEFAULT_QUOTE_CALC_SETTINGS, eurHuf: 355, mpbEurPerKg: 3.57 }

beforeEach(async () => {
  app = await buildTestApp()
})

/** Egy ajánlat a valós két sorral — a legtöbb teszt kiindulópontja. */
async function ujAjanlat(
  payload: Record<string, unknown> = {},
): Promise<{ id: string; updatedAt: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/quotes',
    payload: { customerName: 'Berliger Special', items: [SOR2, SOR3], calc: FEJ, ...payload },
  })
  expect(res.statusCode).toBe(201)
  return res.json() as { id: string; updatedAt: string }
}

describe('/api/v1/quotes (crudFactory)', () => {
  it('POST elmenti a fejet ÉS a sorokat, a calc blobbal együtt', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      payload: { customerName: 'Berliger Special', items: [SOR2, SOR3], calc: FEJ },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json() as { items: unknown[]; calc: { eurHuf: number; mpbEurPerKg: number } }
    // JSON-ként JÖN VISSZA, nem stringként (a gyár `jsonFields`-e).
    expect(body.items).toHaveLength(2)
    expect(body.calc.eurHuf).toBe(355)
    expect(body.calc.mpbEurPerKg).toBe(3.57)
  })

  /**
   * A FAGYASZTÁS HTTP-szintű bizonyítéka: a 355-ös árfolyam a mentett sorban
   * marad, akkor is, ha közben egy MÁSIK ajánlat 370-nel megy. A számolt
   * oszlopok nem tárolódnak — a fej dönt, ajánlatonként.
   */
  it('a 355-ös árfolyam A MENTETT SORBAN marad, ha közben más ajánlat 370-nel megy', async () => {
    const csaba = await ujAjanlat()
    await ujAjanlat({
      customerName: 'Másik vevő',
      calc: { ...DEFAULT_QUOTE_CALC_SETTINGS, eurHuf: 370, mpbEurPerKg: 3 },
    })

    const res = await app.inject({ method: 'GET', url: `/api/v1/quotes/${csaba.id}` })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { calc: { eurHuf: number; mpbEurPerKg: number } }
    expect(body.calc.eurHuf).toBe(355)
    expect(body.calc.mpbEurPerKg).toBe(3.57)
  })

  it('negatív súlyú tételsort ELUTASÍT (400) — a bizalmi határ a szerver', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      payload: { customerName: 'X', items: [{ ...SOR2, weightG: -1 }], calc: FEJ },
    })
    expect(res.statusCode).toBe(400)
    expect((res.json() as { error: { fields?: unknown } }).error.fields).toBeDefined()
  })

  it('negatív szerszám-tételt is elutasít (néma alulárazás)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      payload: { customerName: 'X', items: [{ ...SOR2, toolSlideEur: -5 }], calc: FEJ },
    })
    expect(res.statusCode).toBe(400)
  })

  it(`${QUOTE_MAX_ROWS + 1} sort elutasít (QUOTE_MAX_ROWS)`, async () => {
    const sok = Array.from({ length: QUOTE_MAX_ROWS + 1 }, (_, i) => ({ ...SOR2, id: `r${i}` }))
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      payload: { customerName: 'X', items: sok, calc: FEJ },
    })
    expect(res.statusCode).toBe(400)

    const eppen = Array.from({ length: QUOTE_MAX_ROWS }, (_, i) => ({ ...SOR2, id: `r${i}` }))
    const jo = await app.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      payload: { customerName: 'X', items: eppen, calc: FEJ },
    })
    expect(jo.statusCode).toBe(201)
  })

  it('szemét a calc blobban → 400, nem néma tárolás (`.strict()`)', async () => {
    for (const rossz of [
      { ...FEJ, xyz: 1 },
      { ...FEJ, eurHuf: -1 },
      { ...FEJ, eurHuf: 'sok' },
      { ...FEJ, machines: 'nem tömb' },
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/quotes',
        payload: { customerName: 'X', items: [], calc: rossz },
      })
      expect(res.statusCode, JSON.stringify(rossz).slice(0, 60)).toBe(400)
    }
  })

  it('PATCH verzió-fejléc NÉLKÜL → 428, elavult fejléccel → 409 + current', async () => {
    const a = await ujAjanlat()

    const nelkul = await app.inject({
      method: 'PATCH',
      url: `/api/v1/quotes/${a.id}`,
      payload: { number: 'AJ-2026-001' },
    })
    expect(nelkul.statusCode).toBe(428)

    const elavult = await app.inject({
      method: 'PATCH',
      url: `/api/v1/quotes/${a.id}`,
      headers: { 'x-if-unmodified-since': '2000-01-01T00:00:00.000Z' },
      payload: { number: 'AJ-2026-001' },
    })
    expect(elavult.statusCode).toBe(409)
    expect((elavult.json() as { error: { current?: unknown } }).error.current).toBeDefined()

    const jo = await app.inject({
      method: 'PATCH',
      url: `/api/v1/quotes/${a.id}`,
      headers: { 'x-if-unmodified-since': a.updatedAt },
      payload: { number: 'AJ-2026-001' },
    })
    expect(jo.statusCode).toBe(200)
    expect((jo.json() as { number: string }).number).toBe('AJ-2026-001')

    const audit = getSqlite()
      .prepare(`select count(*) as n from audit_log where entity_type = 'quote' and entity_id = ?`)
      .get(a.id) as { n: number }
    // Létrehozás + módosítás.
    expect(audit.n).toBe(2)
  })

  it('DELETE lomtárba tesz, és visszaállítható', async () => {
    const a = await ujAjanlat()
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/quotes/${a.id}` })
    expect(res.statusCode).toBe(204)

    const trash = getSqlite()
      .prepare(`select id from trash where entity_type = 'quote' and entity_id = ?`)
      .get(a.id) as { id: string } | undefined
    expect(trash).toBeDefined()

    const vissza = await app.inject({
      method: 'POST',
      url: `/api/v1/trash/${trash?.id}/restore`,
    })
    expect(vissza.statusCode).toBe(200)

    const lista = await app.inject({ method: 'GET', url: '/api/v1/quotes' })
    expect((lista.json() as { total: number }).total).toBe(1)
  })

  it('a `?q=` a vevőben, a hivatkozásban és a megjegyzésben keres', async () => {
    await ujAjanlat()
    await ujAjanlat({ customerName: 'Systec', number: 'RFQ-77' })

    const vevo = await app.inject({ method: 'GET', url: '/api/v1/quotes?q=berliger' })
    expect((vevo.json() as { total: number }).total).toBe(1)
    const hivatkozas = await app.inject({ method: 'GET', url: '/api/v1/quotes?q=RFQ-77' })
    expect((hivatkozas.json() as { total: number }).total).toBe(1)
  })
})

describe('jogosultság — a MEGLÉVŐ `price-lists` sor védi az ajánlatot (73. döntés)', () => {
  let jog: FastifyInstance
  let admin: Record<string, string>
  let viewer: Record<string, string>

  /** Megtekintő szintje egy erőforrásra; a többi marad az alapértelmezés. */
  async function megtekintoSzint(resource: string, level: string): Promise<void> {
    const res = await jog.inject({
      method: 'PUT',
      url: '/api/v1/settings/role-permissions',
      cookies: admin,
      payload: {
        operator: DEFAULT_ROLE_PERMISSIONS.operator,
        viewer: { ...DEFAULT_ROLE_PERMISSIONS.viewer, [resource]: level },
      },
    })
    expect(res.statusCode).toBe(200)
  }

  beforeEach(async () => {
    jog = await buildTestApp({ auth: true })
    admin = sessionCookies(jog, 'admin')
    viewer = sessionCookies(jog, 'viewer')
  })

  it('GET /quotes megtekintőnek `price-lists: none` mellett 403 (alapérték)', async () => {
    expect(DEFAULT_ROLE_PERMISSIONS.viewer['price-lists']).toBe('none')
    const res = await jog.inject({ method: 'GET', url: '/api/v1/quotes', cookies: viewer })
    expect(res.statusCode).toBe(403)
  })

  it('operátornak is 403 az alapértékkel', async () => {
    const operator = sessionCookies(jog, 'operator')
    expect(DEFAULT_ROLE_PERMISSIONS.operator['price-lists']).toBe('none')
    const res = await jog.inject({ method: 'GET', url: '/api/v1/quotes', cookies: operator })
    expect(res.statusCode).toBe(403)
  })

  it('`price-lists: read` mellett a GET 200, de a POST 403', async () => {
    await megtekintoSzint('price-lists', 'read')

    const lista = await jog.inject({ method: 'GET', url: '/api/v1/quotes', cookies: viewer })
    expect(lista.statusCode).toBe(200)

    const post = await jog.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      cookies: viewer,
      payload: { customerName: 'X', items: [], calc: FEJ },
    })
    expect(post.statusCode).toBe(403)
  })

  it('`price-lists: write` mellett a POST 201 — egy sor véd mindkét képernyőt', async () => {
    await megtekintoSzint('price-lists', 'write')
    const post = await jog.inject({
      method: 'POST',
      url: '/api/v1/quotes',
      cookies: viewer,
      payload: { customerName: 'X', items: [], calc: FEJ },
    })
    expect(post.statusCode).toBe(201)
  })

  /**
   * A `SSE_TYPE_RESOURCE` bejegyzés bizonyítéka. Enélkül a `broadcast('quotes')`
   * az ISMERETLEN ágra esne, és CSAK az admin kapná meg — egy `price-lists: read`
   * megtekintő némán nem frissülne. Az admin-ág ezért nem elég bizonyíték: a
   * mérés a `read` szintű megtekintőn megy.
   */
  it('SSE: `price-lists: read` megtekintő MEGKAPJA a `quotes` típust', async () => {
    expect(canSeeSseType('admin', 'quotes')).toBe(true)
    expect(canSeeSseType('viewer', 'quotes')).toBe(false)

    await megtekintoSzint('price-lists', 'read')
    expect(canSeeSseType('viewer', 'quotes')).toBe(true)
    expect(canSeeSseType('operator', 'quotes')).toBe(false)
  })
})
