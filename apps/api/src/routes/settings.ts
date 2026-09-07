/**
 * Beállítások (37. rés): a Beállítások képernyő és a jelenlét-oldalak
 * kulcs-szintű olvasó/író végpontja.
 *
 *   GET    /api/v1/settings/:key   — a hatályos érték (hiányzó sornál az alapérték)
 *   PUT    /api/v1/settings/:key   — mentés, kulcsonkénti Zod-validálással
 *   GET    /api/v1/permissions/me  — a HÍVÓ hatályos jogosultság-szintjei
 *   GET    /api/v1/kiosk-token     — VAN-e kioszk-eszközkód (a kódot SOHA)
 *   POST   /api/v1/kiosk-token     — új kód; a nyílt érték EGYSZER jön vissza
 *   DELETE /api/v1/kiosk-token     — visszavonás
 *
 * A kioszk-eszközkód SZÁNDÉKOSAN nem a `/settings/:key` úton megy, pedig
 * `app_settings` sorban él: azon az úton egy `settings: read` szintű
 * felhasználó kiolvashatná a tárolt blobot, abban pedig a hash áll. Saját,
 * admin-only végpontok, saját válasz-alakkal (`lib/kioskToken.ts`).
 *
 * A `permissions/me` azért ITT él, és nem külön modulban: a jogosultság-mátrix
 * egy beállítás-kulcs (`role-permissions`), a végpont pedig annak az egy
 * felhasználóra vetített olvasata — egy fájlnyi távolság a forrásától.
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
  COMPANY_KEY,
  WAREHOUSE_RACKS_KEY,
  WORK_CALENDAR_KEY,
  companyInfo,
  getAttendanceSettings,
  getWarehouseRacks,
  getWorkCalendar,
  saveAttendanceSettings,
  saveCompany,
  saveWarehouseRacks,
  saveWorkCalendar,
} from '../lib/appSettings.js'
import { ROLE_PERMISSIONS_KEY } from '@produktivpro/contracts'
import { type AuditActor, auditActorFrom } from '../lib/auditService.js'
import { requireAuth, requireRole } from '../lib/authGuards.js'
import {
  generateKioskToken,
  kioskTokenStatus,
  revokeKioskToken,
} from '../lib/kioskToken.js'
import {
  getRolePermissions,
  levelsForRole,
  requirePermission,
  saveRolePermissions,
} from '../lib/permissions.js'
import { broadcast } from '../lib/sseBroadcaster.js'
import { ForbiddenError, NotFoundError } from '../lib/errors.js'

/** Az ismert kulcsok és a hozzájuk tartozó olvasó/író pár. */
const SETTINGS: Record<
  string,
  {
    get: (log: FastifyBaseLogger) => unknown
    save: (value: unknown, actor: AuditActor) => unknown
    /** A GET is adminjog (az írás minden kulcson az). */
    adminOnlyGet?: true
  }
> = {
  [ATTENDANCE_SETTINGS_KEY]: { get: getAttendanceSettings, save: saveAttendanceSettings },
  [WORK_CALENDAR_KEY]: { get: getWorkCalendar, save: saveWorkCalendar },
  // Szerepenkénti hozzáférés-mátrix (8. terv 3. feladata). Az írás — mint
  // minden beállításé — adminjog; ismeretlen erőforrás, ismeretlen szint vagy
  // egy `admin` kulcs 400-at ad (`rolePermissionsSchema`, `.strict()`).
  // ILLESZTÉSI JAVÍTÁS (JOG-3): az OLVASÁS is adminjog. A kulcs-allowlist
  // ugyanabba a `settings: read` körbe tette a mátrixot, mint a munkanaptárt
  // és a pótlék-szorzókat, amiket a 37. döntés kifejezetten „üzemi
  // közismeret"-ként nyitott meg — a szerepenkénti hozzáférés-térkép nem az:
  // mérve az operátor és a megtekintő is kiolvasta MINDKÉT szerep MINDEN
  // sorát. Ugyanez a fájl a kioszk-eszközkódot pont ezért vette ki erről az
  // útról; a mátrix ott maradt.
  [ROLE_PERMISSIONS_KEY]: {
    get: getRolePermissions,
    save: saveRolePermissions,
    adminOnlyGet: true,
  },
  // A polc-nézet állvány-konfigja (10. terv 2. feladat). A GET-hez a meglévő
  // `settings: read` elég; a PUT — mint minden beállításé — admin. A
  // `material-booked-through` BELSŐ kulcs, ide szándékosan NEM kerül be.
  [WAREHOUSE_RACKS_KEY]: { get: getWarehouseRacks, save: saveWarehouseRacks },
  // A saját cég (feladó) adata (10. terv 7. feladat). A GET szándékosan
  // `settings: read` — a feladó minden kinyomtatott szállítólevélen ott áll,
  // nem titok. A módosítás CSAK a jövőbeli pecsétekre hat: a már kiállított
  // bizonylat feladóját a `sender_*` fagyasztás védi (0008).
  [COMPANY_KEY]: { get: companyInfo, save: saveCompany },
}

function entryFor(key: string): (typeof SETTINGS)[string] {
  const entry = SETTINGS[key] as (typeof SETTINGS)[string] | undefined
  if (!entry) throw new NotFoundError('Ismeretlen beállítás-kulcs.')
  return entry
}

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  /**
   * A HÍVÓ saját, hatályos jogosultságai — ebből dolgozik a menü és a
   * kliens-oldali útvonal-őr, hogy a felület és a szerver ne csúszhasson el.
   *
   * SZÁNDÉKOSAN nincs rajta `requirePermission`: mindenki megtudhatja, mihez
   * van joga. Ez nem ad hozzáférést semmihez, csak megnevezi a korlátokat.
   */
  app.get('/permissions/me', { preHandler: requireAuth }, async (req) => ({
    role: req.user?.role ?? null,
    levels: levelsForRole(req.user?.role, req.log),
  }))

  /**
   * A kioszk-eszközkód ÁLLAPOTA — van-e és mióta. A kódot NEM adja vissza:
   * az egyetlen alkalom a generálás válasza volt.
   */
  app.get('/kiosk-token', { preHandler: requireRole('admin') }, async (req) =>
    kioskTokenStatus(req.log),
  )

  /**
   * Új eszközkód. A válasz `token` mezője a NYÍLT kód — utoljára látszik.
   * A régi kód ettől érvénytelen, tehát ez egyben az „elveszett tablet"
   * válasza is: generálj újat, a régi azonnal halott.
   */
  app.post('/kiosk-token', { preHandler: requireRole('admin') }, async (req, reply) => {
    const created = generateKioskToken(auditActorFrom(req))
    req.log.warn({ userId: req.user?.id }, 'kioszk: ÚJ eszközkód generálva (a régi érvénytelen)')
    void reply.status(201)
    return created
  })

  /** Visszavonás. Innentől a tablet csak a bejelentkezett ember sajátját küldheti fel. */
  app.delete('/kiosk-token', { preHandler: requireRole('admin') }, async (req, reply) => {
    revokeKioskToken(auditActorFrom(req))
    req.log.warn({ userId: req.user?.id }, 'kioszk: az eszközkód visszavonva')
    return reply.status(204).send()
  })

  app.get<{ Params: { key: string } }>(
    '/settings/:key',
    { preHandler: [requireAuth, requirePermission('settings')] },
    async (req) => {
      const entry = entryFor(req.params.key)
      if (entry.adminOnlyGet === true && req.user?.role !== 'admin') {
        throw new ForbiddenError('Ehhez nincs jogosultságod.')
      }
      return entry.get(req.log)
    },
  )

  app.put<{ Params: { key: string } }>(
    '/settings/:key',
    { preHandler: [requireRole('admin'), requirePermission('settings')] },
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
