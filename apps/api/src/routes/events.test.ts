/**
 * Az SSE-folyam JOGOSULTSÁGI tesztjei (biztonsági vizsgálat, F3).
 *
 * A keret csak `{type, action, id}`-t hordoz, de a rendszerben az `id` az a
 * kulcs, amivel a többi végpont megszólítható — egy `orders/update/<uuid>`
 * keret pont azt adja a hívó kezébe, amit a rendelés-listától megtagadtunk.
 * Ezért a folyam FELIRATKOZÓNKÉNT szűr: amit a szerep nem olvashat, azt nem
 * is látja megtörténni.
 *
 * A mérés a VALÓDI végponton megy (`payloadAsStream`), nem a szűrő-segéden:
 * a hiba nem a leképezésben szokott lenni, hanem abban, hogy a route nem hívja.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Readable } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import { DEFAULT_ROLE_PERMISSIONS } from '@produktivpro/contracts'
import { buildTestApp, sessionCookies } from '../test/helpers.js'
import { broadcast } from '../lib/sseBroadcaster.js'
import { getSqlite } from '../db/connection.js'

let app: FastifyInstance
let admin: Record<string, string>
let operator: Record<string, string>
const nyitott: Readable[] = []

beforeEach(async () => {
  app = await buildTestApp({ auth: true })
  admin = sessionCookies(app, 'admin')
  operator = sessionCookies(app, 'operator')
})

afterEach(async () => {
  for (const s of nyitott.splice(0)) s.destroy()
  await app.close()
})

/**
 * Nyitott SSE-folyam, a beérkező szöveget gyűjtve. A folyam sosem zárul le
 * magától, ezért `payloadAsStream` kell: az `inject` ígérete a fejlécek
 * kiírásakor teljesül, a törzset utána olvassuk.
 */
async function nyitFolyam(cookies: Record<string, string>): Promise<() => string> {
  const res = await app.inject({ method: 'GET', url: '/api/v1/events', cookies, payloadAsStream: true })
  expect(res.statusCode).toBe(200)
  const stream = res.stream()
  nyitott.push(stream)
  let szoveg = ''
  stream.on('data', (chunk: Buffer) => {
    szoveg += chunk.toString()
  })
  return () => szoveg
}

/** Egy esemény-kör: kiadás, majd egy makrotaszk, hogy a socket kiürüljön. */
async function kiad(type: string, id: string): Promise<void> {
  broadcast(type, 'update', id)
  await new Promise((resolve) => setTimeout(resolve, 20))
}

describe('GET /events — feliratkozónkénti szűrés (F3)', () => {
  it('az operátor NEM kapja meg a rendelés-kereteket, a szabadságét igen', async () => {
    const olvas = await nyitFolyam(operator) // alapértelmezés: orders 'none', leave 'write'

    await kiad('orders', 'titkos-rendeles-id')
    await kiad('leave', 'sajat-kerelem-id')

    expect(olvas()).not.toContain('titkos-rendeles-id')
    expect(olvas()).not.toContain('"type":"orders"')
    expect(olvas()).toContain('sajat-kerelem-id')
  })

  it('a vevő- és a szállítójegy-keret is elmarad (a jegy a rendelésekhez tartozik)', async () => {
    const olvas = await nyitFolyam(operator)

    await kiad('customers', 'vevo-id')
    await kiad('delivery-notes', 'jegy-id')
    await kiad('attendance', 'sav-id')

    expect(olvas()).not.toContain('vevo-id')
    expect(olvas()).not.toContain('jegy-id')
    expect(olvas()).toContain('sav-id') // jelenlét: az operátor alapból írhatja
  })

  it('az admin mindent megkap', async () => {
    const olvas = await nyitFolyam(admin)

    await kiad('orders', 'rendeles-id')
    await kiad('customers', 'vevo-id')

    expect(olvas()).toContain('rendeles-id')
    expect(olvas()).toContain('vevo-id')
  })

  it('a MENET KÖZBEN megadott jog azonnal hat — nem kell újracsatlakozni', async () => {
    const olvas = await nyitFolyam(operator)
    await kiad('orders', 'elotte-id')
    expect(olvas()).not.toContain('elotte-id')

    const mentes = await app.inject({
      method: 'PUT', url: '/api/v1/settings/role-permissions', cookies: admin,
      payload: {
        operator: { ...DEFAULT_ROLE_PERMISSIONS.operator, orders: 'read' },
        viewer: DEFAULT_ROLE_PERMISSIONS.viewer,
      },
    })
    expect(mentes.statusCode).toBe(200)

    await kiad('orders', 'utana-id')
    expect(olvas()).toContain('utana-id')
  })

  it('a MENET KÖZBEN elvett jog is azonnal hat', async () => {
    const olvas = await nyitFolyam(operator)
    await kiad('attendance', 'elotte-sav')
    expect(olvas()).toContain('elotte-sav')

    const mentes = await app.inject({
      method: 'PUT', url: '/api/v1/settings/role-permissions', cookies: admin,
      payload: {
        operator: { ...DEFAULT_ROLE_PERMISSIONS.operator, attendance: 'none' },
        viewer: DEFAULT_ROLE_PERMISSIONS.viewer,
      },
    })
    expect(mentes.statusCode).toBe(200)

    await kiad('attendance', 'utana-sav')
    expect(olvas()).not.toContain('utana-sav')
  })

  it('ismeretlen esemény-típus: az adminon kívül senki nem kapja meg (zárva bukás)', async () => {
    const opOlvas = await nyitFolyam(operator)
    const adminOlvas = await nyitFolyam(admin)

    await kiad('meg-nem-letezo', 'jovobeli-id')

    expect(opOlvas()).not.toContain('jovobeli-id')
    expect(adminOlvas()).toContain('jovobeli-id')
  })

  it('munkamenet nélkül 401 — az auth-őr változatlanul fut', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/events' })
    expect(res.statusCode).toBe(401)
  })

  it('a DEAKTIVÁLT felhasználó NYITOTT folyama is elhallgat és lezárul', async () => {
    const olvas = await nyitFolyam(operator)
    await kiad('attendance', 'elotte-sav')
    expect(olvas()).toContain('elotte-sav')

    getSqlite().prepare("UPDATE users SET active = 0 WHERE role = 'operator'").run()

    await kiad('attendance', 'utana-sav')
    expect(olvas()).not.toContain('utana-sav')
    expect(nyitott[nyitott.length - 1]?.readableEnded).toBe(true)
  })

  it('a nyitott folyam a menet közbeni SZEREP-váltást is azonnal követi', async () => {
    const olvas = await nyitFolyam(operator)
    await kiad('orders', 'elotte-rendeles')
    expect(olvas()).not.toContain('elotte-rendeles') // operátor: orders 'none'

    getSqlite().prepare("UPDATE users SET role = 'admin' WHERE id = 'teszt-operator'").run()

    await kiad('orders', 'utana-rendeles')
    expect(olvas()).toContain('utana-rendeles')
  })
})
