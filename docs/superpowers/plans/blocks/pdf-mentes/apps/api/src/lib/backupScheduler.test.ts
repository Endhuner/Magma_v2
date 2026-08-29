import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import type { FastifyBaseLogger } from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const backupDir = mkdtempSync(path.join(tmpdir(), 'pp-backup-'))

const state = vi.hoisted(() => ({
  sqliteBroken: true,
}))

vi.mock('../config.js', () => ({
  config: {
    backupDir,
    backupEnabled: true,
    backupCron: '0 6,18 * * *',
    backupRetentionDays: 30,
    timezone: 'Europe/Budapest',
  },
  localTimeIn: (_zone: string, at: Date) => at.toISOString().slice(0, 16),
}))

// A mentés az adatbázis-kapcsolaton keresztül megy: a hibás kapcsolat az
// egyetlen valósághű módja, hogy az ütemezett mentés elbukjon.
vi.mock('../db/connection.js', async () => {
  const { writeFileSync } = await import('node:fs')
  return {
    getSqlite: () => {
      if (state.sqliteBroken) throw new Error('[db] az adatbázis még nincs megnyitva')
      // A valódi `.backup()` fájlt ír — a `createBackup` `statSync`-je erre épül.
      return { backup: async (dest: string) => writeFileSync(dest, 'SQLite format 3 \0') }
    },
  }
})

const { backupHealth, resetBackupHealth } = await import('./backupService.js')
const {
  nextBackupRunAt,
  runScheduledBackup,
  startBackupScheduler,
  stopBackupScheduler,
} = await import('./backupScheduler.js')

/** Néma napló — a teszt az állapotot nézi, nem a sorokat. */
const log = { info: () => {}, warn: () => {}, error: () => {} } as unknown as FastifyBaseLogger

/**
 * A `/ready` `backupDir` blokkja pontosan úgy összefűzve, ahogy a health-route
 * teszi: az indulási önteszt írhatóság-mérése + a mentés-egészség.
 */
function readyBackupCheck() {
  // A `runSelfTest().backupDir` alakja (itt a mappa írható).
  const self = { ok: true, path: backupDir, writable: true, reason: undefined as string | undefined }
  const health = backupHealth()
  return {
    ...self,
    ...health,
    ok: self.ok && health.ok,
    reason: self.reason ?? health.reason,
  }
}

async function buildReadyApp() {
  const app = Fastify({ logger: false })
  app.get('/api/v1/ready', async (_req, reply) => {
    const checks = { backupDir: readyBackupCheck() }
    const degraded = !checks.backupDir.ok
    reply.status(degraded ? 503 : 200)
    return { status: degraded ? 'degraded' : 'ok', checks }
  })
  await app.ready()
  return app
}

beforeEach(() => {
  resetBackupHealth()
  stopBackupScheduler()
  state.sqliteBroken = true
})

describe('két egymást követő sikertelen mentés degradálja a /ready-t', () => {
  it('egy hiba után még ok, kettő után 503', async () => {
    const app = await buildReadyApp()

    // Kiinduló állapot: nincs hiba.
    expect((await app.inject({ method: 'GET', url: '/api/v1/ready' })).statusCode).toBe(200)

    // Első hiba: még nem degradál — egy elszálló mentés lehet pillanatnyi zavar.
    await runScheduledBackup(log)
    const first = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(first.statusCode).toBe(200)
    expect(
      (first.json() as { checks: { backupDir: { consecutiveFailures: number } } }).checks.backupDir
        .consecutiveFailures,
    ).toBe(1)

    // Második hiba: innentől degraded — a UI rendszer-sávja pirosra vált.
    await runScheduledBackup(log)
    const second = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(second.statusCode).toBe(503)
    const body = second.json() as {
      status: string
      checks: { backupDir: { ok: boolean; writable: boolean; reason?: string } }
    }
    expect(body.status).toBe('degraded')
    expect(body.checks.backupDir.ok).toBe(false)
    // A mappa írható — a degradálás oka KIMONDOTTAN a mentés-hiba.
    expect(body.checks.backupDir.writable).toBe(true)
    expect(body.checks.backupDir.reason).toContain('egymást követő sikertelen mentés')

    await app.close()
  })

  it('egy sikeres mentés nullázza a számlálót', async () => {
    await runScheduledBackup(log)
    await runScheduledBackup(log)
    expect(backupHealth().ok).toBe(false)

    state.sqliteBroken = false
    await runScheduledBackup(log)

    const health = backupHealth()
    expect(health.ok).toBe(true)
    expect(health.consecutiveFailures).toBe(0)
    expect(health.lastBackup).not.toBeNull()
  })

  it('a sikertelen mentés nem dob — az ütemező életben marad', async () => {
    await expect(runScheduledBackup(log)).resolves.toBeUndefined()
  })
})

describe('az ütemező indítása', () => {
  it('kiszámolja és megjegyzi a KÖVETKEZŐ futás időpontját', () => {
    const lines: string[] = []
    const chatty = {
      info: (m: string) => lines.push(m),
      warn: () => {},
      error: () => {},
    } as unknown as FastifyBaseLogger

    startBackupScheduler(chatty)
    const next = nextBackupRunAt()
    expect(next).not.toBeNull()
    expect(next!.getTime()).toBeGreaterThan(Date.now())
    expect([6, 18]).toContain(next!.getHours())
    expect(lines.some((l) => l.startsWith('[backup] következő mentés:'))).toBe(true)

    // Idempotens: a második hívás nem tol el és nem duplikál.
    startBackupScheduler(chatty)
    expect(nextBackupRunAt()!.getTime()).toBe(next!.getTime())

    stopBackupScheduler()
    expect(nextBackupRunAt()).toBeNull()
  })
})
