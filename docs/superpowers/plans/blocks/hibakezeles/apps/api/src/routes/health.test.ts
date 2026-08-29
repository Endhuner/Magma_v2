import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'

const backupDir = mkdtempSync(path.join(tmpdir(), 'pp-ready-'))

const state = vi.hoisted(() => ({
  quickCheck: 'ok' as string,
  adminCount: 1,
  migrations: { applied: 29, pending: [] as string[], orphanFiles: [] as string[], missingFiles: [] as string[] },
  pdfEngine: 'off' as 'off' | 'chromium',
}))

vi.mock('../config.js', () => ({
  config: {
    get databaseFile() {
      return '/tmp/pp-test/produktivpro.sqlite'
    },
    get backupDir() {
      return backupDir
    },
    get pdfEngine() {
      return state.pdfEngine
    },
    pdfEngineReason: 'Nem található Chromium',
  },
}))

vi.mock('../version.js', () => ({ APP_VERSION: '4.0.0-dev' }))

vi.mock('../db/connection.js', () => ({
  getSqlite: () => ({
    pragma: (q: string) => (q === 'quick_check' ? [{ quick_check: state.quickCheck }] : []),
    prepare: () => ({ get: () => ({ c: state.adminCount }) }),
  }),
}))

vi.mock('../db/migrate.js', () => ({ getMigrationStatus: () => state.migrations }))

const { healthRoutes } = await import('./health.js')

async function buildTestApp() {
  const app = Fastify({ logger: false })
  await app.register(healthRoutes, { prefix: '/api/v1' })
  await app.ready()
  return app
}

afterEach(() => {
  state.quickCheck = 'ok'
  state.adminCount = 1
  state.migrations = { applied: 29, pending: [], orphanFiles: [], missingFiles: [] }
  state.pdfEngine = 'off'
})

describe('GET /api/v1/health', () => {
  it('statikus élet-jel a verzióval', async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.status).toBe('ok')
    expect(body.version).toBe('4.0.0-dev')
    expect(typeof body.time).toBe('string')
    await app.close()
  })
})

describe('GET /api/v1/ready', () => {
  it('egészséges esetben 200, a terv szerinti checks alakkal — a hiányzó PDF-motor nem degradál', async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(200)

    const body = res.json()
    expect(body.status).toBe('ok')
    expect(Object.keys(body.checks)).toEqual(['db', 'migrations', 'admin', 'backupDir', 'pdf'])
    expect(body.checks.db).toEqual({
      ok: true,
      file: '/tmp/pp-test/produktivpro.sqlite',
      quickCheck: 'ok',
    })
    expect(body.checks.migrations).toEqual({ ok: true, applied: 29, pending: [], orphanFiles: [] })
    expect(body.checks.admin).toEqual({ ok: true, count: 1 })
    expect(body.checks.backupDir).toEqual({ ok: true, writable: true, lastBackup: null })
    expect(body.checks.pdf).toEqual({ ok: false, engine: 'off', reason: 'Nem található Chromium' })
    await app.close()
  })

  it('migrációs drift esetén 503 degraded', async () => {
    state.migrations = {
      applied: 26,
      pending: ['0027_tools.sql'],
      orphanFiles: ['0099_kezzel_bemasolt.sql'],
      missingFiles: [],
    }
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(503)
    const body = res.json()
    expect(body.status).toBe('degraded')
    expect(body.checks.migrations.ok).toBe(false)
    expect(body.checks.migrations.pending).toEqual(['0027_tools.sql'])
    await app.close()
  })

  it('hiányzó admin esetén 503 degraded', async () => {
    state.adminCount = 0
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(503)
    expect(res.json().checks.admin).toEqual({ ok: false, count: 0 })
    await app.close()
  })

  it('sérült adatbázis esetén 503 degraded', async () => {
    state.quickCheck = '*** in database main ***'
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(503)
    expect(res.json().checks.db.ok).toBe(false)
    await app.close()
  })
})
