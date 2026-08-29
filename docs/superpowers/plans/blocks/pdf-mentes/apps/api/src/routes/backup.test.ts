import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import { describe, expect, it, vi } from 'vitest'

const backupDir = mkdtempSync(path.join(tmpdir(), 'pp-backup-route-'))
const existing = 'produktivpro_20260829_060000_auto.sqlite'
writeFileSync(path.join(backupDir, existing), 'SQLite format 3 \0')
// „Titok" a mentés-mappán KÍVÜL — ezt kellene a traversalnak elérnie.
const secretDir = mkdtempSync(path.join(tmpdir(), 'pp-secret-'))
writeFileSync(path.join(secretDir, 'titok.sqlite'), 'SOHA NEM MEHET KI')

vi.mock('../config.js', () => ({
  config: { backupDir, backupRetentionDays: 30 },
  localTimeIn: (_zone: string, at: Date) => at.toISOString().slice(0, 16),
}))

vi.mock('../db/connection.js', () => ({
  getSqlite: () => ({ backup: async (dest: string) => writeFileSync(dest, 'SQLite format 3 \0') }),
}))

// A szerep-ellenőrzés tárgya az auth-mag tesztje; itt admin-kérésként nézzük.
vi.mock('../lib/authGuards.js', () => ({
  requireRole: () => async () => {},
}))

const { registerErrorHandler } = await import('../lib/errorHandler.js')
const { backupRoutes } = await import('./backup.js')

async function buildTestApp() {
  const app = Fastify({ logger: false })
  registerErrorHandler(app)
  await app.register(backupRoutes, { prefix: '/api/v1' })
  await app.ready()
  return app
}

describe('GET /api/v1/backup/download/:filename', () => {
  it('kiszolgálja a létező mentést', async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: `/api/v1/backup/download/${existing}` })

    expect(res.statusCode).toBe(200)
    expect(res.headers['content-disposition']).toContain(existing)
    expect(res.body).toContain('SQLite format 3')
    await app.close()
  })

  it("ELUTASÍTJA a '../' tartalmú nevet — kódolva is", async () => {
    const app = await buildTestApp()
    const traversals = [
      '..%2F..%2Fetc%2Fpasswd',
      `..%2F${path.basename(secretDir)}%2Ftitok.sqlite`,
      '....%2F%2Ftitok.sqlite',
      '%2Fetc%2Fpasswd',
    ]

    for (const attempt of traversals) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/backup/download/${attempt}` })
      expect(res.statusCode).toBe(400)
      const body = res.json() as { error: { code: string; fields?: Record<string, string> } }
      expect(body.error.code).toBe('VALIDATION')
      expect(body.error.fields?.filename).toBeTruthy()
      // A titok tartalma SEHOL nem szivárog ki.
      expect(res.body).not.toContain('SOHA NEM MEHET KI')
    }
    await app.close()
  })

  it('a mintára nem illeszkedő nevet is elutasítja (nem csak a traversalt)', async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/backup/download/produktivpro.sqlite' })
    expect(res.statusCode).toBe(400)
    await app.close()
  })

  it('a mintára illeszkedő, de nem létező névre 404', async () => {
    const app = await buildTestApp()
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/backup/download/produktivpro_20200101_000000_kezi.sqlite',
    })
    expect(res.statusCode).toBe(404)
    expect((res.json() as { error: { code: string } }).error.code).toBe('NOT_FOUND')
    await app.close()
  })
})

describe('a mentés-végpontok többi művelete', () => {
  it('a lista a mentés-mappából dolgozik, legfrissebb elöl', async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/backup/list' })

    expect(res.statusCode).toBe(200)
    const body = res.json() as { items: Array<{ filename: string; label: string }>; total: number }
    expect(body.total).toBe(body.items.length)
    expect(body.items.some((item) => item.filename === existing)).toBe(true)
    await app.close()
  })

  it("az azonnali mentés 'kezi' címkét kap, tehát a takarítás nem törli", async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: 'POST', url: '/api/v1/backup/run' })

    expect(res.statusCode).toBe(200)
    const body = res.json() as { filename: string; label: string; sizeBytes: number }
    expect(body.label).toBe('kezi')
    expect(body.filename).toMatch(/^produktivpro_\d{8}_\d{6}(?:-\d+)?_kezi\.sqlite$/)
    expect(body.sizeBytes).toBeGreaterThan(0)
    await app.close()
  })
})
