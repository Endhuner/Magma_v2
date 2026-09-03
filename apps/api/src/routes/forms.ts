/**
 * `/api/v1/forms` — a két hivatalos nyomtatvány kitöltése az EREDETI fájlokra
 * (62. döntés, 10. terv 8. feladat).
 *
 *  - MOHU gyűjtőhelyi szállítólevél: az eredeti xlsx változó celláiba írunk
 *    (ExcelJS) — minden formázás, képlet, összevont cella és a „Specifikáció
 *    segédlet" munkalap megmarad.
 *  - Intermetal fémleadó nyilatkozat: az eredeti PDF FÖLÉ rajzolunk (pdf-lib) —
 *    a nyomtatványban nincs kitölthető űrlapmező, ezért koordinátás ráírás.
 *
 * A cella-térkép és a koordináták a v3 `src/lib/formFill.ts`-éből jönnek, ott az
 * eredeti fájlokból kimérve. NEM újraszámoltuk őket; ha valami elcsúszik,
 * egyetlen helyen (itt és a `formCatalog.ts`-ben) hangolható.
 *
 * MIÉRT A SZERVEREN (a v3-ban kliens-oldali volt): (1) a sablonfájl nem publikus
 * asset, (2) a kitöltés-rekord mentése és a fájl visszaadása így EGY kézben van
 * — az `attendanceExport.ts` bináris-válasz mintája szerint.
 *
 * JOG: `pdf-document: write` — a kitöltés rekordot ír. A történet-CRUD ugyanez
 * alatt fut (`permissionResource`), mert az űrlap a dokumentum-ág része, nem
 * önálló erőforrás.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import ExcelJS from 'exceljs'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { z } from 'zod'
import {
  filledFormInsertSchema,
  INTERMETAL_CATEGORIES,
  INTERMETAL_CATEGORY_LABELS,
  MOHU_TRANSPORT_MODES,
} from '@produktivpro/contracts'
import { getSqlite } from '../db/connection.js'
import { auditActorFrom, recordAudit } from '../lib/auditService.js'
import { requireAuth } from '../lib/authGuards.js'
import { ValidationError } from '../lib/errors.js'
import { registerCrudRoutes } from '../lib/crudFactory.js'
import { filledForms } from '../db/schema.js'
import { requirePermission } from '../lib/permissions.js'
import { broadcast } from '../lib/sseBroadcaster.js'

/**
 * A hivatalos sablonfájlok mappája.
 *
 * ELTÉRÉS a tervtől (`config.repoRoot`): a saját fájlhelyünkből számoljuk, mert
 * (a) a teszt-segéd a `config.js`-t MOCKOLJA, tehát ott nem lenne `repoRoot`,
 * és (b) `src/routes` és `dist/routes` alól ugyanaz a `../../assets/forms`
 * mutat az `apps/api/assets/forms`-ra — a `migrationsDir` teszt-oldali
 * kettőzését (`helpers.ts`) így elkerüljük.
 */
const FORMS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/forms')

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** `YYYY-MM-DD` — a nyomtatványra kerülő dátum alakja. */
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Várt alak: ÉÉÉÉ-HH-NN')

const mohuSchema = z
  .object({
    date: isoDateSchema,
    transportMode: z.enum(MOHU_TRANSPORT_MODES),
    orderNumber: z.string().trim().max(100).default(''),
    vehiclePlate: z.string().trim().max(50).default(''),
    trailerPlate: z.string().trim().max(50).default(''),
    /** Nettó mennyiség (kg) — stringként jön, számként megy a cellába, ha az. */
    netQuantity: z.string().trim().max(50).default(''),
    wasteName: z.string().trim().max(200).default(''),
  })
  .strict()

const intermetalSchema = z
  .object({
    docNumber: z.string().trim().max(100).default(''),
    signerName: z.string().trim().max(100).default(''),
    date: z.union([isoDateSchema, z.literal('')]).default(''),
    category: z.enum(INTERMETAL_CATEGORY_LABELS),
  })
  .strict()

type MohuInput = z.infer<typeof mohuSchema>
type IntermetalInput = z.infer<typeof intermetalSchema>

/**
 * WinAnsi (a pdf-lib szabvány betűkészlete) nem ismeri a magyar kettős
 * ékezeteket — az ő/ű-t ö/ü-re fokozzuk le, különben a ráírás hibát dob.
 */
function toWinAnsi(s: string): string {
  return s.replace(/ő/g, 'ö').replace(/ű/g, 'ü').replace(/Ő/g, 'Ö').replace(/Ű/g, 'Ü')
}

/** Cella-érték nyomtatható szövegként (üres, ha nincs). */
function szoveg(v: unknown): string {
  return v === null || v === undefined ? '' : String(v)
}

/** Az eredeti MOHU-munkafüzet kitöltve, xlsx-bájtokként. */
async function fillMohu(d: MohuInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(path.join(FORMS_DIR, 'mohu.xlsx'))
  const ws = wb.getWorksheet('Szállítólevél')
  if (!ws) throw new Error('A MOHU sablonból hiányzik a „Szállítólevél" munkalap.')

  // A dátum UTC DÉL: így semelyik időzónában nem csúszik vissza egy napot.
  const [y, m, dd] = d.date.split('-').map(Number)
  ws.getCell('C5').value = new Date(Date.UTC(y as number, (m as number) - 1, dd as number, 12))

  if (d.orderNumber) ws.getCell('C33').value = d.orderNumber // Megrendelés száma
  if (d.vehiclePlate) ws.getCell('N23').value = d.vehiclePlate // Jármű rendszám
  if (d.trailerPlate) ws.getCell('N24').value = d.trailerPlate // Pótkocsi rendszám
  if (d.netQuantity) ws.getCell('T33').value = Number(d.netQuantity) || d.netQuantity

  if (d.wasteName) {
    // A megnevezés (J33) mellé a HAK-kódot (D33:F33) és a hivatalos
    // specifikációt (G33:I33) MI írjuk ki, a nyomtatvány saját „Specifikáció
    // segédlet" lapjáról. Ha csak a J33-at írnánk át, a sablonból ÖRÖKÖLT
    // gyorsítótárazott kód ottmaradna, és a leadott papíron a megnevezés meg a
    // kód ellentmondana egymásnak (a v3 hibája). Ismeretlen megnevezésre a két
    // rovat ÜRESEN marad — a foglalkoztató a kézzel tölti, hamis kód nélkül.
    ws.getCell('J33').value = d.wasteName
    const seged = wb.getWorksheet('Specifikáció segédlet')
    const sor = seged
      ?.getRows(2, seged.rowCount)
      ?.find((r) => String(r.getCell(1).value ?? '').trim() === d.wasteName)
    for (const cella of ['D33', 'E33', 'F33']) ws.getCell(cella).value = szoveg(sor?.getCell(3).value)
    for (const cella of ['G33', 'H33', 'I33']) ws.getCell(cella).value = szoveg(sor?.getCell(2).value)
  }

  // Szállítás módja: a jelölőnégyzet eredeti Wingdings-glyphje törékeny, ezért
  // egyértelmű Unicode ballot-boxszal írjuk felül a cellát.
  const box = (on: boolean): string => (on ? '☒' : '☐')
  ws.getCell('H27').value =
    `${box(d.transportMode === 'Begyűjtés')} Begyűjtés    ${box(d.transportMode === 'Áttárolás')} Áttárolás`

  return Buffer.from(await wb.xlsx.writeBuffer())
}

/** Az eredeti Intermetal nyilatkozat a beírt mezőkkel, PDF-bájtokként. */
async function fillIntermetal(d: IntermetalInput): Promise<Buffer> {
  const pdf = await PDFDocument.load(await fs.readFile(path.join(FORMS_DIR, 'intermetal.pdf')))
  const page = pdf.getPages()[0]
  if (!page) throw new Error('Az Intermetal sablonnak nincs első oldala.')
  const { height: H } = page.getSize()
  const font = await pdf.embedFont(StandardFonts.Helvetica)

  /**
   * A koordináták „top" alapúak (a lap tetejétől), a PDF viszont alulról mér.
   *
   * A `mezo` a hibaüzenethez kell: a WinAnsi betűkészlet a horvát Ć-t, a
   * lengyel ł-t vagy egy beragadt emojit nem tudja kódolni, és a pdf-lib
   * ilyenkor dob. Enélkül a felhasználó egy nyers „Váratlan hiba"-t kapna —
   * így megtudja, MELYIK mezőt és MIT kell átírnia.
   */
  const draw = (mezo: string, text: string, x: number, top: number, size = 11): void => {
    try {
      page.drawText(toWinAnsi(text), { x, y: H - top - size + 1, size, font })
    } catch (err) {
      const karakter = /"(.+?)"/.exec(err instanceof Error ? err.message : '')?.[1] ?? text
      throw new ValidationError('A nyomtatvány betűkészlete nem ismeri a beírt karaktert.', {
        fields: {
          [mezo]: `A nyomtatvány betűkészlete ezt a karaktert nem tudja megjeleníteni: „${karakter}".`,
        },
        cause: err,
      })
    }
  }

  if (d.docNumber) draw('docNumber', d.docNumber, 345, 174) // okmány száma, a pontsor FÖLÉ
  if (d.signerName) draw('signerName', d.signerName, 112, 221) // „Alulírott …", a pontsor FÖLÉ
  if (d.date) draw('date', `Kelt: ${d.date}`, 64, 690, 10) // az aláírás-sor mellett balra

  const cat = INTERMETAL_CATEGORIES.find((c) => c.label === d.category)
  if (cat) draw('category', 'X', 89, cat.top) // a kategória golyója mellé

  return Buffer.from(await pdf.save())
}

/**
 * A kitöltés rekordja EGY tranzakcióban (sor + audit), a broadcast a commit
 * UTÁN (44. döntés). A fájl maga NEM tárolódik: a nyomtatvány bármikor
 * újragenerálható a mentett mezőkből — ez a „másolat-alap" a képernyőn.
 */
function recordFill(
  formType: string,
  title: string,
  data: Record<string, unknown>,
  actor: ReturnType<typeof auditActorFrom>,
): string {
  const sqlite = getSqlite()
  const id = randomUUID()
  sqlite.transaction(() => {
    sqlite
      .prepare('insert into filled_forms (id, form_type, title, data) values (?, ?, ?, ?)')
      .run(id, formType, title, JSON.stringify(data))
    recordAudit(
      { entityType: 'filledForm', entityId: id, entityName: title, action: 'create', actor },
      sqlite,
    )
  })()
  broadcast('filled-forms', 'create', id)
  return id
}

export async function formsRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/forms/mohu',
    { preHandler: [requireAuth, requirePermission('pdf-document', 'write')] },
    async (req, reply) => {
      const input = mohuSchema.parse(req.body)
      const buffer = await fillMohu(input)
      const fileName = `MOHU_szallitolevel_${input.date}.xlsx`
      recordFill('mohu', fileName, input, auditActorFrom(req))
      return reply
        .header('content-type', XLSX_MIME)
        .header('content-disposition', `attachment; filename="${fileName}"`)
        .send(buffer)
    },
  )

  app.post(
    '/forms/intermetal',
    { preHandler: [requireAuth, requirePermission('pdf-document', 'write')] },
    async (req, reply) => {
      const input = intermetalSchema.parse(req.body)
      const buffer = await fillIntermetal(input)
      const fileName = `Intermetal_nyilatkozat_${input.date || 'kitoltes'}.pdf`
      recordFill('intermetal', fileName, input, auditActorFrom(req))
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', `attachment; filename="${fileName}"`)
        .send(buffer)
    },
  )

  // A kitöltés-történet: olvasó + törlő. Szerkesztés NINCS — egy kitöltött
  // nyomtatvány adata utólag nem írható át (üres update-séma).
  registerCrudRoutes(app, {
    resource: 'filled-forms',
    table: filledForms,
    insertSchema: filledFormInsertSchema.omit({ id: true, createdAt: true, updatedAt: true }),
    updateSchema: z.object({}).strict(),
    auditEntity: 'filledForm',
    jsonFields: ['data'],
    nameField: 'title',
    searchFields: ['title'],
    sortable: ['createdAt'],
    defaultSort: 'createdAt',
    // NEM önálló erőforrás: az űrlap a dokumentum-ág része.
    permissionResource: 'pdf-document',
  })
}
