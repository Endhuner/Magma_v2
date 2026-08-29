import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'

const backupDir = mkdtempSync(path.join(tmpdir(), 'pp-ready-'))

// `inspectMigrations()` valós alakja `applied: string[]` (alkalmazott tagek
// listája, nem darabszám) — a checkMigrations() ebből számol .length-tel.
const state = vi.hoisted(() => ({
  quickCheck: 'ok' as string,
  adminCount: 1,
  migrations: {
    applied: Array.from({ length: 29 }, (_, i) => `000${i}_migracio`),
    pending: [] as string[],
    orphanFiles: [] as string[],
    missingFiles: [] as string[],
  },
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
    // 3. döntés: nincs `pdfEngineReason` mező — az ok a `degraded.pdf`-ből jön.
    degraded: { pdf: 'Nem található Chromium' },
  },
}))

vi.mock('../version.js', () => ({ APP_VERSION: '4.0.0-dev' }))

vi.mock('../db/connection.js', () => ({
  getSqlite: () => ({
    pragma: (q: string) => (q === 'quick_check' ? [{ quick_check: state.quickCheck }] : []),
    prepare: () => ({ get: () => ({ c: state.adminCount }) }),
  }),
}))

// 5. döntés: a migrációs mag `inspectMigrations(sqlite, dir?)`-t exportál,
// a `getMigrationStatus` név nem született meg.
vi.mock('../db/migrate.js', () => ({ inspectMigrations: () => state.migrations }))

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
  state.migrations = {
    applied: Array.from({ length: 29 }, (_, i) => `000${i}_migracio`),
    pending: [],
    orphanFiles: [],
    missingFiles: [],
  }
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
  // 8. döntés: a hiányzó PDF-motor DEGRADÁL — a feladatfájl eredeti mintája
  // ("a hiányzó PDF-motor nem degradál", 200-at várva) a spec hibás
  // minta-JSON-jára épült; a prózai szabály nyer (ld. task-11.md 2. lépés és
  // 00-dontesek.md 8. döntés). Az alapállapot (state.pdfEngine === 'off')
  // ezért itt 503/degraded, nem 200/ok.
  it('minden más rendben, de nincs PDF-motor esetén 503 degraded, a terv szerinti checks alakkal', async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(503)

    const body = res.json()
    expect(body.status).toBe('degraded')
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

  it('mikor a PDF-motor is elérhető, és minden más rendben, 200 ok', async () => {
    state.pdfEngine = 'chromium'
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.status).toBe('ok')
    expect(body.checks.pdf).toEqual({ ok: true, engine: 'chromium', reason: null })
    await app.close()
  })

  it('migrációs drift esetén 503 degraded', async () => {
    state.migrations = {
      applied: Array.from({ length: 26 }, (_, i) => `000${i}_migracio`),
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
