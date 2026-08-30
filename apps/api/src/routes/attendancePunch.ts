/**
 * Kioszk be-/kilépés rögzítése (a megvalósítási sorrend 10. lépésének pótlása):
 *
 *   POST /api/v1/attendance/punch   body: { employeeId, pin }
 *
 * A szerver dönti el az irányt: nincs nyitott sáv → ÉRKEZÉS, van → TÁVOZÁS.
 * A kioszk-UI (KioszkPage) pontosan ezt a törzset küldi és az `action` mezőből
 * tudja meg, mi történt — `tipus` mező itt nincs.
 *
 * SZABÁLY: ez a végpont NEM állít be `pp_session` sütit és nincs mögötte
 * munkamenet-őr. Egyszeri művelet — a közös műhely-tablet nem marad senki
 * nevében bejelentkezve. (A v3.5.1 kioszkja semmilyen azonosítást nem kért:
 * egy kattintás bárkinek rögzítette az érkezését.)
 *
 * SZABÁLY (10+16. döntés): a zárolás kulcsa `employeeId + IP` — a közös
 * tableten egy ember öt hibás PIN-je nem zárja ki a másik húsz dolgozót.
 * A számláló-tér KÖZÖS a `/auth/login`-nal (ugyanaz a lockout-modul, ugyanaz
 * a kulcs), tehát a kioszkon összegyűjtött zárolás a belépőt is fogja — a
 * PIN ugyanaz a titok, a védelem sem lehet kétfelé osztva. Emellett laza
 * IP-limit véd a teljes elárasztás ellen.
 *
 * SZABÁLY: dolgozónként legfeljebb egy nyitott sáv — ezt a DB részleges unique
 * indexe (`attendance_one_open_idx`) kényszeríti ki. Versenyhelyzetes dupla
 * nyitásnál a constraint-hibát a KÖZPONTI hibakezelő (`classifySqliteError`)
 * fordítja 409-es borítékra — itt nincs saját catch (19+38. döntés).
 *
 * SZABÁLY (rés-lista 3.): a rögzítés auditált, a szerző MAGA A DOLGOZÓ —
 * munkamenet nélkül is van felelős, hiszen a PIN épp őt azonosította.
 * A jelzés (`broadcast`) a sikeres commit UTÁN megy ki (43. döntés).
 */
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { isoDate } from '@produktivpro/contracts'
import { getDb, getSqlite } from '../db/connection.js'
import { attendancePunches, users } from '../db/schema.js'
import { type AuditActor, diffChanges, recordAudit } from '../lib/auditService.js'
import { checkIpFlood, checkLockout, clearFailures, recordFailure } from '../lib/lockout.js'
import { verifyPin } from '../lib/passwords.js'
import { getRequestId } from '../lib/requestContext.js'
import { broadcast } from '../lib/sseBroadcaster.js'
import { AuthError, RateLimitError, ValidationError, withBusyRetry } from '../lib/errors.js'

const punchBodySchema = z.object({
  // Nem `uuid()`: az azonosító-tér a `users.id`, aminek a fejlesztői
  // bypass-sora (`dev-admin`) nem UUID — a `/auth/login` sémája is így néz ki.
  employeeId: z.string().min(1, 'Válassz dolgozót'),
  pin: z.string().regex(/^\d{4,8}$/, 'A PIN 4–8 számjegy'),
})

/** Helyi óra:perc a visszajelző üzenethez. */
function helyiIdo(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

export async function attendancePunchRoutes(app: FastifyInstance): Promise<void> {
  app.post('/attendance/punch', async (req, reply) => {
    const { employeeId, pin } = punchBodySchema.parse(req.body)
    const ip = req.ip

    // 1) Laza IP-limit: csak a teljes elárasztás ellen.
    const flood = checkIpFlood(ip)
    if (flood.locked) {
      req.log.warn({ ip, count: flood.failedCount }, 'kiosk: IP-elárasztás védelem')
      throw new RateLimitError('Túl sok kérés erről a gépről — várj egy kicsit.', {
        retryAfterSec: flood.retryAfterSec,
      })
    }

    // 2) Dolgozónkénti zárolás (employeeId + IP).
    const locked = checkLockout(employeeId, ip)
    if (locked.locked) {
      req.log.warn({ employeeId, ip, retryAfterSec: locked.retryAfterSec }, 'kiosk: zárolva')
      throw new RateLimitError(`Túl sok hibás PIN — várj ${locked.retryAfterSec} másodpercet.`, {
        retryAfterSec: locked.retryAfterSec,
      })
    }

    const db = getDb()
    const employee = db.select().from(users).where(eq(users.id, employeeId)).get()

    // 3) PIN a meglévő users.pin_hash ellen. Nem létező vagy inaktív dolgozónál
    //    is lefut egy teljes bcrypt-kör — a válaszidő nem árulja el, ki létezik.
    const ok = verifyPin(pin, employee && employee.active ? employee.pinHash : null)
    if (!ok || !employee) {
      const after = recordFailure(employeeId, ip)
      // PIN SOHA nem kerül a naplóba.
      req.log.warn({ employeeId, ip, failedCount: after.failedCount }, 'kiosk: hibás PIN')
      if (after.locked) {
        throw new RateLimitError(`Túl sok hibás PIN — várj ${after.retryAfterSec} másodpercet.`, {
          retryAfterSec: after.retryAfterSec,
        })
      }
      throw new AuthError('Hibás PIN.')
    }

    // Sikeres PIN: csak ennek a dolgozónak a számlálója nullázódik.
    clearFailures(employeeId, ip)

    // FONTOS: itt SEMMILYEN süti nem kerül beállításra — a kioszk nem nyit
    // munkamenetet. Ha ide valaha `reply.setCookie` kerül, az a tablet
    // bejelentkezve hagyását jelenti.

    const now = new Date()
    const nowIso = now.toISOString()
    const sqlite = getSqlite()
    // Az audit-szerző maga a dolgozó — a PIN épp őt azonosította.
    const actor: AuditActor = {
      userId: employee.id,
      userName: employee.name,
      requestId: getRequestId(req),
    }

    const open = db
      .select()
      .from(attendancePunches)
      .where(and(eq(attendancePunches.employeeId, employeeId), isNull(attendancePunches.outAt)))
      .get()

    if (!open) {
      // 4/a) Nincs nyitott sáv → ÉRKEZÉS: új sáv nyitása.
      const punch = {
        id: randomUUID(),
        employeeId,
        workDate: isoDate(now),
        inAt: nowIso,
        outAt: null,
        source: 'kiosk' as const,
        note: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      }
      const tx = sqlite.transaction(() => {
        db.insert(attendancePunches).values(punch).run()
        recordAudit(
          {
            entityType: 'attendancePunch',
            entityId: punch.id,
            entityName: `${employee.name} — ${punch.workDate}`,
            action: 'punchIn',
            actor,
          },
          sqlite,
        )
      })
      withBusyRetry(() => tx.immediate())
      broadcast('attendance', 'create', punch.id)

      req.log.info({ employeeId, punchId: punch.id }, 'kiosk: érkezés rögzítve')
      void reply.status(201)
      return {
        action: 'in' as const,
        punch,
        employee: { id: employee.id, name: employee.name },
        message: `Érkezés rögzítve — ${helyiIdo(now)}`,
      }
    }

    // 4/b) Van nyitott sáv → TÁVOZÁS: lezárás.
    if (nowIso <= open.inAt) {
      // Órajel-elcsúszás: a CHECK (out_at > in_at) amúgy is elutasítaná.
      req.log.warn({ employeeId, punchId: open.id, inAt: open.inAt }, 'kiosk: kilépés a belépés előtt')
      throw new ValidationError(
        'A távozás ideje nem lehet korábbi a belépésnél — ellenőrizd a gép óráját.',
        { fields: { outAt: 'A távozás nem lehet korábbi a belépésnél' } },
      )
    }

    const after = { ...open, outAt: nowIso, updatedAt: nowIso }
    const tx = sqlite.transaction(() => {
      db.update(attendancePunches)
        .set({ outAt: nowIso, updatedAt: nowIso })
        .where(eq(attendancePunches.id, open.id))
        .run()
      recordAudit(
        {
          entityType: 'attendancePunch',
          entityId: open.id,
          entityName: `${employee.name} — ${open.workDate}`,
          action: 'punchOut',
          changes: diffChanges('attendancePunch', open, after),
          actor,
        },
        sqlite,
      )
    })
    withBusyRetry(() => tx.immediate())
    broadcast('attendance', 'update', open.id)

    req.log.info({ employeeId, punchId: open.id }, 'kiosk: távozás rögzítve')
    return {
      action: 'out' as const,
      punch: after,
      employee: { id: employee.id, name: employee.name },
      message: `Távozás rögzítve — ${helyiIdo(now)}`,
    }
  })
}
