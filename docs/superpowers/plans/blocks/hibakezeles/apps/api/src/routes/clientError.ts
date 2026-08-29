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
 * A modult `{ prefix: '/api/v1' }` alatt kell regisztrálni.
 */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { RateLimitError, ValidationError, zodIssuesToFields } from '../lib/errors.js'

/** IP-nként ennyi hibajelentés engedett az ablakon belül. */
const LIMIT = 30
const WINDOW_MS = 60_000

// ponytail: memóriabeli számláló Map-ben — egy folyamat szolgál ki mindent,
// nincs mit megosztani. Ha valaha több példány fut, Redis vagy DB-tábla kell.
const hits = new Map<string, { count: number; resetAt: number }>()

function rateLimit(ip: string): number | null {
  const now = Date.now()
  const entry = hits.get(ip)

  if (!entry || entry.resetAt <= now) {
    hits.set(ip, { count: 1, resetAt: now + WINDOW_MS })
    // Takarítás, hogy a Map ne nőjön korlátlanul.
    if (hits.size > 1000) {
      for (const [key, value] of hits) if (value.resetAt <= now) hits.delete(key)
    }
    return null
  }

  entry.count += 1
  if (entry.count > LIMIT) return Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
  return null
}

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
    const retryAfterSec = rateLimit(req.ip)
    if (retryAfterSec !== null) {
      throw new RateLimitError('Túl sok hibajelentés érkezett erről a gépről.', { retryAfterSec })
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
