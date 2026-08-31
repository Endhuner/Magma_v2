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
 * JOGOSULTSÁG (biztonsági vizsgálat, F1+F2). A `pdf` szint a KÜLSŐ kapu: azt
 * mondja meg, nyomtathat-e egyáltalán a szerep. Önmagában viszont SEMMIT nem
 * ad ki: a betöltő rendeléseket, vevőket, termékeket és sablonokat OLVAS,
 * ezért a hívónak azokra is kell `read` (fajtánként: `KIND_READS`,
 * `lib/templateRender.ts`). A szállítójegy ELSŐ nyomtatása ráadásul ÍR is
 * (sorszám-foglalás), ahhoz `orders: write` kell — újranyomtatáshoz nem.
 * Enélkül egy `pdf: read`-es operátor a rendelés-lista 403-a mellett is
 * kiolvashatta a rajzszámot, a vevő címét és adószámát egy PDF-en keresztül.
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
import { levelsForRole, requirePermission } from '../lib/permissions.js'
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
 * A fajta által OLVASOTT erőforrások ellenőrzése a hívó szintjein.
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
  app.post('/generate-pdf', { preHandler: [requireAuth, requirePermission('pdf', 'read')] }, async (req) => {
    const body = parseBody(req.body)
    // A hívó hatályos szintjei EGYSZER — a döntés itt, a bizalmi határon
    // születik meg, nem a betöltőkben (ld. `KIND_READS` megjegyzését).
    const levels = levelsForRole(req.user?.role, req.log)

    let html: string
    let pdfName: string
    /** Címke-fajtáknál és `{ html }`-módban null (50. döntés). */
    let sequenceNumber: string | null = null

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
        )
        // Az override sosem nyerhet a pecsét ellen: a pecsét ír utoljára.
        job.data.fields.sequenceNumber = sequenceNumber
        job.data.fields.referenceNumber = sequenceNumber
      }
      html = renderTemplateHtml(job, body.language ?? job.language)
      pdfName = safePdfFilename(sequenceNumber ?? `${body.kind}-${body.entityId}`)
    }

    // Dobás-alapú: 'off' módban a `renderPdf` 503-at dob a telepítő paranccsal,
    // a renderelési hiba szintén tipizált — nincs saját try/catch, nincs 500.
    const pdf = await renderPdf(html, req.log)

    const warnings: string[] = []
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
