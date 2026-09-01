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
  PERMISSION_RESOURCES,
  capAllows,
  type PermissionLevel,
  type PermissionResource,
} from '@produktivpro/contracts'
import type { FastifyInstance } from 'fastify'
import { buildTestApp, seedCustomer, sessionCookies } from '../test/helpers.js'
import { getSqlite } from '../db/connection.js'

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
describe('CODED_CAPS — a kódolt felső korlát tényleg zár', () => {
  const KAPU_PROBA: Record<
    string,
    { szint: PermissionLevel; keres: () => Promise<{ statusCode: number }> }
  > = {
    // cap: 'none' — a dolgozói törzs MINDEN végpontja adminjogot kér.
    users: {
      szint: 'read',
      keres: () => app.inject({ method: 'GET', url: '/api/v1/users', cookies: operator }),
    },
    // cap: 'read' — sablont létrehozni/módosítani/törölni csak admin tud.
    templates: {
      szint: 'write',
      keres: () =>
        app.inject({
          method: 'POST',
          url: '/api/v1/document-templates',
          cookies: operator,
          payload: { kind: 'delivery', name: 'X', body: '<p>x</p>', styles: '', layout: {}, translations: {} },
        }),
    },
    // cap: 'read' — a beállítások ÍRÁSA mindig adminjog.
    settings: {
      szint: 'write',
      keres: () =>
        app.inject({
          method: 'PUT',
          url: '/api/v1/settings/work-calendar',
          cookies: operator,
          payload: { holidays: [], workdays: [] },
        }),
    },
  }

  it('a tábla MINDEN sorához tartozik mérés — új cap teszt nélkül nem kerülhet be', () => {
    expect(Object.keys(KAPU_PROBA).sort()).toEqual(Object.keys(CODED_CAPS).sort())
  })

  for (const [resource, { szint, keres }] of Object.entries(KAPU_PROBA)) {
    it(`a \`${resource}\` korlátja fölé állított \`${szint}\` sem nyit meg semmit`, async () => {
      const cap = CODED_CAPS[resource as PermissionResource]
      expect(cap, `${resource} nincs a CODED_CAPS-ban`).toBeDefined()
      expect(capAllows(resource as PermissionResource, szint)).toBe(false)

      await operatorSzint(resource, szint)
      expect((await keres()).statusCode).toBe(403)
    })
  }

  it('a korlát ALATTI szintet viszont engedi — a cap nem tiltja le az egész sort', () => {
    expect(capAllows('templates', 'read')).toBe(true)
    expect(capAllows('settings', 'read')).toBe(true)
    // Ahol nincs kódolt korlát, ott a mátrix az EGYETLEN kapu — és AD jogot.
    expect(capAllows('orders', 'write')).toBe(true)
    expect(capAllows('customers', 'write')).toBe(true)
    expect(capAllows('products', 'write')).toBe(true)
  })
})
