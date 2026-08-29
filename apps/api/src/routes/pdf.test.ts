import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'

const workDir = mkdtempSync(path.join(tmpdir(), 'pp-pdf-'))
/** Közönséges FÁJL — az alá eső archívum-mappa létrehozása ENOTDIR-rel bukik. */
const blocker = path.join(workDir, 'blokkolo')
writeFileSync(blocker, 'nem mappa')

const state = vi.hoisted(() => ({
  pdfEngine: 'chromium' as 'chromium' | 'off',
  pdfChromiumPath: '/hamis/chrome' as string | null,
  pdfArchiveDir: null as string | null,
}))

vi.mock('../config.js', () => ({
  config: {
    get pdfEngine() {
      return state.pdfEngine
    },
    get pdfChromiumPath() {
      return state.pdfChromiumPath
    },
    get pdfArchiveDir() {
      return state.pdfArchiveDir
    },
    degraded: { pdf: 'Nem található Chromium (PDF_ENGINE=auto → off)' },
  },
}))

// A guard viselkedése itt nem tárgy: a route-ot hitelesített kérésként nézzük.
vi.mock('../lib/authGuards.js', () => ({
  requireAuth: async () => {},
}))

vi.mock('puppeteer-core', () => ({
  default: {
    launch: async () => ({
      newPage: async () => ({
        emulateMediaType: async () => {},
        setContent: async () => {},
        // '%PDF' fejléc — ennyi elég, hogy a bájtok útját követni tudjuk.
        pdf: async () => new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      }),
      close: async () => {},
    }),
  },
}))

const { registerErrorHandler } = await import('../lib/errorHandler.js')
const { pdfRoutes, safePdfFilename } = await import('./pdf.js')

async function buildTestApp() {
  const app = Fastify({ logger: false })
  registerErrorHandler(app)
  await app.register(pdfRoutes, { prefix: '/api/v1' })
  await app.ready()
  return app
}

afterEach(() => {
  state.pdfEngine = 'chromium'
  state.pdfChromiumPath = '/hamis/chrome'
  state.pdfArchiveDir = null
})

describe('POST /api/v1/generate-pdf', () => {
  it("'off' módban 503-at ad a TELEPÍTŐ PARANCCSAL — nem ENOENT-500-at", async () => {
    state.pdfEngine = 'off'
    state.pdfChromiumPath = null
    const app = await buildTestApp()

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/generate-pdf',
      payload: { html: '<h1>Szia</h1>', filename: 'teszt.pdf' },
    })

    expect(res.statusCode).toBe(503)
    const body = res.json() as { error: { code: string; message: string; requestId: string } }
    expect(body.error.code).toBe('UNAVAILABLE')
    expect(body.error.message).toBe(
      'PDF-motor nincs beállítva ezen a gépen. Telepítés: npx @puppeteer/browsers install chrome@stable',
    )
    expect(body.error.requestId).toBeTruthy()
    await app.close()
  })

  it('az archiválás hibája NEM buktatja el a választ, de bekerül a warnings-ba', async () => {
    // Egy közönséges fájl ALÁ mutat: a mkdir garantáltan elszáll.
    state.pdfArchiveDir = path.join(blocker, 'archivum')
    const app = await buildTestApp()

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/generate-pdf',
      payload: { html: '<h1>Szia</h1>', filename: 'szallitolevel.pdf' },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json() as {
      filename: string
      sizeBytes: number
      pdfBase64: string
      warnings: string[]
    }
    // A PDF attól még visszament.
    expect(body.filename).toBe('szallitolevel.pdf')
    expect(Buffer.from(body.pdfBase64, 'base64').toString('latin1')).toBe('%PDF')
    expect(body.sizeBytes).toBe(4)
    // …de az archiválás hibája nem néma.
    expect(body.warnings).toHaveLength(1)
    expect(body.warnings[0]).toContain('Az archiválás sikertelen:')
    await app.close()
  })

  it('sikeres archiválásnál üres a warnings', async () => {
    state.pdfArchiveDir = path.join(workDir, 'archivum-ok')
    const app = await buildTestApp()

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/generate-pdf',
      payload: { html: '<h1>Szia</h1>', filename: 'cimke.pdf' },
    })

    expect(res.statusCode).toBe(200)
    expect((res.json() as { warnings: string[] }).warnings).toEqual([])
    await app.close()
  })

  it('a fájlnévről leválik az útvonal, és mindig .pdf lesz belőle', async () => {
    const app = await buildTestApp()
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/generate-pdf',
      payload: { html: '<p>x</p>', filename: '../../etc/passwd' },
    })

    expect(res.statusCode).toBe(200)
    expect((res.json() as { filename: string }).filename).toBe('passwd.pdf')
    await app.close()
  })

  it('hiányzó html → 400 mezőnkénti hibával', async () => {
    const app = await buildTestApp()
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/generate-pdf',
      payload: { filename: 'x.pdf' },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json() as { error: { code: string; fields?: Record<string, string> } }
    expect(body.error.code).toBe('VALIDATION')
    expect(body.error.fields?.html).toBeTruthy()
    await app.close()
  })
})

describe('safePdfFilename', () => {
  it('leválasztja az útvonalat, szűri a karaktereket, .pdf-re végződik', () => {
    expect(safePdfFilename('../../etc/passwd')).toBe('passwd.pdf')
    expect(safePdfFilename('/abs/út/SZL-0001.pdf')).toBe('SZL-0001.pdf')
    expect(safePdfFilename('árvíz;tűrő*tükör')).toBe('_rv_z_t_r__t_k_r.pdf')
    expect(safePdfFilename('.rejtett')).toBe('rejtett.pdf')
    expect(safePdfFilename('   ')).toBe('dokumentum.pdf')
  })
})
