/**
 * A frissítés-végpontok tesztje. Nem a szerep-ellenőrzés a tárgya (az az
 * auth-mag tesztje, ld. backup.test.ts fejlécét), hanem az a két dolog, ami
 * itt CSENDBEN tud eltörni:
 *
 *   1. az állapotfájl értelmezése (az `=` a commit-üzenetben, több commit-sor),
 *   2. az avulási szabály — a `frissit` állapotnak TÖBB idő kell, mert utána
 *      jön a 3–6 perces építés, ami alatt a fájl nem íródik újra.
 */
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const dataDir = mkdtempSync(path.join(tmpdir(), 'pp-frissites-'))
const frissDir = path.join(dataDir, 'frissites')

vi.mock('../config.js', () => ({ config: { dataDir } }))
vi.mock('../lib/authGuards.js', () => ({ requireRole: () => async () => {} }))
vi.mock('../lib/auditService.js', () => ({
  recordAudit: vi.fn(),
  auditActorFrom: () => ({ userId: 'u1', userName: 'Teszt', requestId: null }),
}))

const { registerErrorHandler } = await import('../lib/errorHandler.js')
const { frissitesRoutes, olvasFrissitesAllapot } = await import('./frissites.js')
const { APP_VERSION } = await import('../version.js')

const FUT = 'f9d76b7' + '0'.repeat(33)
const UJ = 'a1b2c3d' + '1'.repeat(33)

function allapotIr(tartalom: string): void {
  mkdirSync(frissDir, { recursive: true })
  writeFileSync(path.join(frissDir, 'allapot.txt'), tartalom, 'utf8')
}

async function buildTestApp() {
  const app = Fastify({ logger: false })
  registerErrorHandler(app)
  await app.register(frissitesRoutes, { prefix: '/api/v1' })
  await app.ready()
  return app
}

beforeEach(() => {
  rmSync(frissDir, { recursive: true, force: true })
})

describe('olvasFrissitesAllapot', () => {
  it('fájl nélkül „nincs-figyelo", nem hiba — a futó verziót ekkor is tudjuk', () => {
    const a = olvasFrissitesAllapot()
    expect(a.allapot).toBe('nincs-figyelo')
    expect(a.fut).toEqual({ verzio: APP_VERSION, commit: null })
    expect(a.ujCommitok).toEqual([])
  })

  it('az `=` a commit-üzenetben NEM vágja el az üzenetet, és több commit-sor listát ad', () => {
    allapotIr(
      [
        'ellenorizve=2026-12-08T10:00:00Z',
        'allapot=keszen',
        'agy=v4-vaz',
        `fut_commit=${FUT}`,
        'elerheto_verzio=4.50.0',
        `elerheto_commit=${UJ}`,
        'commit=a1b2c3d rendelés: bruttó súly = anyagigény + raklap',
        'commit=b2c3d4e jelenlét: éjszakai pótlék',
        '',
      ].join('\n'),
    )

    const a = olvasFrissitesAllapot(Date.parse('2026-12-08T10:00:30Z'))
    expect(a.allapot).toBe('keszen')
    // A futó verzió NEM a fájlból jön, hanem a válaszoló folyamatból.
    expect(a.fut).toEqual({ verzio: APP_VERSION, commit: FUT })
    expect(a.elerheto).toEqual({ verzio: '4.50.0', commit: UJ })
    expect(a.ujCommitok).toEqual([
      { sha: 'a1b2c3d', uzenet: 'rendelés: bruttó súly = anyagigény + raklap' },
      { sha: 'b2c3d4e', uzenet: 'jelenlét: éjszakai pótlék' },
    ])
  })

  it('a `frissit` 10 perc után is `frissit` (közben épít), a `keszen` viszont már „nincs-figyelo"', () => {
    const ir = (allapot: string) =>
      allapotIr(`ellenorizve=2026-12-08T10:00:00Z\nallapot=${allapot}\n`)
    const tizPerccelKesobb = Date.parse('2026-12-08T10:10:00Z')

    ir('frissit')
    expect(olvasFrissitesAllapot(tizPerccelKesobb).allapot).toBe('frissit')

    ir('keszen')
    expect(olvasFrissitesAllapot(tizPerccelKesobb).allapot).toBe('nincs-figyelo')

    // A 30 perces ceiling: ennyi után egy építés tényleg nem fut már.
    ir('frissit')
    expect(olvasFrissitesAllapot(Date.parse('2026-12-08T10:31:00Z')).allapot).toBe('nincs-figyelo')
  })

  it('üres jelölő (első gombos frissítés előtt) → a futó commit `null`, nem üres szöveg', () => {
    allapotIr('ellenorizve=2026-12-08T10:00:00Z\nallapot=keszen\nfut_commit=\n')
    expect(olvasFrissitesAllapot(Date.parse('2026-12-08T10:00:10Z')).fut.commit).toBeNull()
  })

  it('az ismeretlen állapot-szó `hiba`, nem „jónak látszó" válasz', () => {
    allapotIr('ellenorizve=2026-12-08T10:00:00Z\nallapot=valami-uj\n')
    expect(olvasFrissitesAllapot(Date.parse('2026-12-08T10:00:10Z')).allapot).toBe('hiba')
  })
})

describe('POST /api/v1/frissites', () => {
  it('ELUTASÍTJA a nem SHA alakú bemenetet — a kérelem-fájl nem jön létre', async () => {
    allapotIr('ellenorizve=2026-12-08T10:00:00Z\nallapot=keszen\n')
    const app = await buildTestApp()

    for (const commit of ['abc', 'g123456', 'a1b2c3d; rm -rf /', '../../etc/passwd', '']) {
      const res = await app.inject({ method: 'POST', url: '/api/v1/frissites', payload: { commit } })
      expect(res.statusCode).toBe(400)
      expect((res.json() as { error: { code: string } }).error.code).toBe('VALIDATION')
    }
    expect(existsSync(path.join(frissDir, 'kerelem'))).toBe(false)
    await app.close()
  })

  it('409, ha már fut egy frissítés — nem indul második építés', async () => {
    allapotIr('ellenorizve=2026-12-08T10:00:00Z\nallapot=frissit\n')
    vi.setSystemTime(Date.parse('2026-12-08T10:01:00Z'))
    const app = await buildTestApp()

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/frissites',
      payload: { commit: 'a1b2c3d' },
    })
    expect(res.statusCode).toBe(409)
    expect(existsSync(path.join(frissDir, 'kerelem'))).toBe(false)
    await app.close()
    vi.useRealTimers()
  })

  it('409, ha a figyelő nem fut — a gomb nem tesz le fájlt a semmibe', async () => {
    const app = await buildTestApp()
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/frissites',
      payload: { commit: 'a1b2c3d' },
    })
    expect(res.statusCode).toBe(409)
    await app.close()
  })

  it('jó SHA-ra leteszi a kérelem-fájlt', async () => {
    allapotIr('ellenorizve=2026-12-08T10:00:00Z\nallapot=keszen\n')
    vi.setSystemTime(Date.parse('2026-12-08T10:00:20Z'))
    const app = await buildTestApp()

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/frissites',
      payload: { commit: 'a1b2c3d' },
    })
    expect(res.statusCode).toBe(200)
    expect(readFileSync(path.join(frissDir, 'kerelem'), 'utf8')).toBe('a1b2c3d\n')
    await app.close()
    vi.useRealTimers()
  })
})
