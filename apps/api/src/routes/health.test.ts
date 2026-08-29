import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'

const backupDir = mkdtempSync(path.join(tmpdir(), 'pp-ready-'))
const dataDir = mkdtempSync(path.join(tmpdir(), 'pp-ready-data-'))

// A `runSelfTest()` az egyetlen mockolt határfelület (a coordinator 7.
// döntése): a route nem kérdezi le közvetlenül a db/migrate/admin/dataDir
// tényeket, csak ebből olvassa őket, és a saját `pdf` blokkját fűzi hozzá.
function healthySelfTest() {
  return {
    db: { ok: true, file: '/tmp/pp-test/produktivpro.sqlite', quickCheck: 'ok' },
    migrations: { ok: true, applied: 29, pending: [] as string[], orphanFiles: [] as string[], missingFiles: [] as string[] },
    admin: { ok: true, count: 1 },
    dataDir: { ok: true, path: dataDir, writable: true },
    backupDir: { ok: true, path: backupDir, writable: true },
  }
}

const state = vi.hoisted(() => ({
  selfTest: undefined as unknown,
  pdfEngine: 'off' as 'off' | 'chromium',
}))

vi.mock('../config.js', () => ({
  config: {
    get pdfEngine() {
      return state.pdfEngine
    },
    // 3. döntés: nincs `pdfEngineReason` mező — az ok a `degraded.pdf`-ből jön.
    degraded: { pdf: 'Nem található Chromium' },
    // A `backupHealth()` (36. döntés) a valódi backupService-ből jön, ennek
    // az egyetlen configfüggése a mappa — ugyanaz, amit az önteszt is lát.
    backupDir,
  },
}))

vi.mock('../version.js', () => ({ APP_VERSION: '4.0.0-dev' }))

vi.mock('../db/bootstrap.js', () => ({ runSelfTest: () => state.selfTest }))

// 36. döntés: a `checks.backupDir` a `runSelfTest()` írhatósága ÉS a valódi
// `backupHealth()` összefűzése — ez utóbbi NEM mock, mert pont az a tárgya,
// hogy két egymást követő sikertelen ütemezett mentés után a route degradál.
const { noteScheduledBackup, resetBackupHealth } = await import('../lib/backupService.js')
const { healthRoutes } = await import('./health.js')

async function buildTestApp() {
  const app = Fastify({ logger: false })
  await app.register(healthRoutes, { prefix: '/api/v1' })
  await app.ready()
  return app
}

afterEach(() => {
  state.selfTest = healthySelfTest()
  state.pdfEngine = 'off'
  resetBackupHealth()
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
  // 8. döntés: a hiányzó PDF-motor DEGRADÁL — az alapállapot (pdfEngine: 'off')
  // ezért itt 503/degraded, nem 200/ok.
  it('minden más rendben, de nincs PDF-motor esetén 503 degraded, a runSelfTest() + pdf alakkal', async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(503)

    const body = res.json()
    expect(body.status).toBe('degraded')
    expect(Object.keys(body.checks)).toEqual(['db', 'migrations', 'admin', 'dataDir', 'backupDir', 'pdf'])
    expect(body.checks.db).toEqual({ ok: true, file: '/tmp/pp-test/produktivpro.sqlite', quickCheck: 'ok' })
    expect(body.checks.migrations).toEqual({ ok: true, applied: 29, pending: [], orphanFiles: [], missingFiles: [] })
    expect(body.checks.admin).toEqual({ ok: true, count: 1 })
    expect(body.checks.dataDir).toEqual({ ok: true, path: dataDir, writable: true })
    expect(body.checks.backupDir).toEqual({
      ok: true,
      writable: true,
      lastBackup: null,
      consecutiveFailures: 0,
    })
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
    const selfTest = healthySelfTest()
    selfTest.migrations = {
      ok: false,
      applied: 26,
      pending: ['0027_tools.sql'],
      orphanFiles: ['0099_kezzel_bemasolt.sql'],
      missingFiles: [],
    }
    state.selfTest = selfTest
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
    const selfTest = healthySelfTest()
    selfTest.admin = { ok: false, count: 0 }
    state.selfTest = selfTest
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(503)
    expect(res.json().checks.admin).toEqual({ ok: false, count: 0 })
    await app.close()
  })

  it('sérült adatbázis esetén 503 degraded', async () => {
    const selfTest = healthySelfTest()
    selfTest.db = { ok: false, file: '/tmp/pp-test/produktivpro.sqlite', quickCheck: '*** in database main ***' }
    state.selfTest = selfTest
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(503)
    expect(res.json().checks.db.ok).toBe(false)
    await app.close()
  })

  it('nem írható adatmappa esetén 503 degraded', async () => {
    const selfTest = healthySelfTest()
    selfTest.dataDir = { ok: false, path: dataDir, writable: false }
    state.selfTest = selfTest
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(503)
    expect(res.json().checks.dataDir).toEqual({ ok: false, path: dataDir, writable: false })
    await app.close()
  })

  // 36. döntés: a `backupDir` blokk MÁSODIK forrása — a mentés-ütemező
  // egészsége. A mappa írható marad, a degradálást KIMONDOTTAN a mentés-hiba
  // okozza.
  describe('backupDir — az önteszt írhatósága ÉS a mentés-egészség összefűzve', () => {
    it('egy sikertelen ütemezett mentés után még ok, a számláló látszik', async () => {
      state.pdfEngine = 'chromium'
      noteScheduledBackup({ ok: false, error: 'lemez tele' })
      const app = await buildTestApp()
      const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
      expect(res.statusCode).toBe(200)
      expect(res.json().checks.backupDir).toEqual({
        ok: true,
        writable: true,
        lastBackup: null,
        consecutiveFailures: 1,
      })
      await app.close()
    })

    it('KÉT egymást követő sikertelen ütemezett mentés után 503 degraded', async () => {
      state.pdfEngine = 'chromium'
      noteScheduledBackup({ ok: false, error: 'lemez tele' })
      noteScheduledBackup({ ok: false, error: 'lemez tele' })
      const app = await buildTestApp()
      const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
      expect(res.statusCode).toBe(503)
      const body = res.json()
      expect(body.status).toBe('degraded')
      expect(body.checks.backupDir.ok).toBe(false)
      // A mappa írható — a degradálás oka KIMONDOTTAN a mentés-hiba.
      expect(body.checks.backupDir.writable).toBe(true)
      expect(body.checks.backupDir.consecutiveFailures).toBe(2)
      await app.close()
    })
  })
})
