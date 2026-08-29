/**
 * Kioszk be-/kilépés rögzítése:
 *
 *   POST /api/v1/attendance/punch   body: { employeeId, pin }
 *
 * SZABÁLY: ez a végpont NEM állít be `pp_session` sütit. Egyszeri művelet — a
 * közös műhely-tablet így nem marad senki nevében bejelentkezve. (A v3.5.1
 * kioszkja semmilyen azonosítást nem kért: egy kattintás bárkinek rögzítette az
 * érkezését, mert csak az `AuthGate` védte a képernyőt.)
 *
 * SZABÁLY: a zárolás kulcsa `employeeId + IP` — a közös tableten egy ember öt
 * hibás PIN-je nem zárja ki a másik húsz dolgozót. Emellett laza IP-limit véd
 * a teljes elárasztás ellen.
 *
 * SZABÁLY: dolgozónként legfeljebb egy nyitott sáv — ezt a DB részleges unique
 * indexe (`attendance_one_open_idx`) kényszeríti ki. Ez a végső védelem a
 * versenyhelyzetes dupla nyitás ellen; a végpont a constraint-hibát fordítja le
 * barátságos magyar üzenetté.
 */
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { and, eq, isNull } from 'drizzle-orm'
import { getDb } from '../db/connection.js'
import { users, attendancePunches } from '../db/schema.js'
import { verifyPin } from '../lib/passwords.js'
import { checkIpFlood, checkLockout, clearFailures, recordFailure } from '../lib/lockout.js'
import { sendError, zodFields } from '../lib/errors.js'

const punchBodySchema = z.object({
  employeeId: z.string().uuid('Érvénytelen dolgozó-azonosító'),
  pin: z.string().regex(/^\d{4,8}$/, 'A PIN 4–8 számjegy'),
})

/** A belépés napja HELYI idő szerint (`YYYY-MM-DD`). A TZ-t a config állítja be. */
function helyiMunkanap(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Helyi óra:perc a visszajelző üzenethez. */
function helyiIdo(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

/** better-sqlite3 hibakód kiolvasása típusbiztosan. */
function sqliteCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code ?? '')
    : ''
}

export async function attendancePunchRoutes(app: FastifyInstance): Promise<void> {
  app.post('/attendance/punch', async (req, reply) => {
    const parsed = punchBodySchema.safeParse(req.body)
    if (!parsed.success) {
      return sendError(reply, 'VALIDATION', 'Érvénytelen kérés', {
        fields: zodFields(parsed.error),
      })
    }
    const { employeeId, pin } = parsed.data
    const ip = req.ip

    // 1) Laza IP-limit: csak a teljes elárasztás ellen.
    const flood = checkIpFlood(ip)
    if (flood.locked) {
      req.log.warn({ ip, count: flood.failedCount }, 'kiosk: IP-elárasztás védelem')
      return sendError(reply, 'RATE_LIMIT', 'Túl sok kérés erről a gépről — várj egy kicsit', {
        retryAfterSec: flood.retryAfterSec,
      })
    }

    // 2) Dolgozónkénti zárolás (employeeId + IP).
    const locked = checkLockout(employeeId, ip)
    if (locked.locked) {
      req.log.warn({ employeeId, ip, retryAfterSec: locked.retryAfterSec }, 'kiosk: zárolva')
      return sendError(
        reply,
        'RATE_LIMIT',
        `Túl sok hibás PIN — várj ${locked.retryAfterSec} másodpercet`,
        { retryAfterSec: locked.retryAfterSec },
      )
    }

    const db = getDb()
    const employee = db.select().from(users).where(eq(users.id, employeeId)).get()

    // 3) PIN ellenőrzése a meglévő users.pin_hash bcrypt-hasheléssel.
    //    Nem létező vagy inaktív dolgozónál is lefut egy teljes bcrypt-kör.
    const ok = verifyPin(pin, employee && employee.active ? employee.pinHash : null)
    if (!ok || !employee) {
      const after = recordFailure(employeeId, ip)
      // PIN SOHA nem kerül a naplóba.
      req.log.warn({ employeeId, ip, failedCount: after.failedCount }, 'kiosk: hibás PIN')
      if (after.locked) {
        return sendError(
          reply,
          'RATE_LIMIT',
          `Túl sok hibás PIN — várj ${after.retryAfterSec} másodpercet`,
          { retryAfterSec: after.retryAfterSec },
        )
      }
      return sendError(reply, 'AUTH', 'Hibás PIN')
    }

    // Sikeres PIN: csak ennek a dolgozónak a számlálója nullázódik.
    clearFailures(employeeId, ip)

    // FONTOS: itt SEMMILYEN süti nem kerül beállításra — a kioszk nem nyit
    // munkamenetet. Ha ide valaha `reply.setCookie` kerül, az a tablet
    // bejelentkezve hagyását jelenti.

    const now = new Date()
    const nowIso = now.toISOString()

    const open = db
      .select()
      .from(attendancePunches)
      .where(and(eq(attendancePunches.employeeId, employeeId), isNull(attendancePunches.outAt)))
      .get()

    try {
      if (!open) {
        // 4/a) Nincs nyitott sáv → ÉRKEZÉS: új sáv nyitása.
        const punch = {
          id: randomUUID(),
          employeeId,
          workDate: helyiMunkanap(now),
          inAt: nowIso,
          outAt: null,
          source: 'kiosk',
          note: '',
          createdAt: nowIso,
          updatedAt: nowIso,
        }
        db.insert(attendancePunches).values(punch).run()
        req.log.info({ employeeId, punchId: punch.id }, 'kiosk: érkezés rögzítve')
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
        return sendError(
          reply,
          'PRECONDITION',
          'A távozás ideje nem lehet korábbi a belépésnél — ellenőrizd a gép óráját',
        )
      }

      db.update(attendancePunches)
        .set({ outAt: nowIso, updatedAt: nowIso })
        .where(eq(attendancePunches.id, open.id))
        .run()

      req.log.info({ employeeId, punchId: open.id }, 'kiosk: távozás rögzítve')
      return {
        action: 'out' as const,
        punch: { ...open, outAt: nowIso, updatedAt: nowIso },
        employee: { id: employee.id, name: employee.name },
        message: `Távozás rögzítve — ${helyiIdo(now)}`,
      }
    } catch (err) {
      const code = sqliteCode(err)
      if (code === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT_PRIMARYKEY') {
        // A részleges unique index fogta meg a versenyhelyzetes dupla nyitást.
        req.log.warn({ err, employeeId }, 'kiosk: dupla nyitott sáv elutasítva')
        return sendError(
          reply,
          'CONFLICT',
          'Ennek a dolgozónak már van nyitott munkaidő-sávja — frissítsd az oldalt, és a Távozás gombbal zárd le',
        )
      }
      if (code === 'SQLITE_CONSTRAINT_CHECK') {
        req.log.warn({ err, employeeId }, 'kiosk: CHECK megsértve')
        return sendError(
          reply,
          'PRECONDITION',
          'A távozás ideje nem lehet korábbi a belépésnél — ellenőrizd a gép óráját',
        )
      }
      // Nyers SQLite-üzenet soha nem megy ki a kliensnek.
      req.log.error({ err, employeeId }, 'kiosk: rögzítés sikertelen')
      return sendError(reply, 'INTERNAL', 'A rögzítés nem sikerült, próbáld újra')
    }
  })
}
