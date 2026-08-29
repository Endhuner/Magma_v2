import { Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'

vi.mock('../config.js', () => ({
  config: {
    jwtSecret: 'x'.repeat(48),
    sessionTtlSeconds: 3600,
    cookieSecure: false,
    devAuthBypass: false,
    loginMaxFailed: 5,
    loginLockoutSeconds: 60,
  },
}))

import { registerAuthPlugins, COOKIE_NAME, type CurrentUser } from './authPlugin.js'
import { requireAuth, requireRole, tryAuth } from './authGuards.js'

let app: FastifyInstance
/** Igazra vált, ha egy védett handler lefutott — a 401 után NEM szabad. */
let handlerFutott = false

beforeEach(async () => {
  handlerFutott = false
  app = Fastify({ logger: false })
  await registerAuthPlugins(app)

  app.get('/vedett', { preHandler: requireAuth }, async () => {
    handlerFutott = true
    return { ok: true }
  })
  app.get('/admin', { preHandler: requireRole('admin') }, async () => {
    handlerFutott = true
    return { ok: true }
  })
  app.get('/puha', { preHandler: tryAuth }, async (req) => {
    const user = (req as unknown as { user?: CurrentUser }).user
    return { userId: user?.id ?? null }
  })

  await app.ready()
})

afterEach(async () => {
  await app.close()
})

function sutivel(role: CurrentUser['role']): Record<string, string> {
  const token = app.jwt.sign({ sub: 'u-1', name: 'Teszt Elek', role })
  return { [COOKIE_NAME]: token }
}

describe('requireAuth', () => {
  it('süti nélkül 401-et ad, és a handler NEM fut le', async () => {
    const res = await app.inject({ method: 'GET', url: '/vedett' })
    expect(res.statusCode).toBe(401)
    expect(handlerFutott).toBe(false)

    const body = res.json() as { error: { code: string; message: string; requestId: string } }
    expect(body.error.code).toBe('AUTH')
    expect(body.error.message).toBe('A munkamenet lejárt, jelentkezz be újra')
    expect(body.error.requestId).toBeTruthy()
  })

  it('érvényes sütivel átenged', async () => {
    const res = await app.inject({ method: 'GET', url: '/vedett', cookies: sutivel('operator') })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true })
  })

  it('hamis tokent elutasít', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/vedett',
      cookies: { [COOKIE_NAME]: 'nem.egy.jwt' },
    })
    expect(res.statusCode).toBe(401)
    expect(handlerFutott).toBe(false)
  })
})

describe('requireRole', () => {
  it('rossz szerepnél 403-at ad, a handler nem fut le', async () => {
    const res = await app.inject({ method: 'GET', url: '/admin', cookies: sutivel('operator') })
    expect(res.statusCode).toBe(403)
    expect(handlerFutott).toBe(false)

    const body = res.json() as { error: { code: string; message: string } }
    expect(body.error.code).toBe('FORBIDDEN')
    expect(body.error.message).toBe('Ehhez nincs jogosultságod')
  })

  it('süti nélkül 401, nem 403 — a két kód élesen elválik', async () => {
    const res = await app.inject({ method: 'GET', url: '/admin' })
    expect(res.statusCode).toBe(401)
    expect((res.json() as { error: { code: string } }).error.code).toBe('AUTH')
  })

  it('megfelelő szerepnél átenged', async () => {
    const res = await app.inject({ method: 'GET', url: '/admin', cookies: sutivel('admin') })
    expect(res.statusCode).toBe(200)
  })
})

describe('tryAuth', () => {
  it('süti nélkül is továbbenged, user nélkül', async () => {
    const res = await app.inject({ method: 'GET', url: '/puha' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ userId: null })
  })

  it('sütivel beolvassa a felhasználót', async () => {
    const res = await app.inject({ method: 'GET', url: '/puha', cookies: sutivel('operator') })
    expect(res.json()).toEqual({ userId: 'u-1' })
  })

  it('érvénytelen tokennél debug-logot ír, nem marad néma catch', async () => {
    const lines: string[] = []
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(String(chunk))
        cb()
      },
    })
    const debugApp = Fastify({ logger: { level: 'debug', stream } })
    await registerAuthPlugins(debugApp)
    debugApp.get('/puha', { preHandler: tryAuth }, async () => ({ ok: true }))
    await debugApp.ready()

    const res = await debugApp.inject({
      method: 'GET',
      url: '/puha',
      cookies: { [COOKIE_NAME]: 'nem.egy.jwt' },
    })
    await debugApp.close()

    expect(res.statusCode).toBe(200)
    expect(lines.join('')).toContain('tryAuth')
  })
})
