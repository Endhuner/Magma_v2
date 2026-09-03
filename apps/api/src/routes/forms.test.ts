/**
 * /api/v1/forms — a MOHU szállítólevél és az Intermetal nyilatkozat kitöltése
 * az EREDETI hivatalos fájlokra (62. döntés, 10. terv 8. feladat).
 *
 * A teszt a VALÓDI sablonfájlokat tölti be (`apps/api/assets/forms/`) — épp az
 * a lényeg, hogy a cella-térkép és a koordináták az eredetihez illeszkedjenek.
 * A MOHU-nál ezért a kimenetet ExcelJS-szel VISSZAOLVASSUK: a cellák értéke a
 * bizonyíték, nem a válasz mérete.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import type { FastifyInstance } from 'fastify'
import { getSqlite } from '../db/connection.js'
import { buildTestApp, sessionCookies } from '../test/helpers.js'

let app: FastifyInstance
let admin: Record<string, string>
let operator: Record<string, string>

/** Hány kitöltés-rekord van az adott típusból. */
function filledFormCount(type: string): number {
  const row = getSqlite()
    .prepare('select count(*) as n from filled_forms where form_type = ?')
    .get(type) as { n: number }
  return row.n
}

/** A kitöltött munkafüzet visszaolvasva — a cellák a bizonyíték. */
async function readXlsx(payload: Buffer): Promise<ExcelJS.Worksheet> {
  const wb = new ExcelJS.Workbook()
  // A `load` az ExcelJS típusai szerint `Buffer`-t vár, de valójában bármilyen
  // ArrayBuffer-nézetet elfogad — a Node 22 Buffer-generikusa miatt kell a híd.
  await wb.xlsx.load(payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.length) as ArrayBuffer)
  const ws = wb.getWorksheet('Szállítólevél')
  if (!ws) throw new Error('A kimenetből hiányzik a „Szállítólevél" munkalap.')
  return ws
}

beforeEach(async () => {
  app = await buildTestApp({ auth: true })
  admin = sessionCookies(app, 'admin')
  operator = sessionCookies(app, 'operator')
})

describe('POST /api/v1/forms/mohu', () => {
  it('kitöltött xlsx-et ad vissza (content-type + attachment), és filled_forms sor születik audittal', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/forms/mohu',
      cookies: admin,
      payload: {
        date: '2026-09-03',
        transportMode: 'Begyűjtés',
        vehiclePlate: 'ABC-123',
        trailerPlate: 'XYZ-987',
        orderNumber: 'MR-42',
        netQuantity: '1250',
        wasteName: 'Vas és acél',
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('spreadsheetml')
    expect(res.headers['content-disposition']).toContain('MOHU_szallitolevel_2026-09-03.xlsx')

    const ws = await readXlsx(res.rawPayload)
    // A dátum UTC dél — a cella Date-et tart, a nap nem csúszhat el.
    expect((ws.getCell('C5').value as Date).toISOString()).toBe('2026-09-03T12:00:00.000Z')
    expect(ws.getCell('C33').value).toBe('MR-42')
    expect(ws.getCell('N23').value).toBe('ABC-123')
    expect(ws.getCell('N24').value).toBe('XYZ-987')
    expect(ws.getCell('T33').value).toBe(1250)
    expect(ws.getCell('J33').value).toBe('Vas és acél')
    expect(String(ws.getCell('H27').value)).toContain('☒ Begyűjtés')
    expect(String(ws.getCell('H27').value)).toContain('☐ Áttárolás')

    expect(filledFormCount('mohu')).toBe(1)
    const audit = getSqlite()
      .prepare("select count(*) as n from audit_log where entity_type = 'filledForm' and action = 'create'")
      .get() as { n: number }
    expect(audit.n).toBe(1)
  })

  it('a HAK-kód és a specifikáció a megnevezéshez igazodik: listás névre kitöltve, ismeretlenre ÜRES', async () => {
    // A nyomtatvány saját VLOOKUP-jai a „Specifikáció segédlet" lap pontos
    // feliratait keresik. Ha csak a J33-at írnánk át, a sablonból ÖRÖKÖLT
    // gyorsítótárazott HAK-kód ottmaradna — a leadott papíron a megnevezés és
    // a kód ELLENTMONDANA egymásnak.
    const listas = await app.inject({
      method: 'POST',
      url: '/api/v1/forms/mohu',
      cookies: admin,
      payload: {
        date: '2026-09-03',
        transportMode: 'Begyűjtés',
        wasteName: 'Papír hulladék hullámkarton ömlesztett intézményi',
      },
    })
    const wsListas = await readXlsx(listas.rawPayload)
    expect(wsListas.getCell('D33').value).toBe('15 01 01')
    expect(wsListas.getCell('G33').value).toBe('Papír és karton csomagolás hulladéka (EPR)')

    const ismeretlen = await app.inject({
      method: 'POST',
      url: '/api/v1/forms/mohu',
      cookies: admin,
      payload: {
        date: '2026-09-03',
        transportMode: 'Begyűjtés',
        wasteName: 'Vas és acél hulladék',
      },
    })
    const wsIsmeretlen = await readXlsx(ismeretlen.rawPayload)
    expect(wsIsmeretlen.getCell('J33').value).toBe('Vas és acél hulladék')
    expect(wsIsmeretlen.getCell('D33').value).toBe('')
    expect(wsIsmeretlen.getCell('G33').value).toBe('')
  })

  it('a szállítás módja kötelező és zárt lista; ismeretlen érték → 400 fields.transportMode', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/forms/mohu',
      cookies: admin,
      payload: { date: '2026-09-03', transportMode: 'Szállítás' },
    })
    expect(res.statusCode).toBe(400)
    const boritek = res.json() as { error: { fields?: Record<string, string> } }
    expect(boritek.error.fields).toHaveProperty('transportMode')
    expect(filledFormCount('mohu')).toBe(0)
  })
})

describe('POST /api/v1/forms/intermetal', () => {
  it('PDF-et ad vissza a kiválasztott kategóriával, és rekordot ír', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/forms/intermetal',
      cookies: admin,
      payload: {
        docNumber: 'SZL0023',
        signerName: 'Kovács Béla',
        date: '2026-09-03',
        category: 'Csomagolási hulladék',
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('application/pdf')
    expect(res.headers['content-disposition']).toContain('Intermetal_nyilatkozat_2026-09-03.pdf')
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-')
    expect(filledFormCount('intermetal')).toBe(1)
  })

  it('a betűkészlet által nem ábrázolható karakter → 400 a MEZŐ nevével, nem 500', async () => {
    // A pdf-lib szabvány betűkészlete (WinAnsi) a horvát Ć-t, a lengyel ł-t
    // vagy egy emojit nem tudja kódolni — eddig ez nyers 500-at adott.
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/forms/intermetal',
      cookies: admin,
      payload: { signerName: 'Ćurić Ivan', category: 'Csomagolási hulladék' },
    })
    expect(res.statusCode).toBe(400)
    const boritek = res.json() as { error: { fields?: Record<string, string> } }
    expect(boritek.error.fields).toHaveProperty('signerName')
    expect(boritek.error.fields?.signerName).toContain('Ć')
    expect(filledFormCount('intermetal')).toBe(0)
  })

  it('ismeretlen kategória → 400 fields.category, rekord nem születik', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/forms/intermetal',
      cookies: admin,
      payload: { category: 'Nincs ilyen kategória' },
    })
    expect(res.statusCode).toBe(400)
    const boritek = res.json() as { error: { fields?: Record<string, string> } }
    expect(boritek.error.fields).toHaveProperty('category')
    expect(filledFormCount('intermetal')).toBe(0)
  })
})

describe('jogosultság: a kitöltés pdf-document:write', () => {
  it('operátor (alapértékekkel) → 403 mindkét űrlapon, rekord nem születik', async () => {
    const mohu = await app.inject({
      method: 'POST',
      url: '/api/v1/forms/mohu',
      cookies: operator,
      payload: { date: '2026-09-03', transportMode: 'Begyűjtés' },
    })
    expect(mohu.statusCode).toBe(403)

    const inter = await app.inject({
      method: 'POST',
      url: '/api/v1/forms/intermetal',
      cookies: operator,
      payload: { category: 'Csomagolási hulladék' },
    })
    expect(inter.statusCode).toBe(403)
    expect(filledFormCount('mohu') + filledFormCount('intermetal')).toBe(0)
  })
})

describe('/api/v1/filled-forms — a történet a gyárral, pdf-document jog alatt', () => {
  it('lista/olvasás/törlés megy, a data JSON-ként jön vissza; szerkesztés nincs', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/v1/forms/mohu',
      cookies: admin,
      payload: { date: '2026-09-03', transportMode: 'Áttárolás', vehiclePlate: 'ABC-123' },
    })

    const lista = await app.inject({ method: 'GET', url: '/api/v1/filled-forms', cookies: admin })
    expect(lista.statusCode).toBe(200)
    const { items, total } = lista.json() as { items: Record<string, unknown>[]; total: number }
    expect(total).toBe(1)
    expect(items[0]?.formType).toBe('mohu')
    expect(items[0]?.title).toBe('MOHU_szallitolevel_2026-09-03.xlsx')
    // A `data` JSON-ként (objektumként) jön vissza, nem nyers stringként.
    expect((items[0]?.data as Record<string, unknown>).vehiclePlate).toBe('ABC-123')

    const id = String(items[0]?.id)
    const egy = await app.inject({ method: 'GET', url: `/api/v1/filled-forms/${id}`, cookies: admin })
    expect(egy.statusCode).toBe(200)

    const torles = await app.inject({
      method: 'DELETE',
      url: `/api/v1/filled-forms/${id}`,
      cookies: admin,
    })
    expect(torles.statusCode).toBe(204)
    const trash = getSqlite()
      .prepare("select count(*) as n from trash where entity_type = 'filledForm'")
      .get() as { n: number }
    expect(trash.n).toBe(1)
  })

  it('megtekintő (pdf-document: none) a listát sem látja → 403', async () => {
    const viewer = sessionCookies(app, 'viewer')
    const res = await app.inject({ method: 'GET', url: '/api/v1/filled-forms', cookies: viewer })
    expect(res.statusCode).toBe(403)
  })
})
