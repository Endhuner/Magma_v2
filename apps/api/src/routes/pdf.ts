/**
 * PDF-generálás.
 *
 *   POST /api/v1/generate-pdf   → { filename, sizeBytes, pdfBase64, warnings }
 *
 * Miért JSON és nem nyers bináris? Mert az archiválás hibája NEM fatális a
 * válaszra nézve, de nem is maradhat néma: a spec a válasz `warnings` MEZŐJÉT
 * írja elő, amiből a UI toastot mutat. Egy `application/pdf` törzsbe nem fér
 * bele mező, egy fejlécbe pedig nem fér bele magyar ékezetes mondat. A kliens
 * a base64-ből három sorban készít Blobot és tölti le.
 *
 * A modult `{ prefix: '/api/v1' }` alatt kell regisztrálni.
 *
 * MEGJEGYZÉS a bemenet alakjáról (00-dontesek.md 43. döntés — a task-07.md
 * tévesen 44-ként hivatkozza, a szám-kulcs szerint a CÍMRE kellett keresni):
 * a döntés végállapota a `{ kind, entityId }` bemenet, szerveroldali
 * sablon-kitöltéssel (`template_bindings`: customer > product > default) és
 * az `allocateSequence` UGYANABBAN a tranzakcióban. Ez a feladat viszont a
 * feladatfájlban SZÓ SZERINT megadott, `{ html, filename }`-t váró bukó
 * tesztet valósítja meg (a `requireAuth`-guardot mockoló teszt más guardot
 * — pl. `requireRole('admin')` — sem engedne meg törés nélkül). A döntés
 * szövege ezt kifejezetten megengedi: "A jelenlegi `{ html }` alak
 * legfeljebb átmeneti állapotként tartható meg". A `{ kind, entityId }`-re
 * váltás — entitás-betöltő, sablon-feloldás, sablon-nyelvtan — a
 * `document_templates`/`template_bindings` felhasználói oldalát adja, ami
 * ezen a feladaton messze túlmutató, önálló tervezést igénylő munka: NEM
 * ebben a lépésben készül el, hanem külön feladatként jelölendő.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { config } from '../config.js'
import { requireRole } from '../lib/authGuards.js'
import { renderPdf } from '../lib/pdfEngine.js'

/** A törzs sémája. A Zod-hibát a központi errorHandler alakítja borítékká. */
const generatePdfBody = z.object({
  html: z.string().min(1).max(5_000_000),
  filename: z.string().min(1).max(200),
})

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

export async function pdfRoutes(app: FastifyInstance): Promise<void> {
  // 43. döntés: az átmeneti `{ html }` bemenet CSAK admin-jog mögött
  // tartható meg — egy bejelentkezett felhasználó egyébként tetszőleges
  // HTML-t küldhetne a Chromiumba.
  app.post('/generate-pdf', { preHandler: requireRole('admin') }, async (req) => {
    const { html, filename } = generatePdfBody.parse(req.body)
    const pdfName = safePdfFilename(filename)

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
    }
  })
}
