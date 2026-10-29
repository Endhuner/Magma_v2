/**
 * PDF-motor — a futásidejű használat.
 *
 * A detektálást a `config.ts` már elvégezte induláskor: `config.pdfEngine` itt
 * MÁR a feloldott érték ('chromium' | 'off'), `config.pdfChromiumPath` pedig a
 * megtalált bináris. Ez a modul csak két dolgot csinál: megmondja, hogy van-e
 * motor (őszinte 503-mal, a telepítő paranccsal együtt), és rendereli a HTML-t.
 *
 * A v3.5.1-ben a Chromium útvonala be volt égetve ('/usr/bin/chromium-browser'),
 * ezért macOS-en a hívás ENOENT-tel szállt el, a route 500-at küldött nyers
 * `detail`-lel, a kliens pedig néma `return false`-szal nyelte el. A hiányzó
 * képesség így SEHOL nem látszott.
 */
import type { FastifyBaseLogger } from 'fastify'
import puppeteer from 'puppeteer-core'
import { config } from '../config.js'
import { UnavailableError } from './errors.js'

/** A telepítő parancs — a hibaüzenetben, a naplóban és a UI-tooltipben ugyanez. */
export const PDF_INSTALL_HINT = 'npx @puppeteer/browsers install chrome@stable'

/** A 'off' módú végpontok EGYETLEN üzenete. A UI szó szerint ezt mutatja. */
export const PDF_ENGINE_OFF_MESSAGE = `PDF-motor nincs beállítva ezen a gépen. Telepítés: ${PDF_INSTALL_HINT}`

/** Legfeljebb ennyit várunk a böngésző indulására és a lap betöltésére. */
const LAUNCH_TIMEOUT_MS = 30_000
const CONTENT_TIMEOUT_MS = 30_000

/** true, ha a PDF-generálás ténylegesen elérhető ezen a gépen. */
export function isPdfAvailable(): boolean {
  return config.pdfEngine === 'chromium' && config.pdfChromiumPath !== null
}

/**
 * Megköveteli az elérhető PDF-motort, és visszaadja a Chromium útvonalát.
 * 'off' módban 503-at dob a KONKRÉT telepítő paranccsal — nem ENOENT-500-at.
 */
export function requirePdfEngine(): string {
  if (!isPdfAvailable()) {
    throw new UnavailableError(PDF_ENGINE_OFF_MESSAGE, {
      context: {
        pdfEngine: config.pdfEngine,
        // A `degraded.pdf` a config indulási oka — egy mechanizmus, nem kettő.
        ok: config.degraded.pdf ?? 'PDF_ENGINE=off',
      },
    })
  }
  return config.pdfChromiumPath as string
}

/**
 * HTML → PDF. A lapméret a SABLONBÓL jön (`@page`, ld. `pageCss`); az itt
 * átadott A4 csak tartalék, ha a sablon nem mond semmit.
 *
 * Nulla margóval renderel: a margókat a sablon saját CSS-e kezeli, különben a
 * nyomtatott ív és a képernyő-előnézet elcsúszna egymáshoz képest.
 *
 * ponytail: böngésző-példány hívásonként, nem tartósan nyitva. A PDF ritka
 * művelet (címke, szállítólevél), a launch ~300 ms. Ha valaha tömeges
 * generálás lesz, ide jön egy egyetlen, újrahasznált `Browser` példány
 * lapon­kénti izolációval — de addig egy leszakadt böngésző nem tud
 * észrevétlenül zombiként bent maradni a folyamatban.
 */
export async function renderPdf(html: string, log: FastifyBaseLogger): Promise<Buffer> {
  const executablePath = requirePdfEngine()

  // ponytail: a Chromium sandbox BEKAPCSOLVA marad. A HTML a kliens törzséből
  // jön, tehát nem megbízható tartalom. A konténerben (v4.31.0 óta) sem kell
  // `--no-sandbox`: a user-névteret a docker/chromium-seccomp.json célzott
  // profilja engedi, a Docker alapszűrője helyett.
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    timeout: LAUNCH_TIMEOUT_MS,
    args: ['--disable-dev-shm-usage', '--disable-gpu'],
  })

  try {
    const page = await browser.newPage()
    // 'screen' média: ugyanaz a CSS érvényesül, mint a böngésző-előnézetben.
    await page.emulateMediaType('screen')
    await page.setContent(html, { waitUntil: 'load', timeout: CONTENT_TIMEOUT_MS })
    const bytes = await page.pdf({
      // A `format` innentől csak TARTALÉK: a `preferCSSPageSize` miatt a
      // sablonból jövő `@page size` (ld. `templateRender.pageCss`) az erősebb.
      // E NÉLKÜL a sor alatt az átadott formátum felülírná a CSS-t, és minden
      // sablon A4 ÁLLÓBAN nyomtatna — akkor is, ha a szerkesztőben fekvőre van
      // állítva. Pontosan ez volt a „Raklap v3" hibája.
      format: 'A4',
      preferCSSPageSize: true,
      printBackground: true,
      margin: { top: '0', bottom: '0', left: '0', right: '0' },
    })
    const buffer = Buffer.from(bytes)
    log.info(`[pdf] renderelve: ${buffer.length} bájt (${html.length} karakter HTML-ből)`)
    return buffer
  } catch (err) {
    // A nyers puppeteer-üzenet csak a naplóba megy; a kliens magyar, cselekvő
    // szöveget kap. 503, mert külső eszköz hibája, nem programozói hiba.
    throw new UnavailableError(
      'A PDF előállítása nem sikerült. Ellenőrizd, hogy a beállított Chromium futtatható-e, majd próbáld újra.',
      { context: { executablePath }, cause: err },
    )
  } finally {
    await browser.close().catch((err: unknown) => {
      log.warn({ err }, '[pdf] a böngésző lezárása nem sikerült')
    })
  }
}
