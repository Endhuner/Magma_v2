/**
 * A jogosultság-mátrix HTTP-szintű tesztjei (8. terv 3. feladata).
 *
 * Ez BIZTONSÁGI kód: a mérés nem a segédfüggvényen, hanem a VALÓDI
 * végpontokon megy, valódi munkamenet-sütivel — mert a hiba nem abban szokott
 * lenni, hogy a `levelFor` rosszul számol, hanem hogy egy route-ról lemaradt
 * az őr.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  CODED_CAPS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_LEVELS,
  PERMISSION_RESOURCES,
  capAllows,
  type PermissionLevel,
  type PermissionResource,
} from '@produktivpro/contracts'
import type { FastifyInstance } from 'fastify'
import { buildTestApp, seedCustomer, sessionCookies } from '../test/helpers.js'
import { getSqlite } from '../db/connection.js'
import { canSeeSseType } from './permissions.js'

let app: FastifyInstance
let admin: Record<string, string>
let operator: Record<string, string>

beforeEach(async () => {
  app = await buildTestApp({ auth: true })
  admin = sessionCookies(app, 'admin')
  operator = sessionCookies(app, 'operator')
})

/** A mátrix mentése a VALÓDI végponton — ahogy a beállító képernyő is teszi. */
async function mentesMatrix(value: Record<string, unknown>, cookies = admin) {
  return await app.inject({
    method: 'PUT',
    url: '/api/v1/settings/role-permissions',
    cookies,
    payload: value,
  })
}

/** Operátor szintje egy erőforrásra; a többi marad az alapértelmezés. */
async function operatorSzint(resource: string, level: string): Promise<void> {
  const res = await mentesMatrix({
    operator: { ...DEFAULT_ROLE_PERMISSIONS.operator, [resource]: level },
    viewer: DEFAULT_ROLE_PERMISSIONS.viewer,
  })
  expect(res.statusCode).toBe(200)
}

describe('gyártás-erőforrások (58. döntés)', () => {
  it('operátor: production write, tervezés/gépek read; megtekintő: gépek none', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.operator.production).toBe('write')
    expect(DEFAULT_ROLE_PERMISSIONS.operator['production-planning']).toBe('read')
    expect(DEFAULT_ROLE_PERMISSIONS.operator.machines).toBe('read')
    expect(DEFAULT_ROLE_PERMISSIONS.viewer.production).toBe('read')
    expect(DEFAULT_ROLE_PERMISSIONS.viewer['production-planning']).toBe('read')
    expect(DEFAULT_ROLE_PERMISSIONS.viewer.machines).toBe('none')
  })

  it('operátor alapból: műszaklista 200, gép-írás 403 (machines: read), tervezés-olvasás 200', async () => {
    const shifts = await app.inject({ method: 'GET', url: '/api/v1/shifts', cookies: operator })
    expect(shifts.statusCode).toBe(200)

    const gep = await app.inject({
      method: 'POST', url: '/api/v1/machines', cookies: operator, payload: { name: 'Új gép' },
    })
    expect(gep.statusCode).toBe(403)

    const tervezes = await app.inject({
      method: 'GET', url: '/api/v1/machine-planning', cookies: operator,
    })
    expect(tervezes.statusCode).toBe(200)
  })

  it('megtekintő alapból: gépek 403 (none), műszaklista 200', async () => {
    const viewer = sessionCookies(app, 'viewer')
    const gepek = await app.inject({ method: 'GET', url: '/api/v1/machines', cookies: viewer })
    expect(gepek.statusCode).toBe(403)

    const shifts = await app.inject({ method: 'GET', url: '/api/v1/shifts', cookies: viewer })
    expect(shifts.statusCode).toBe(200)
  })

  it('SSE: a megtekintő nem kapja a machines típust, az operátor kapja a shifts-et', () => {
    expect(canSeeSseType('viewer', 'machines')).toBe(false)
    expect(canSeeSseType('operator', 'shifts')).toBe(true)
    // Az élő gyártás áttekintő-jelzése: az operátor megkapja (production:
    // read), pedig az 'orders' típust nem — ez a képesség-jog SSE-oldala.
    expect(canSeeSseType('operator', 'production-overview')).toBe(true)
  })
})

describe('készlet-erőforrások (60+63. döntés)', () => {
  it('operátor: inventory read, materials read; megtekintő: inventory read, materials none', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.operator.inventory).toBe('read')
    expect(DEFAULT_ROLE_PERMISSIONS.operator.materials).toBe('read')
    expect(DEFAULT_ROLE_PERMISSIONS.viewer.inventory).toBe('read')
    expect(DEFAULT_ROLE_PERMISSIONS.viewer.materials).toBe('none')
  })

  it('operátor alapból: készlet-lista 200, raktári bevét 403 (read), anyaglista 200', async () => {
    const lista = await app.inject({ method: 'GET', url: '/api/v1/inventory', cookies: operator })
    expect(lista.statusCode).toBe(200)

    const bevet = await app.inject({
      method: 'POST', url: '/api/v1/inventory/receive', cookies: operator,
      payload: { productId: 'nincs-ilyen', quantity: 1 },
    })
    expect(bevet.statusCode).toBe(403)

    const anyagok = await app.inject({ method: 'GET', url: '/api/v1/materials', cookies: operator })
    expect(anyagok.statusCode).toBe(200)
  })

  it('megtekintő alapból: készlet-lista 200, anyaglista 403 (none)', async () => {
    const viewer = sessionCookies(app, 'viewer')
    const lista = await app.inject({ method: 'GET', url: '/api/v1/inventory', cookies: viewer })
    expect(lista.statusCode).toBe(200)

    const anyagok = await app.inject({ method: 'GET', url: '/api/v1/materials', cookies: viewer })
    expect(anyagok.statusCode).toBe(403)
  })

  it('SSE: a megtekintő nem kapja a materials típust, az operátor kapja az inventory-t', () => {
    expect(canSeeSseType('viewer', 'materials')).toBe(false)
    expect(canSeeSseType('operator', 'inventory')).toBe(true)
  })
})

describe('szállítás-erőforrás (10. terv 3. feladat)', () => {
  it('alapértékek: operátor delivery-notes none (kereskedelmi papír), megtekintő read', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.operator['delivery-notes']).toBe('none')
    expect(DEFAULT_ROLE_PERMISSIONS.viewer['delivery-notes']).toBe('read')
  })

  it('megtekintő: jegy-lista 200; operátor: 403 (none)', async () => {
    const viewer = sessionCookies(app, 'viewer')
    const lista = await app.inject({ method: 'GET', url: '/api/v1/delivery-notes', cookies: viewer })
    expect(lista.statusCode).toBe(200)

    const operatorLista = await app.inject({
      method: 'GET', url: '/api/v1/delivery-notes', cookies: operator,
    })
    expect(operatorLista.statusCode).toBe(403)
  })

  it('kiállítás = delivery-notes:write — az operátor alapból 403-at kap', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/v1/delivery-notes/issue', cookies: operator,
      payload: { type: 'delivery', orderIds: ['x'], issueDate: '2026-09-03', shipped: {} },
    })
    expect(res.statusCode).toBe(403)
  })

  it('SSE-átírás: a delivery-notes típus már NEM az orders jogot követi', () => {
    // A megtekintő a saját read alapértékével kapja; az operátor nem — akkor
    // sem, ha az orders-t megnyitnák neki (a jegy saját erőforrás lett).
    expect(canSeeSseType('viewer', 'delivery-notes')).toBe(true)
    expect(canSeeSseType('operator', 'delivery-notes')).toBe(false)
  })
})

describe('árazás-erőforrás (68. döntés — pénzügyi adat, zárva indul)', () => {
  /** Megtekintő szintje egy erőforrásra; a többi marad az alapértelmezés. */
  async function megtekintoSzint(resource: string, level: string): Promise<void> {
    const res = await mentesMatrix({
      operator: DEFAULT_ROLE_PERMISSIONS.operator,
      viewer: { ...DEFAULT_ROLE_PERMISSIONS.viewer, [resource]: level },
    })
    expect(res.statusCode).toBe(200)
  }

  it('operátor ÉS megtekintő alapból none', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.operator['price-lists']).toBe('none')
    expect(DEFAULT_ROLE_PERMISSIONS.viewer['price-lists']).toBe('none')
  })

  it('operátor alapból: árlista-lista 403, számított ár-végpontok 403, AJÁNLATOK 403', async () => {
    for (const url of [
      '/api/v1/price-lists',
      '/api/v1/price-lists/rows',
      '/api/v1/price-lists/order-prices',
      // 12. terv 1. feladata: az ajánlati lap ÚJRAHASZNÁLJA ezt a sort — nem
      // született `quotes` mátrix-sor (73. döntés), tehát a mérés is itt van.
      '/api/v1/quotes',
    ]) {
      const res = await app.inject({ method: 'GET', url, cookies: operator })
      expect(res.statusCode, url).toBe(403)
    }
  })

  it('megtekintő alapból: árlista-lista 403', async () => {
    const viewer = sessionCookies(app, 'viewer')
    const res = await app.inject({ method: 'GET', url: '/api/v1/price-lists', cookies: viewer })
    expect(res.statusCode).toBe(403)
  })

  it('megtekintő `price-lists: read`-en: GET 200, de a PATCH 403 (read szint)', async () => {
    const viewer = sessionCookies(app, 'viewer')
    const arlista = await ujArlista()
    await megtekintoSzint('price-lists', 'read')

    const lista = await app.inject({ method: 'GET', url: '/api/v1/price-lists', cookies: viewer })
    expect(lista.statusCode).toBe(200)

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/price-lists/${arlista.id}`,
      cookies: viewer,
      headers: { 'x-if-unmodified-since': arlista.updatedAt },
      payload: { currentMpEurPerKg: 4 },
    })
    expect(patch.statusCode).toBe(403)
  })

  it('megtekintő `price-lists: write`-on: a PATCH 200', async () => {
    const viewer = sessionCookies(app, 'viewer')
    const arlista = await ujArlista()
    await megtekintoSzint('price-lists', 'write')

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/price-lists/${arlista.id}`,
      cookies: viewer,
      headers: { 'x-if-unmodified-since': arlista.updatedAt },
      payload: { currentMpEurPerKg: 4 },
    })
    expect(patch.statusCode).toBe(200)
  })

  it('SSE: az operátor nem kapja a price-lists típust, az admin igen', () => {
    expect(canSeeSseType('operator', 'price-lists')).toBe(false)
    expect(canSeeSseType('viewer', 'price-lists')).toBe(false)
    expect(canSeeSseType('admin', 'price-lists')).toBe(true)
  })

  /**
   * A `SSE_TYPE_RESOURCE` `quotes: 'price-lists'` bejegyzésének bizonyítéka.
   * Enélkül a `broadcast('quotes')` az ISMERETLEN ágra esne (csak az admin
   * kapná meg), és egy `price-lists: read` megtekintő némán nem frissülne —
   * az admin-ág ezért nem elég bizonyíték.
   */
  it('SSE: a `quotes` típus a `price-lists` sor alatt van — read szinten a megtekintő is kapja', async () => {
    expect(canSeeSseType('admin', 'quotes')).toBe(true)
    expect(canSeeSseType('viewer', 'quotes')).toBe(false)

    await megtekintoSzint('price-lists', 'read')
    expect(canSeeSseType('viewer', 'quotes')).toBe(true)
    expect(canSeeSseType('operator', 'quotes')).toBe(false)
  })

  /** Egy árlista adminként — a szint-váltó tesztek célpontja. */
  async function ujArlista(): Promise<{ id: string; updatedAt: string }> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/price-lists',
      cookies: admin,
      payload: { customerName: 'Teszt', burnRate: 0.06, mpbEurPerKg: 2.33, currentMpEurPerKg: 3.35 },
    })
    expect(res.statusCode).toBe(201)
    return res.json() as { id: string; updatedAt: string }
  }
})

describe('a szerver kikényszeríti a mátrixot — vevők (nincs kódolt szerep-korlát)', () => {
  it("'none': már az OLVASÁS is 403 — a lista és az egy rekord is", async () => {
    const { id } = await seedCustomer(app, {}, admin)
    await operatorSzint('customers', 'none')

    const lista = await app.inject({ method: 'GET', url: '/api/v1/customers', cookies: operator })
    expect(lista.statusCode).toBe(403)
    expect(lista.json().error.code).toBe('FORBIDDEN')

    const egy = await app.inject({ method: 'GET', url: `/api/v1/customers/${id}`, cookies: operator })
    expect(egy.statusCode).toBe(403)

    const uj = await app.inject({
      method: 'POST', url: '/api/v1/customers', cookies: operator, payload: { name: 'X Kft.' },
    })
    expect(uj.statusCode).toBe(403)
  })

  it("'read': a GET 200, de minden mutáció 403", async () => {
    const { id, updatedAt } = await seedCustomer(app, {}, admin)
    await operatorSzint('customers', 'read')

    const lista = await app.inject({ method: 'GET', url: '/api/v1/customers', cookies: operator })
    expect(lista.statusCode).toBe(200)
    expect(lista.json().total).toBe(1)

    const uj = await app.inject({
      method: 'POST', url: '/api/v1/customers', cookies: operator, payload: { name: 'X Kft.' },
    })
    expect(uj.statusCode).toBe(403)

    const modositas = await app.inject({
      method: 'PATCH', url: `/api/v1/customers/${id}`, cookies: operator,
      headers: { 'x-if-unmodified-since': updatedAt }, payload: { name: 'Átírva' },
    })
    expect(modositas.statusCode).toBe(403)

    const torles = await app.inject({
      method: 'DELETE', url: `/api/v1/customers/${id}`, cookies: operator,
    })
    expect(torles.statusCode).toBe(403)

    // A rekord ÉRINTETLEN — a 403 nem „majdnem sikerült".
    const utana = await app.inject({ method: 'GET', url: `/api/v1/customers/${id}`, cookies: admin })
    expect(utana.json().name).toBe('Teszt Kft.')
  })

  it("'write': olvasás, létrehozás, módosítás és törlés is engedett", async () => {
    await operatorSzint('customers', 'write')

    const uj = await app.inject({
      method: 'POST', url: '/api/v1/customers', cookies: operator, payload: { name: 'Operátor Kft.' },
    })
    expect(uj.statusCode).toBe(201)
    const { id, updatedAt } = uj.json() as { id: string; updatedAt: string }

    const lista = await app.inject({ method: 'GET', url: '/api/v1/customers', cookies: operator })
    expect(lista.statusCode).toBe(200)

    const modositas = await app.inject({
      method: 'PATCH', url: `/api/v1/customers/${id}`, cookies: operator,
      headers: { 'x-if-unmodified-since': updatedAt }, payload: { name: 'Átírva' },
    })
    expect(modositas.statusCode).toBe(200)

    const torles = await app.inject({
      method: 'DELETE', url: `/api/v1/customers/${id}`, cookies: operator,
    })
    expect(torles.statusCode).toBe(204)
  })
})

describe('a mátrix csak SZŰKÍT — kódolt szabályt nem old fel', () => {
  it('a `users` adminjogát az operátor `write` szintje sem nyitja meg', async () => {
    await operatorSzint('users', 'write')
    const res = await app.inject({ method: 'GET', url: '/api/v1/users', cookies: operator })
    expect(res.statusCode).toBe(403)
  })

  it('munkamenet nélkül 401 jön (és nem 403) — az auth-őr fut előbb', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/customers' })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe('AUTH')
  })
})

describe('kézzel írt route-ok ugyanazt a segédfüggvényt hívják', () => {
  it("a szabadság-lista 403, ha az operátor `leave` szintje 'none'", async () => {
    const elotte = await app.inject({ method: 'GET', url: '/api/v1/leave', cookies: operator })
    expect(elotte.statusCode).toBe(200) // alapértelmezés: 'write'

    await operatorSzint('leave', 'none')
    const utana = await app.inject({ method: 'GET', url: '/api/v1/leave', cookies: operator })
    expect(utana.statusCode).toBe(403)
  })

  it("a beállítás-olvasás 403, ha az operátor `settings` szintje 'none'", async () => {
    const elotte = await app.inject({
      method: 'GET', url: '/api/v1/settings/work-calendar', cookies: operator,
    })
    expect(elotte.statusCode).toBe(200) // alapértelmezés: 'read'

    await operatorSzint('settings', 'none')
    const utana = await app.inject({
      method: 'GET', url: '/api/v1/settings/work-calendar', cookies: operator,
    })
    expect(utana.statusCode).toBe(403)
  })

  it("a havi ív 403, ha az operátor `attendance` szintje 'none'", async () => {
    await operatorSzint('attendance', 'none')
    const res = await app.inject({
      method: 'GET', url: '/api/v1/attendance/month?month=2026-08', cookies: operator,
    })
    expect(res.statusCode).toBe(403)
  })

  it("a címke-nyomtatás 403, ha az operátor `pdf-label` szintje 'none'", async () => {
    await operatorSzint('pdf-label', 'none')
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'box-label', entityId: 'nincs-ilyen' },
    })
    expect(res.statusCode).toBe(403)
  })

  it("a szállítólevél 403 az alapértelmezett operátornak (`pdf-document: none`)", async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/v1/generate-pdf', cookies: operator,
      payload: { kind: 'delivery', entityId: 'nincs-ilyen' },
    })
    expect(res.statusCode).toBe(403)
  })

  it('a sablon-verziók listája 403, ha az operátor `templates` szintje none (alapértelmezés)', async () => {
    const res = await app.inject({
      method: 'GET', url: '/api/v1/document-templates/akarmi/versions', cookies: operator,
    })
    expect(res.statusCode).toBe(403)
  })
})

describe('az admin nem korlátozható', () => {
  it('a mindenre `none` mátrix mellett is teljes jogú marad', async () => {
    const semmi = Object.fromEntries(PERMISSION_RESOURCES.map((r) => [r, 'none']))
    expect((await mentesMatrix({ operator: semmi, viewer: semmi })).statusCode).toBe(200)

    const lista = await app.inject({ method: 'GET', url: '/api/v1/customers', cookies: admin })
    expect(lista.statusCode).toBe(200)

    const uj = await app.inject({
      method: 'POST', url: '/api/v1/customers', cookies: admin, payload: { name: 'Admin Kft.' },
    })
    expect(uj.statusCode).toBe(201)

    const sajat = await app.inject({ method: 'GET', url: '/api/v1/permissions/me', cookies: admin })
    expect(sajat.json().levels.customers).toBe('write')
  })

  it('az `admin` kulcsot tartalmazó mentést a végpont 400-zal utasítja el', async () => {
    const res = await mentesMatrix({
      operator: DEFAULT_ROLE_PERMISSIONS.operator,
      viewer: DEFAULT_ROLE_PERMISSIONS.viewer,
      admin: { customers: 'none' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('VALIDATION')

    // …és tényleg nem mentődött el: az admin továbbra is olvas.
    const lista = await app.inject({ method: 'GET', url: '/api/v1/customers', cookies: admin })
    expect(lista.statusCode).toBe(200)
  })

  it('a mátrix mentése maga is adminjog — az operátor 403-at kap', async () => {
    const res = await mentesMatrix(
      { operator: DEFAULT_ROLE_PERMISSIONS.operator, viewer: DEFAULT_ROLE_PERMISSIONS.viewer },
      operator,
    )
    expect(res.statusCode).toBe(403)
  })
})

describe('a mentés validál', () => {
  it('ismeretlen erőforrás 400', async () => {
    const res = await mentesMatrix({ operator: { nincs_ilyen: 'read' }, viewer: {} })
    expect(res.statusCode).toBe(400)
  })

  it('ismeretlen szint 400', async () => {
    const res = await mentesMatrix({ operator: { customers: 'mindent' }, viewer: {} })
    expect(res.statusCode).toBe(400)
  })

  it('ismeretlen szerep 400', async () => {
    const res = await mentesMatrix({ operator: {}, viewer: {}, gyakornok: { orders: 'read' } })
    expect(res.statusCode).toBe(400)
  })
})

describe('zárva bukás — sérült beállítás', () => {
  /** A tárolt sor közvetlen elrontása: ilyen csak kézi DB-turkálásból születik. */
  function elrontVaBlob(value: string): void {
    getSqlite()
      .prepare(
        `insert into app_settings (key, value, updated_at) values ('role-permissions', ?, ?)
           on conflict(key) do update set value = excluded.value`,
      )
      .run(value, new Date().toISOString())
  }

  it('érvénytelen JSON esetén az operátor MINDENRE 403-at kap, nem az alapértelmezést', async () => {
    elrontVaBlob('{ ez nem json')

    const beallitas = await app.inject({
      method: 'GET', url: '/api/v1/settings/work-calendar', cookies: operator,
    })
    expect(beallitas.statusCode).toBe(403) // alapértelmezésben 'read' LENNE

    const szabadsag = await app.inject({ method: 'GET', url: '/api/v1/leave', cookies: operator })
    expect(szabadsag.statusCode).toBe(403)

    const sajat = await app.inject({ method: 'GET', url: '/api/v1/permissions/me', cookies: operator })
    expect(Object.values(sajat.json().levels as Record<string, string>)).toEqual(
      PERMISSION_RESOURCES.map(() => 'none'),
    )
  })

  it('sémára nem illő tartalom esetén is zárva bukik — az admin viszont javíthatja', async () => {
    elrontVaBlob(JSON.stringify({ operator: { customers: 'mindent' }, viewer: {} }))

    const vevok = await app.inject({ method: 'GET', url: '/api/v1/customers', cookies: operator })
    expect(vevok.statusCode).toBe(403)

    // Az admin bejut és vissza tudja állítani az alapértelmezést.
    expect(
      (
        await mentesMatrix({
          operator: DEFAULT_ROLE_PERMISSIONS.operator,
          viewer: DEFAULT_ROLE_PERMISSIONS.viewer,
        })
      ).statusCode,
    ).toBe(200)

    const utana = await app.inject({ method: 'GET', url: '/api/v1/leave', cookies: operator })
    expect(utana.statusCode).toBe(200)
  })

  it('a HIÁNYZÓ kulcs viszont nem sérülés: az alapértelmezés él', async () => {
    const sajat = await app.inject({ method: 'GET', url: '/api/v1/permissions/me', cookies: operator })
    expect(sajat.json().levels).toEqual(DEFAULT_ROLE_PERMISSIONS.operator)
  })

  it('a részlegesen kitöltött (érvényes) beállításban a ki nem mondott erőforrás none', async () => {
    expect((await mentesMatrix({ operator: { leave: 'write' }, viewer: {} })).statusCode).toBe(200)

    const sajat = await app.inject({ method: 'GET', url: '/api/v1/permissions/me', cookies: operator })
    const levels = sajat.json().levels as Record<string, string>
    expect(levels.leave).toBe('write')
    expect(levels.settings).toBe('none') // alapértelmezésben 'read' lenne
  })
})

describe('GET /permissions/me', () => {
  it('pontosan a HÍVÓ hatályos szintjeit adja vissza', async () => {
    await operatorSzint('customers', 'read')

    const opValasz = await app.inject({
      method: 'GET', url: '/api/v1/permissions/me', cookies: operator,
    })
    expect(opValasz.statusCode).toBe(200)
    expect(opValasz.json()).toEqual({
      role: 'operator',
      levels: { ...DEFAULT_ROLE_PERMISSIONS.operator, customers: 'read' },
    })

    const nezoValasz = await app.inject({
      method: 'GET', url: '/api/v1/permissions/me', cookies: sessionCookies(app, 'viewer'),
    })
    expect(nezoValasz.json().levels).toEqual(DEFAULT_ROLE_PERMISSIONS.viewer)
  })

  it('munkamenet nélkül 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/permissions/me' })
    expect(res.statusCode).toBe(401)
  })
})

/**
 * A KÓDOLT FELSŐ KORLÁT (`CODED_CAPS`) igazsága — a HAMIS doksi-szabály helyett
 * (8. visszajelzési pont, 4.1.1).
 *
 * A fájlok fejlécében korábban az állt, hogy „a mátrix SOHA nem ad jogot, csak
 * elvesz". Ez HÁROM erőforrásra nem volt igaz (`orders`, `customers`,
 * `products` nem ad `permissions` blokkot a `crudFactory`-nak, tehát ott a
 * mátrix az EGYETLEN kapu), és semmi nem őrizte a mondatot.
 *
 * A szabály most a `CODED_CAPS` táblában él, nem prózában — ez a teszt pedig
 * MEGMÉRI minden sorát a valódi végpontokon. A `KAPU_PROBA` teljességi
 * állítása miatt egy ÚJ cap-sor teszt nélkül nem kerülhet be.
 */
describe('CODED_CAPS — a kódolt korlát tényleg zár', () => {
  /**
   * Soronként: a beállított szint (a tábla szerinti legmagasabb, aminek már
   * nem szabadna MINDENT megnyitnia) és a végpontok, amiknek e szint mellett
   * IS 403-at kell adniuk. A `max: 'write'` sorok (attendance, leave) itt a
   * lényeg (4.3.1, P4): a szint maga nem korlátozott, de az admin-felületük
   * a mátrix bármely állásában zárva marad — pont ezt méri a lista.
   */
  const KAPU_PROBA: Record<
    string,
    { szint: PermissionLevel; keresek: Array<() => Promise<{ statusCode: number }>> }
  > = {
    // cap: 'none' — a dolgozói törzs MINDEN végpontja adminjogot kér.
    users: {
      szint: 'read',
      keresek: [() => app.inject({ method: 'GET', url: '/api/v1/users', cookies: operator })],
    },
    // cap: 'read' — sablont létrehozni/módosítani/törölni csak admin tud.
    templates: {
      szint: 'write',
      keresek: [
        () =>
          app.inject({
            method: 'POST',
            url: '/api/v1/document-templates',
            cookies: operator,
            payload: { kind: 'delivery', name: 'X', body: '<p>x</p>', styles: '', layout: {}, translations: {} },
          }),
      ],
    },
    // cap: 'read' — a beállítások ÍRÁSA mindig adminjog.
    settings: {
      szint: 'write',
      keresek: [
        () =>
          app.inject({
            method: 'PUT',
            url: '/api/v1/settings/work-calendar',
            cookies: operator,
            payload: { holidays: [], workdays: [] },
          }),
      ],
    },
    // cap: 'write', DE: a Napi lista, a sáv-szerkesztés/-törlés és az export
    // adminjog marad — mások munkaideje HR-adat. A MÉRT hiba (4.3.1, P4): a
    // doksi szerint ezekre „a mátrix az egyetlen kapu" volt, pedig az operátor
    // `attendance: 'write'` mellett is 403-at kapott ezeken.
    attendance: {
      szint: 'write',
      keresek: [
        () => app.inject({ method: 'GET', url: '/api/v1/attendance?date=2026-08-31', cookies: operator }),
        () => app.inject({ method: 'GET', url: '/api/v1/attendance/export.xlsx?month=2026-08', cookies: operator }),
        () =>
          app.inject({
            method: 'PATCH', url: '/api/v1/attendance/nincs-ilyen', cookies: operator, payload: {},
          }),
        () => app.inject({ method: 'DELETE', url: '/api/v1/attendance/nincs-ilyen', cookies: operator }),
      ],
    },
    // cap: 'write', DE: a műszak-törlés és a selejt-módosítás/-törlés adminjog
    // marad — a rögzített termelési tény utólagos átírása ellenőrzött művelet
    // (9. terv 2. feladat végpontjai).
    production: {
      szint: 'write',
      keresek: [
        () => app.inject({ method: 'DELETE', url: '/api/v1/shifts/nincs-ilyen', cookies: operator }),
        () =>
          app.inject({
            method: 'PATCH', url: '/api/v1/defects/nincs-ilyen', cookies: operator,
            payload: { quantity: 1 },
          }),
        () => app.inject({ method: 'DELETE', url: '/api/v1/defects/nincs-ilyen', cookies: operator }),
      ],
    },
    // cap: 'write', DE: a döntés (jóváhagyás/elutasítás) adminjog marad.
    leave: {
      szint: 'write',
      keresek: [
        () =>
          app.inject({
            method: 'PATCH', url: '/api/v1/leave/nincs-ilyen', cookies: operator,
            payload: { status: 'jovahagyva' },
          }),
      ],
    },
  }

  it('a tábla MINDEN sorához tartozik mérés — új cap teszt nélkül nem kerülhet be', () => {
    expect(Object.keys(KAPU_PROBA).sort()).toEqual(Object.keys(CODED_CAPS).sort())
  })

  for (const [resource, { szint, keresek }] of Object.entries(KAPU_PROBA)) {
    it(`a \`${resource}\` kódolt admin-felülete \`${szint}\` szinten is zárva marad`, async () => {
      const cap = CODED_CAPS[resource as PermissionResource]
      expect(cap, `${resource} nincs a CODED_CAPS-ban`).toBeDefined()
      // A capAllows a tábla `max`-át tükrözi: a korlát fölötti szint tiltott,
      // az az alatti (és a `max: 'write'` soroknál minden szint) engedett.
      const engedett =
        PERMISSION_LEVELS.indexOf(szint) <=
        PERMISSION_LEVELS.indexOf((cap as { max: PermissionLevel }).max)
      expect(capAllows(resource as PermissionResource, szint)).toBe(engedett)

      await operatorSzint(resource, szint)
      for (const keres of keresek) expect((await keres()).statusCode).toBe(403)
    })
  }

  it('a korlát ALATTI szintet viszont engedi — a cap nem tiltja le az egész sort', () => {
    expect(capAllows('templates', 'read')).toBe(true)
    expect(capAllows('settings', 'read')).toBe(true)
    // A `max: 'write'` sorok szintjei szabadok — ott a cap-sor az admin-felület
    // dokumentálása, nem szint-zár: a bélyegzéshez az operátor write-ja valódi.
    expect(capAllows('attendance', 'write')).toBe(true)
    expect(capAllows('leave', 'write')).toBe(true)
    // Ahol nincs kódolt korlát, ott a mátrix az EGYETLEN kapu — és AD jogot.
    expect(capAllows('orders', 'write')).toBe(true)
    expect(capAllows('customers', 'write')).toBe(true)
    expect(capAllows('products', 'write')).toBe(true)
    // A gyártás-modul sorai: a production cap `max: 'write'` (a write valódi —
    // a műszakrögzítés), a tervezés és a gépek soránál nincs kódolt korlát.
    expect(capAllows('production', 'write')).toBe(true)
    expect(capAllows('production-planning', 'write')).toBe(true)
    expect(capAllows('machines', 'write')).toBe(true)
    // A készlet-sorok (10. terv): CODED_CAPS-soruk NINCS — a mátrix az
    // egyetlen kapu, a kapcsoló valódi jogot ad.
    expect(capAllows('inventory', 'write')).toBe(true)
    expect(capAllows('materials', 'write')).toBe(true)
    // A szállítólevél-sor (10. terv 3. feladat): CODED_CAPS-sora nincs — a
    // mátrix az egyetlen kapu, a write valódi kiállítás-jogot ad.
    expect(capAllows('delivery-notes', 'write')).toBe(true)
  })
})

/**
 * ILLESZTÉSI VIZSGÁLAT — négy rés az ILLESZTÉSEKEN: minden modul kapuja
 * önmagában jó volt, de egy másik modul végpontja adta ki ugyanazt az adatot.
 */
describe('illesztési rések a modulok között', () => {
  let viewer: Record<string, string>

  beforeEach(() => {
    viewer = sessionCookies(app, 'viewer')
  })

  it('JOG-2: a kioszk-rács munkamenet és eszközkód NÉLKÜL nem adja ki a jelenlétet', async () => {
    const nyilt = await app.inject({ method: 'GET', url: '/api/v1/attendance/kiosk' })
    expect(nyilt.statusCode).toBe(401)

    // A műhelyi tablet útja marad: eszközkóddal (ahogy az offline bélyegzés).
    const kod = await app.inject({ method: 'POST', url: '/api/v1/kiosk-token', cookies: admin })
    expect(kod.statusCode).toBe(201)
    const token = (kod.json() as { token: string }).token
    const tablet = await app.inject({
      method: 'GET',
      url: '/api/v1/attendance/kiosk',
      headers: { 'x-kiosk-token': token },
    })
    expect(tablet.statusCode).toBe(200)

    // A megtekintőnek `attendance: none` — a rácson át sem kapja meg.
    const megtekinto = await app.inject({
      method: 'GET',
      url: '/api/v1/attendance/kiosk',
      cookies: viewer,
    })
    expect(megtekinto.statusCode).toBe(403)

    // Az operátor (attendance: read) a saját műhelyi rácsát látja.
    const op = await app.inject({ method: 'GET', url: '/api/v1/attendance/kiosk', cookies: operator })
    expect(op.statusCode).toBe(200)
  })

  it('JOG-3: a teljes jogosultsági mátrix nem olvasható ki `settings: read`-del', async () => {
    for (const cookies of [operator, viewer]) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/settings/role-permissions',
        cookies,
      })
      expect(res.statusCode).toBe(403)
    }
    // Az adminé marad — a Jogosultságok képernyő ebből tölt.
    const admine = await app.inject({
      method: 'GET',
      url: '/api/v1/settings/role-permissions',
      cookies: admin,
    })
    expect(admine.statusCode).toBe(200)

    // A többi kulcs továbbra is `settings: read` (üzemi közismeret, 37. döntés).
    const naptar = await app.inject({
      method: 'GET',
      url: '/api/v1/settings/work-calendar',
      cookies: operator,
    })
    expect(naptar.statusCode).toBe(200)
  })

  it('JOG-1: a műszak-előzmény nem nevesíti a dolgozót annak, akinek a `users` zárva', async () => {
    const c = getSqlite()
    c.prepare(`insert into customers (id, name) values ('v-1', 'Vevo')`).run()
    c.prepare(
      `insert into products (id, customer_id, customer_name_snapshot, product_name)
       values ('t-1', 'v-1', 'Vevo', 'Fedél')`,
    ).run()
    c.prepare(
      `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name)
       values ('r-1', 'v-1', 'Vevo', 't-1', 'Fedél')`,
    ).run()
    c.prepare(
      `insert into production_shifts (id, order_id, date, shift, shots_count, produced_quantity, user_id)
       values ('m-1', 'r-1', '2026-09-07', 'de', 100, 200, 'teszt-operator')`,
    ).run()

    const megtekinto = (
      await app.inject({ method: 'GET', url: '/api/v1/shifts?orderId=r-1', cookies: viewer })
    ).json() as { items: Array<{ userName: string; date: string }> }
    expect(megtekinto.items[0].userName).toBe('')
    // A gyártási tény maga megmarad — csak a NÉV és a munkaidő összekötése esik ki.
    expect(megtekinto.items[0].date).toBe('2026-09-07')

    const operatore = (
      await app.inject({ method: 'GET', url: '/api/v1/shifts?orderId=r-1', cookies: operator })
    ).json() as { items: Array<{ userName: string }> }
    expect(operatore.items[0].userName).not.toBe('')
  })

  it('JOG-4: a géptervezés nem adja ki a LEZÁRT rendelések kereskedelmi adatát', async () => {
    const c = getSqlite()
    c.prepare(`insert into customers (id, name) values ('v-2', 'Seidel')`).run()
    c.prepare(
      `insert into products (id, customer_id, customer_name_snapshot, product_name)
       values ('t-2', 'v-2', 'Seidel', 'Persely')`,
    ).run()
    c.prepare(`insert into machines (id, name) values ('g-1', 'Agrati')`).run()
    const rendeles = c.prepare(
      `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name, amount_pc, status)
       values (?, 'v-2', 'Seidel', 't-2', 'Persely', 12000, ?)`,
    )
    rendeles.run('r-elo', 'Gyártásban')
    rendeles.run('r-zart', 'Számlázva')
    const terv = c.prepare(
      `insert into machine_planning_assignments (id, machine_id, order_id, position, assigned_at)
       values (?, 'g-1', ?, ?, '2026-09-07T05:00:00.000Z')`,
    )
    terv.run('mp-1', 'r-elo', 0)
    terv.run('mp-2', 'r-zart', 1)

    const lista = (
      await app.inject({ method: 'GET', url: '/api/v1/machine-planning', cookies: operator })
    ).json() as { items: Array<{ orderId: string }>; total: number }
    expect(lista.items.map((i) => i.orderId)).toEqual(['r-elo'])
    expect(lista.total).toBe(1)
  })
})
