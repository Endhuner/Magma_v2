import Fastify from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { AuthError, ConflictError } from './errors.js'
import { apiNotFoundHandler, registerErrorHandler } from './errorHandler.js'
import { genReqId, registerRequestContext } from './requestContext.js'

function sqliteError(code: string, message: string): Error & { code: string } {
  const e = new Error(message) as Error & { code: string }
  e.code = code
  return e
}

const app = Fastify({ logger: false, genReqId })

beforeAll(async () => {
  registerErrorHandler(app)
  registerRequestContext(app)
  app.setNotFoundHandler(apiNotFoundHandler)

  app.post('/zod', async (req) => {
    // Szándékosan a nyers Zod-hibát dobjuk: a kezelőnek kell normalizálnia.
    return z.object({ amountPc: z.number().int().positive() }).parse(req.body)
  })

  app.get('/unique', async () => {
    throw sqliteError('SQLITE_CONSTRAINT_UNIQUE', 'UNIQUE constraint failed: products.drawing_no')
  })

  app.get('/busy', async () => {
    throw sqliteError('SQLITE_BUSY', 'database is locked')
  })

  app.get('/boom', async () => {
    throw new Error('belső részlet, ami soha nem mehet ki')
  })

  app.get('/auth', async () => {
    throw new AuthError()
  })

  app.get('/conflict', async () => {
    throw new ConflictError('Valaki más időközben módosította.')
  })

  await app.ready()
})

afterAll(async () => {
  await app.close()
})

describe('setErrorHandler', () => {
  it('Zod-hiba → 400, fields térképpel', async () => {
    const res = await app.inject({ method: 'POST', url: '/zod', payload: {} })
    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe('VALIDATION')
    expect(body.error.fields.amountPc).toBe('Kötelező mező')
  })

  it('csonka JSON törzs → magyar üzenet, nem a nyers Fastify-szöveg', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/zod',
      headers: { 'content-type': 'application/json' },
      payload: '{"amountPc":',
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toBe('Érvénytelen JSON a kérés törzsében.')
    expect(res.payload).not.toContain('content-type')
  })

  it('a requestId megegyezik az x-request-id fejléccel', async () => {
    const res = await app.inject({ method: 'GET', url: '/auth' })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.requestId).toBe(res.headers['x-request-id'])
  })

  it('UNIQUE ütközés → 409, nyers SQLite-üzenet nélkül', async () => {
    const res = await app.inject({ method: 'GET', url: '/unique' })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.message).toBe('Ez az érték már létezik.')
    expect(res.payload).not.toContain('UNIQUE constraint failed')
  })

  it('SQLITE_BUSY → 503 retry-after fejléccel', async () => {
    const res = await app.inject({ method: 'GET', url: '/busy' })
    expect(res.statusCode).toBe(503)
    expect(res.headers['retry-after']).toBe('1')
    expect(res.json().error.retryAfterSec).toBe(1)
  })

  it('kezeletlen kivétel → 500 generikus üzenet, stack nélkül', async () => {
    const res = await app.inject({ method: 'GET', url: '/boom' })
    expect(res.statusCode).toBe(500)
    const body = res.json()
    expect(body).toEqual({
      error: { code: 'INTERNAL', message: 'Váratlan hiba történt.', requestId: body.error.requestId },
    })
    expect(res.payload).not.toContain('belső részlet')
    expect(res.payload).not.toContain('at Object')
  })

  it('a saját 4xx magyar üzenete megmarad', async () => {
    const res = await app.inject({ method: 'GET', url: '/conflict' })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.message).toBe('Valaki más időközben módosította.')
  })

  it('ismeretlen végpont → 404 ugyanabban a borítékban', async () => {
    const res = await app.inject({ method: 'GET', url: '/nincs-ilyen' })
    expect(res.statusCode).toBe(404)
    const body = res.json()
    expect(body.error.code).toBe('NOT_FOUND')
    expect(typeof body.error.requestId).toBe('string')
  })
})
