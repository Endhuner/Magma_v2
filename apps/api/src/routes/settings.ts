/**
 * Beállítások (37. rés): a Beállítások képernyő és a jelenlét-oldalak
 * kulcs-szintű olvasó/író végpontja.
 *
 *   GET /api/v1/settings/:key   — a hatályos érték (hiányzó sornál az alapérték)
 *   PUT /api/v1/settings/:key   — mentés, kulcsonkénti Zod-validálással
 *
 * SZABÁLY (37. döntés + záró kör I3): az ÍRÁS adminjog, az OLVASÁS viszont
 * bármely bejelentkezett felhasználóé. A naptár és a pótlék-szorzók nem
 * HR-adatok, hanem üzemi közismeret — az operátor-látható Havi ív és
 * Szabadságok képernyők ezekből számolnak, és admin-only GET mellett némán
 * alapértékre estek (mért példa: szerveren 26 napos keret, a kioszkon 25).
 * A hamis szám rosszabb, mint a megosztott szorzó. A kulcs-készlet ZÁRT — az
 * `app_settings` tábla kulcs-érték tár, de a végpont csak azt adja ki és
 * fogadja el, amit ismer; ismeretlen kulcs 404.
 *
 * SZABÁLY (36. döntés): a beállítás-mentés szándékosan last-write-wins —
 * NINCS verziófejléc. A kötelező verzióellenőrzés a rekord-PATCH-ekre
 * vonatkozik; a beállítás kulcs-szintű blob, adminjoggal és audittal.
 *
 * Az érvénytelen érték `ValidationError`-t dob (400, `fields` térképpel) — a
 * validálás az `appSettings.ts` `writeSetting`-jében él, itt csak a kulcs
 * választja ki a sémát.
 */
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import {
  ATTENDANCE_SETTINGS_KEY,
  WORK_CALENDAR_KEY,
  getAttendanceSettings,
  getWorkCalendar,
  saveAttendanceSettings,
  saveWorkCalendar,
} from '../lib/appSettings.js'
import { type AuditActor, auditActorFrom } from '../lib/auditService.js'
import { requireAuth, requireRole } from '../lib/authGuards.js'
import { broadcast } from '../lib/sseBroadcaster.js'
import { NotFoundError } from '../lib/errors.js'

/** Az ismert kulcsok és a hozzájuk tartozó olvasó/író pár. */
const SETTINGS: Record<
  string,
  {
    get: (log: FastifyBaseLogger) => unknown
    save: (value: unknown, actor: AuditActor) => unknown
  }
> = {
  [ATTENDANCE_SETTINGS_KEY]: { get: getAttendanceSettings, save: saveAttendanceSettings },
  [WORK_CALENDAR_KEY]: { get: getWorkCalendar, save: saveWorkCalendar },
}

function entryFor(key: string): (typeof SETTINGS)[string] {
  const entry = SETTINGS[key] as (typeof SETTINGS)[string] | undefined
  if (!entry) throw new NotFoundError('Ismeretlen beállítás-kulcs.')
  return entry
}

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { key: string } }>(
    '/settings/:key',
    { preHandler: requireAuth },
    async (req) => entryFor(req.params.key).get(req.log),
  )

  app.put<{ Params: { key: string } }>(
    '/settings/:key',
    { preHandler: requireRole('admin') },
    async (req) => {
      // A mentés és az audit EGY tranzakcióban (writeSetting); a jelzés a
      // sikeres commit UTÁN megy ki (43. döntés).
      const saved = entryFor(req.params.key).save(req.body, auditActorFrom(req))
      broadcast('settings', 'update', req.params.key)
      // A szorzók és a munkanaptár MINDEN sáv- és munkanap-számot mozgatnak,
      // ezért a jelenlét-nézetek is invalidálódnak. Az `id` itt a kulcs — a
      // kliens a `type`-ra iratkozik fel, az azonosító csak nyom a naplóban.
      broadcast('attendance', 'update', req.params.key)
      req.log.info({ key: req.params.key, userId: req.user?.id }, 'beállítás mentve')
      return saved
    },
  )
}
