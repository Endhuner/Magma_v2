/**
 * Optimista konkurencia — KÖTELEZŐ verzióellenőrzés minden PATCH/PUT-on.
 *
 * A v3.5.1-ben a verzió-fejléc FELTÉTELES volt:
 *
 *   const baseVersion = req.headers['x-if-unmodified-since']
 *   if (typeof baseVersion === 'string' && baseVersion.length > 0) { ... }
 *
 * — vagyis aki elfelejtette elküldeni a fejlécet, az csendben last-write-wins
 * módban dolgozott, és felülírta más módosítását. A védelem véletlenül
 * kikapcsolható volt. Itt a fejléc HIÁNYA is hiba:
 *
 *   hiányzó vagy érvénytelen fejléc → 428 PRECONDITION_REQUIRED (programozói hiba)
 *   tényleges ütközés              → 409 CONFLICT + a szerver aktuális verziója
 *
 * A verzió maga a rekord `updatedAt` mezője (ISO-8601, UTC, ms) — nincs külön
 * verzió-oszlop, nincs második forrás.
 */
import type { FastifyRequest } from 'fastify'
import { ConflictError, InternalError, PreconditionRequiredError } from './errors.js'

/** A verzió-fejléc neve. A kliens `src/lib/queries.ts`-e ugyanezt küldi. */
export const VERSION_HEADER = 'x-if-unmodified-since'

/** A `schema.ts` időbélyeg-alakja: `2026-08-29T07:12:33.123Z`. */
const ISO_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/

/**
 * A verzió-fejléc kiolvasása. Hiányzó vagy nem ISO-alakú érték → 428.
 *
 * Szándékosan szigorú: egy `Date.toUTCString()` alakú (HTTP-dátum) fejléc
 * másodperc-pontosságú, tehát két, egy másodpercen belüli módosítást
 * egyenlőnek látna — ez néma adatvesztés volna, nem tolerancia.
 */
export function readVersionHeader(req: FastifyRequest): string {
  const raw = req.headers[VERSION_HEADER]
  const value = Array.isArray(raw) ? raw[0] : raw

  if (typeof value !== 'string' || value.trim() === '') {
    throw new PreconditionRequiredError(
      `Hiányzik a(z) ${VERSION_HEADER} fejléc: módosítást csak a szerkesztés alapjául vett verzióval fogadunk el.`,
    )
  }

  const version = value.trim()
  if (!ISO_MS.test(version)) {
    throw new PreconditionRequiredError(
      `Érvénytelen ${VERSION_HEADER} fejléc: ISO-8601 UTC időbélyeget várunk (pl. 2026-08-29T07:12:33.123Z).`,
    )
  }
  return version
}

/** A rekord aktuális verziója. Hiányzó `updatedAt` = a tábla nem verziózható. */
export function currentVersionOf(row: Record<string, unknown>): string {
  const updatedAt = row.updatedAt
  if (typeof updatedAt !== 'string' || updatedAt === '') {
    throw new InternalError('Váratlan hiba történt.', {
      context: {
        reason: 'a verzióellenőrzés updatedAt oszlopot igényel, a rekordban nincs ilyen',
        keys: Object.keys(row),
      },
    })
  }
  return updatedAt
}

/**
 * A kötelező ellenőrzés maga. A mutáló adatréteg MINDEN PATCH/PUT ága ezt
 * hívja, még mielőtt bármit írna.
 *
 * @param req      a kérés (a fejléc és a napló miatt)
 * @param current  a szerveren TÉNYLEGESEN álló rekord (`updatedAt`-tal)
 * @param view     amit ütközéskor a kliensnek visszaadunk (redaktált alak);
 *                 alapértelmezés szerint maga a rekord
 */
export function assertVersionMatches(
  req: FastifyRequest,
  current: Record<string, unknown>,
  view: unknown = current,
): void {
  const expected = readVersionHeader(req)
  const actual = currentVersionOf(current)

  if (actual !== expected) {
    // INFO szint: nem hiba, hanem munkaszervezési jel. Ha sok van belőle,
    // ketten szerkesztik ugyanazt a rekordot.
    req.log.info(
      { url: req.url, method: req.method, expected, actual },
      'konkurencia: verzióütközés',
    )
    // A `current` a boríték kliensnek kimenő mezője (ld. errors.ts): ebből
    // rajzolja a kliens a két verzió különbségét mutató dialógust. Néma
    // reload nincs — a v3 pont ezt csinálta, és a szerkesztés nyom nélkül veszett el.
    throw new ConflictError(
      'Valaki más időközben módosította ezt a rekordot. Nézd meg a különbségeket, mielőtt mentesz.',
      { current: view },
    )
  }
}
