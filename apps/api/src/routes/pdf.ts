/**
 * PDF-generálás.
 *
 *   POST /api/v1/generate-pdf   → { filename, sizeBytes, pdfBase64, warnings, sequenceNumber }
 *
 * Miért JSON és nem nyers bináris? Mert az archiválás hibája NEM fatális a
 * válaszra nézve, de nem is maradhat néma: a spec a válasz `warnings` MEZŐJÉT
 * írja elő, amiből a UI toastot mutat. Egy `application/pdf` törzsbe nem fér
 * bele mező, egy fejlécbe pedig nem fér bele magyar ékezetes mondat. A kliens
 * a base64-ből három sorban készít Blobot és tölti le.
 *
 * A modult `{ prefix: '/api/v1' }` alatt kell regisztrálni.
 *
 * A BEMENET KÉT ALAKJA (00-dontesek.md 43. döntés végállapota):
 *
 *   { kind, entityId, language?, overrides? } — a NORMÁL út: szerveroldali
 *     sablon-feloldás (customer > product > default) és kitöltés, delivery/cmr
 *     esetén sorszám-pecsételéssel (50. döntés: a szám az entitásé — foglalás
 *     és pecsét EGY tranzakcióban, a render előtt; újranyomtatás nem foglal).
 *
 * JOGOSULTSÁG (F1+F2, majd a 2. kör kettéosztása). NINCS külön „külső kapu":
 * a fajta TELJES jog-listája egy helyen áll (`KIND_READS`,
 * `lib/templateRender.ts`), és a route azt kéri számon — mind ÉS-kapcsolatban.
 *
 *   címke (box/pallet)  → `pdf-label`  ÖNMAGÁBAN (képesség-jog: a belső
 *                         olvasásokat maga a művelet engedi meg)
 *   szállítólevél / CMR → `pdf-document` + `orders` + `customers` + `templates`
 *
 * Miért nem ugyanaz a kettő? Mert a szállítólevélen a vevő TELJES CÍME és
 * ADÓSZÁMA szerepel, a doboz-címkén viszont csak a neve — amit a kezelő a
 * kioszk-rácson amúgy is lát. Az egységes szabály azt jelentette, hogy a
 * műhely a saját címkéjét sem tudta kinyomtatni, hacsak nem nyitjuk meg neki
 * a teljes vevő- és rendelés-listát. Az indoklás hosszabb változata a
 * `KIND_READS` fölött áll.
 *
 * A szállítójegy ELSŐ nyomtatása ráadásul ÍR is (sorszám-foglalás), ahhoz
 * `orders: write` kell — újranyomtatáshoz nem. A címke nem pecsétel, tehát
 * ez az ág rá nem vonatkozik.
 *
 *   { html, filename } — TARTÓS hibakereső-út, CSAK admin: normál folyamatbeli
 *     fogyasztója nincs (a szerkesztő előnézete kliens-oldali `fillTemplate`,
 *     nem szerverhívás), de sablon-hibakereséshez megmarad. Nem admin hívóra a
 *     handler dob 403-at — a preHandler már csak a munkamenetet követeli meg.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  documentTemplateInsertSchema,
  levelAllows,
  TEMPLATE_CATALOG,
  type RoleLevels,
  type TemplateKind,
} from '@produktivpro/contracts'
import { config } from '../config.js'
import { auditActorFrom } from '../lib/auditService.js'
import { requireAuth } from '../lib/authGuards.js'
import { levelsForRole } from '../lib/permissions.js'
import { ForbiddenError, ValidationError } from '../lib/errors.js'
import { renderPdf } from '../lib/pdfEngine.js'
import { ensureSequenceStamped } from '../lib/sequenceStamp.js'
import { KIND_READS, loadTemplateJob, renderTemplateHtml } from '../lib/templateRender.js'

/** A törzs sémái. A Zod-hibát a központi errorHandler alakítja borítékká. */
const htmlBody = z.object({
  html: z.string().min(1).max(5_000_000),
  filename: z.string().min(1).max(200),
})
const entityBody = z.object({
  kind: documentTemplateInsertSchema.shape.kind,
  entityId: z.string().min(1).max(64),
  language: z.string().min(2).max(5).optional(),
  /**
   * Kézzel megadott mezők (pl. a CMR fuvarozó-adatai a nyomtatási dialógusból
   * — a v3-ban is kézzel töltötték). CSAK a fajta katalógus-mezői engedettek.
   */
  overrides: z.record(z.string(), z.string()).optional(),
})

/**
 * A két alak közül a `kind` kulcs jelenléte választ. NEM `z.union`, mert a
 * union hibája `_` kulcsú `fields`-et adna — a mezőnkénti hibaüzenet (pl.
 * hiányzó `html` → `fields.html`) csak a kiválasztott ág parse-ából jön ki.
 */
function parseBody(raw: unknown): z.infer<typeof entityBody> | z.infer<typeof htmlBody> {
  if (typeof raw === 'object' && raw !== null && 'kind' in raw) return entityBody.parse(raw)
  return htmlBody.parse(raw)
}

/**
 * Biztonságos fájlnév: `path.basename` (a `../` és az abszolút út leválik),
 * majd karakterszűrés, végül kötelező `.pdf` kiterjesztés. A vezető pontokat
 * is levágjuk, hogy ne születhessen rejtett fájl.
 */
export function safePdfFilename(raw: string): string {
  const base = path.basename(raw).replace(/[^a-zA-Z0-9_\-. ]/g, '_').replace(/^\.+/, '')
  const trimmed = base.trim()
  const name = trimmed === '' ? 'dokumentum' : trimmed
  return name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf`
}

/**
 * A fajta TELJES jog-listájának ellenőrzése a hívó szintjein — ez az EGYETLEN
 * kapu az entitás-úton (`pdf-label` / `pdf-document` is a listában van).
 *
 * A hiányzó jogot NEM soroljuk fel a válaszban: az önmagában is információ
 * arról, mi létezik. A napló viszont pontos — ott kell látszania.
 */
function assertReadsAllowed(
  kind: TemplateKind,
  levels: RoleLevels,
  req: { log: FastifyBaseLogger; user?: { id: string; role: string } },
): void {
  const hianyzo = KIND_READS[kind].filter((resource) => !levelAllows(levels[resource], 'read'))
  if (hianyzo.length === 0) return
  req.log.warn(
    { kind, userId: req.user?.id, role: req.user?.role, hianyzo },
    'jogosultság: a PDF-generálás megtagadva — a fajta által olvasott erőforrásra nincs jog',
  )
  throw new ForbiddenError('Ehhez a dokumentumhoz nincs jogosultságod.')
}

export async function pdfRoutes(app: FastifyInstance): Promise<void> {
  // Az őr CSAK munkamenetet kér: a fajta-szintű jogot az `assertReadsAllowed`
  // dönti el (`KIND_READS`), a nyers HTML-ág pedig admin-only a handlerben.
  // Egy erőforrás-nevet ide beírni MA hazugság volna — a címke és a
  // szállítólevél két KÜLÖNBÖZŐ erőforráshoz tartozik.
  app.post('/generate-pdf', { preHandler: [requireAuth] }, async (req) => {
    const body = parseBody(req.body)
    // A hívó hatályos szintjei EGYSZER — a döntés itt, a bizalmi határon
    // születik meg, nem a betöltőkben (ld. `KIND_READS` megjegyzését).
    const levels = levelsForRole(req.user?.role, req.log)

    let html: string
    let pdfName: string
    /** Címke-fajtáknál és `{ html }`-módban null (50. döntés). */
    let sequenceNumber: string | null = null
    /** A betöltő észrevételei a papírról (pl. nettó > bruttó a raklapcímkén). */
    let jobWarnings: readonly string[] = []

    if ('html' in body) {
      // 43. döntés: a nyers HTML-út CSAK admin — bárki más tetszőleges
      // HTML-t küldhetne a Chromiumba.
      if (req.user?.role !== 'admin') {
        throw new ForbiddenError('A nyers HTML-ből generálás admin-jogot igényel.')
      }
      html = body.html
      pdfName = safePdfFilename(body.filename)
    } else {
      assertReadsAllowed(body.kind, levels, req)
      const job = loadTemplateJob(body.kind, body.entityId)
      jobWarnings = job.warnings
      // 4.3.1 (P2): a PECSÉTELT bizonylat zárt. Az újranyomtatásnak a kiadott
      // papírral kell egyeznie — az `overrides` itt 400, nem néma elnyelés:
      // aki felülírást kér, annak tudnia kell, hogy NEM történt meg.
      if (job.stamped && body.overrides !== undefined) {
        throw new ValidationError(
          'A bizonylat már sorszámot kapott — a mezői nem írhatók felül, az újranyomtatás a kiadott papírt adja vissza.',
          { fields: { overrides: 'Pecsételt bizonylaton tilos.' } },
        )
      }
      // Ugyanez a nyelvre: ha a nyelv a kiállításkor rögzült, egy ELTÉRŐ kérés
      // 400 — az azonos nyelv nem hiba, mert nem változtatna semmin. Rögzített
      // nyelv nélküli (örökölt vagy még pecsételetlen) jegynél minden marad.
      if (job.languageLocked && body.language !== undefined && body.language !== job.language) {
        throw new ValidationError(
          'A bizonylat nyelve a kiállításkor rögzült — újranyomtatásnál nem váltható.',
          { fields: { language: `A rögzített nyelv: ${job.language}` } },
        )
      }
      if (body.overrides !== undefined) {
        // Csak katalógus-mező írható felül — minden más 400.
        const cat = TEMPLATE_CATALOG[body.kind]
        const known = new Set([...cat.fields, ...cat.itemFields].map((field) => field.name))
        const rossz = Object.keys(body.overrides).filter((key) => !known.has(key))
        if (rossz.length > 0) {
          throw new ValidationError('Ismeretlen felülíró mező.', {
            fields: Object.fromEntries(rossz.map((key) => [key, 'Nem katalógus-mező'])),
          })
        }
        Object.assign(job.data.fields, body.overrides)
        // A címke-út a label.fields-ből renderel (renderTemplateHtml), nem a
        // data.fields-ből — az override-nak cellánként is be kell kerülnie.
        for (const label of job.labels ?? []) Object.assign(label.fields, body.overrides)
      }
      if (job.sequenceEntityId !== null) {
        // 50. döntés: foglalás+pecsét EGY tranzakcióban, a render ELŐTT.
        sequenceNumber = ensureSequenceStamped(
          job.sequenceEntityId,
          body.kind === 'cmr' ? 'cmr' : 'delivery',
          auditActorFrom(req),
          // F2: a foglalás visszafordíthatatlan írás a jegyen. A jegy a
          // rendelésekhez tartozik (az `order_ids` köti oda, és a
          // `KIND_READS` is onnan olvassa), ezért az `orders` írás-joga a
          // becsületes gazdája — nem a `pdf`, ami csak nyomtatás-képesség.
          // Újranyomtatáskor ez a `false` sem akadály: az nem foglal.
          levelAllows(levels.orders, 'write'),
          // A pecsét a MOST feloldott sablonra és annak eltett állapotára
          // köti a jegyet (4.3.1, P2) — az újranyomtatás azt tölti be.
          job.template.id,
        )
        // Az override sosem nyerhet a pecsét ellen: a pecsét ír utoljára.
        job.data.fields.sequenceNumber = sequenceNumber
        job.data.fields.referenceNumber = sequenceNumber
      }
      // Rögzített nyelvű bizonylaton mindig a rögzített nyelv renderel — az
      // eltérő kérés fent már 400-zal elbukott, az azonos itt no-op.
      html = renderTemplateHtml(job, job.languageLocked ? job.language : (body.language ?? job.language))
      pdfName = safePdfFilename(sequenceNumber ?? `${body.kind}-${body.entityId}`)
    }

    // Dobás-alapú: 'off' módban a `renderPdf` 503-at dob a telepítő paranccsal,
    // a renderelési hiba szintén tipizált — nincs saját try/catch, nincs 500.
    const pdf = await renderPdf(html, req.log)

    // A betöltő figyelmeztetései ELÖL: azok a papír TARTALMÁRÓL szólnak,
    // az archiválási hiba csak a másolatról.
    const warnings: string[] = [...jobWarnings]
    if (config.pdfArchiveDir !== null) {
      // Azonos néven újragenerált dokumentum (pl. SZL-0001.pdf) FELÜLÍRJA az
      // archív példányt — ugyanannak a papírnak az új változata, nem új papír.
      const target = path.join(config.pdfArchiveDir, pdfName)
      try {
        mkdirSync(config.pdfArchiveDir, { recursive: true })
        writeFileSync(target, pdf)
        req.log.info(`[pdf] archiválva: ${target}`)
      } catch (err) {
        // SZABÁLY: az archiválás hibája NEM buktatja el a PDF-választ, de nem is
        // néma — ERROR a naplóba, és a válasz `warnings` mezőjébe is bekerül.
        const reason = err instanceof Error ? err.message : String(err)
        req.log.error({ err, target }, '[pdf] az archiválás sikertelen')
        warnings.push(`Az archiválás sikertelen: ${target} (${reason})`)
      }
    }

    return {
      filename: pdfName,
      sizeBytes: pdf.length,
      pdfBase64: pdf.toString('base64'),
      warnings,
      sequenceNumber,
    }
  })
}
