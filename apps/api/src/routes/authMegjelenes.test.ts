/**
 * PATCH /api/v1/auth/me/appearance — a SAJÁT megjelenés (0013).
 *
 * MIÉRT KÜLÖN TESZTFÁJL, ÉS MIÉRT RÉSZLETES: ez az EGYETLEN végpont, ahol egy
 * nem-admin a `users` táblába ír. A jogosultsági mátrix sértetlensége három
 * dolgon áll, és mind a hármat MÉRJÜK itt:
 *
 *   1. a `where` a TOKENBŐL vett azonosító — más sorát nem lehet írni, mert a
 *      kérés nem is tartalmaz felhasználó-azonosítót;
 *   2. a séma `.strict()` és EGYMEZŐS — egy becsempészett `role` vagy `active`
 *      nem „némán kimarad", hanem ELUTASÍTÁST okoz;
 *   3. a megjelenés nem jogosultság: a szerep és az aktív jelző érintetlen.
 *
 * A 2. pont nem elméleti: a bizonylat-végponton egyszer már elkövettük azt a
 * hibát, hogy a generált insert-séma MINDEN oszlopot engedett.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { getSqlite } from '../db/connection.js'
import { buildTestApp, sessionCookies } from '../test/helpers.js'

let app: FastifyInstance
let operator: Record<string, string>
let admin: Record<string, string>

/** Egy felhasználó sora nyersen — a teszt ezen méri, mi változott TÉNYLEG. */
function sor(id: string): Record<string, unknown> | undefined {
  return getSqlite().prepare('select * from users where id = ?').get(id) as
    | Record<string, unknown>
    | undefined
}

beforeEach(async () => {
  app = await buildTestApp({ auth: true })
  operator = sessionCookies(app, 'operator', 'teszt-operator')
  admin = sessionCookies(app, 'admin', 'teszt-admin')
})

describe('PATCH /auth/me/appearance — a saját kinézet', () => {
  it('az OPERÁTOR át tudja állítani a sajátját, és a /auth/me ezt adja vissza', async () => {
    const valasz = await app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/me/appearance',
      cookies: operator,
      payload: { appearance: 'v3' },
    })
    expect(valasz.statusCode).toBe(200)
    expect(valasz.json()).toEqual({ appearance: 'v3' })
    expect(sor('teszt-operator')?.appearance).toBe('v3')

    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', cookies: operator })
    expect(me.json()).toMatchObject({ role: 'operator', appearance: 'v3' })
  })

  it('MÁS felhasználó sorát nem érinti — a kérésben nincs is azonosító', async () => {
    await app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/me/appearance',
      cookies: operator,
      // A `userId` szándékos csempészés: a séma `.strict()`, tehát ELUTASÍT.
      payload: { appearance: 'v3', userId: 'teszt-admin' },
    })
    // Se az operátoré (a kérés elbukott), se az adminé nem változott.
    expect(sor('teszt-operator')?.appearance).toBe('v4')
    expect(sor('teszt-admin')?.appearance).toBe('v4')
  })

  it('a SZEREPET nem lehet vele átírni: a többletmező elutasítást ad', async () => {
    const valasz = await app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/me/appearance',
      cookies: operator,
      payload: { appearance: 'v3', role: 'admin' },
    })
    expect(valasz.statusCode).toBe(400)
    expect(valasz.json().error.code).toBe('VALIDATION')
    // És a szerep tényleg a régi — nem elég, hogy a válasz hibát adott.
    expect(sor('teszt-operator')?.role).toBe('operator')
    expect(sor('teszt-operator')?.appearance).toBe('v4')
  })

  it('ismeretlen megjelenés-érték elutasítás, nem néma mentés', async () => {
    const valasz = await app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/me/appearance',
      cookies: operator,
      payload: { appearance: 'ipari' },
    })
    expect(valasz.statusCode).toBe(400)
    expect(sor('teszt-operator')?.appearance).toBe('v4')
  })

  it('bejelentkezés nélkül nem megy', async () => {
    const valasz = await app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/me/appearance',
      payload: { appearance: 'v3' },
    })
    expect(valasz.statusCode).toBe(401)
  })

  it('az alapérték v4, és az admin is csak a sajátját állítja', async () => {
    expect(sor('teszt-admin')?.appearance).toBe('v4')
    await app.inject({
      method: 'PATCH',
      url: '/api/v1/auth/me/appearance',
      cookies: admin,
      payload: { appearance: 'v3' },
    })
    expect(sor('teszt-admin')?.appearance).toBe('v3')
    // Az operátoré változatlan: az admin-jog SEM ad hozzáférést más sorához
    // ezen a végponton — nincs is rá felület.
    expect(sor('teszt-operator')?.appearance).toBe('v4')
  })
})
