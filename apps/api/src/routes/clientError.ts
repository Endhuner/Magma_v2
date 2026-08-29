/**
 * Kliens-oldali hibák gyűjtése.
 *
 * A böngészőben keletkezett kezeletlen hiba (window.onerror,
 * unhandledrejection, React ErrorBoundary) ide kerül, és a SZERVER naplójába
 * kerül be — fejlesztés közben ez adja a legtöbb információt, élesben pedig
 * ez az egyetlen mód, hogy egy műhelyi tableten történt hibát utólag lássunk.
 *
 * A végpont hitelesítés NÉLKÜL elérhető: a hiba a PIN-belépő képernyőn is
 * megtörténhet. Ezért sebességkorlátozott.
 *
 * 16. döntés: a sebességkorlát a `lockout.ts` `checkIpFlood`-ját hívja — nem
 * épül rá második, önálló IP-alapú számláló (két implementáció ugyanarra a
 * feladatra pontosan az a fajta szétcsúszás, amit a terv el akar kerülni).
 *
 * A modult `{ prefix: '/api/v1' }` alatt kell regisztrálni.
 */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { RateLimitError, ValidationError, zodIssuesToFields } from '../lib/errors.js'
import { checkIpFlood } from '../lib/lockout.js'

/** A hosszú szövegeket levágjuk, hogy egy hibás kliens ne fújja fel a naplót. */
const truncated = (max: number) =>
  z
    .string()
    .transform((s) => (s.length > max ? `${s.slice(0, max)}… [levágva]` : s))

const bodySchema = z.object({
  message: truncated(2000),
  stack: truncated(8000).optional(),
  source: z.enum(['window.onerror', 'unhandledrejection', 'react-error-boundary']).optional(),
  url: truncated(500).optional(),
  userAgent: truncated(300).optional(),
  appVersion: truncated(50).optional(),
  /** A kliens által generált hivatkozási azonosító — ezt látja a hibakártyán. */
  requestId: truncated(64).optional(),
})

export async function clientErrorRoutes(app: FastifyInstance): Promise<void> {
  app.post('/client-error', async (req, reply) => {
    const flood = checkIpFlood(req.ip)
    if (flood.locked) {
      throw new RateLimitError('Túl sok hibajelentés érkezett erről a gépről.', {
        retryAfterSec: flood.retryAfterSec,
      })
    }

    const parsed = bodySchema.safeParse(req.body)
    if (!parsed.success) {
      throw new ValidationError('Érvénytelen hibajelentés.', {
        fields: zodIssuesToFields(parsed.error.issues),
      })
    }

    const report = parsed.data
    req.log.error(
      {
        clientError: true,
        clientRequestId: report.requestId,
        source: report.source ?? 'ismeretlen',
        clientUrl: report.url,
        userAgent: report.userAgent,
        appVersion: report.appVersion,
        stack: report.stack,
      },
      `kliens-oldali hiba: ${report.message}`,
    )

    reply.status(204)
    return null
  })
}
