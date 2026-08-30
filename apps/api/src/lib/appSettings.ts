/**
 * `app_settings` — alkalmazás-szintű kulcs-érték tár olvasása/írása.
 *
 * A rés-lista 15. tétele: a jelenlét-számítómag PARAMÉTERKÉNT kapja a
 * beállítást (`AttendanceSettings`) és a munkanaptárat (`WorkCalendarSettings`),
 * de eddig senki nem töltötte be őket — így a rendszer mindig a
 * `DEFAULT_ATTENDANCE_SETTINGS`-szel számolt volna, akármit állít be az admin.
 * Ez a modul az a hiányzó betöltő.
 *
 * SZABÁLY (bizalmi határ): a TÁROLT blobot Zod validálja, mert a JSON bármikor
 * sérülhet (kézi DB-szerkesztés, régi séma, félbeszakadt migráció).
 *  - OLVASÁSKOR a sérült blob NEM dob: WARN-t naplózunk és az alapértékkel
 *    számolunk tovább, különben egyetlen rossz sor megbénítaná az egész
 *    jelenlét-modult (a napi listát, a havi ívet, az exportot).
 *  - ÍRÁSKOR viszont szigorúan validálunk és `ValidationError`-t dobunk —
 *    érvénytelen beállítás nem KERÜLHET be a tárba. Így a sérült érték csak
 *    kívülről juthat a DB-be, és onnan is csak egyszer okoz zajt.
 *
 * SZABÁLY (kemény invariáns, doc2): ha nem tudunk auditálni, adatot sem írunk.
 * A `writeSetting` ezért a beállítás mentését és az audit-bejegyzést EGY
 * tranzakcióban futtatja — a `recordAudit` dobása visszagörgeti a mentést is.
 *
 * SZABÁLY: minden felhasználói szöveg magyar; a `console.*` tilos, a naplózás
 * a hívótól kapott pino-példányon megy.
 */
import { eq } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import { z } from 'zod'
import {
  DEFAULT_ATTENDANCE_SETTINGS,
  DEFAULT_WORK_CALENDAR,
  workdayFnFor,
  type AttendanceSettings,
  type WorkCalendarSettings,
  type WorkdayFn,
} from '@produktivpro/contracts'
import { getDb, getSqlite } from '../db/connection.js'
import { appSettings } from '../db/schema.js'
import { type AuditActor, recordAudit, systemActor } from './auditService.js'
import { ValidationError, withBusyRetry, zodIssuesToFields } from './errors.js'

/** A jelenlét-pótlékok beállítás-kulcsa az `app_settings` táblában. */
export const ATTENDANCE_SETTINGS_KEY = 'attendance-settings'

/** A munkanaptár beállítás-kulcsa az `app_settings` táblában. */
export const WORK_CALENDAR_KEY = 'work-calendar'

/** `YYYY-MM-DD` — a naptár kézi kivétel-listáinak alakja. */
const isoDateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Dátum kell, ÉÉÉÉ-HH-NN alakban')

/**
 * A pótlék-beállítás sémája.
 *
 * A `z.ZodType<AttendanceSettings>` annotáció NEM dísz: ha a szerződés-típus
 * bővül egy mezővel, ez a sor fordítási hibát ad, tehát a séma nem tud némán
 * elmaradni a típustól.
 */
export const attendanceSettingsSchema: z.ZodType<AttendanceSettings> = z.object({
  afternoonStartHour: z.number().int().min(0).max(23),
  afternoonMultiplier: z.number().min(1).max(10),
  nightStartHour: z.number().int().min(0).max(23),
  nightEndHour: z.number().int().min(0).max(23),
  nightMultiplier: z.number().min(1).max(10),
  weekendMultiplier: z.number().min(1).max(10),
  yearlyLeaveDays: z.number().int().min(0).max(365),
})

/** A munkanaptár sémája. */
export const workCalendarSchema: z.ZodType<WorkCalendarSettings> = z.object({
  workdays: z.array(z.number().int().min(0).max(6)).max(7),
  observeHolidays: z.boolean(),
  extraWorkdays: z.array(isoDateString).max(400),
  extraOffdays: z.array(isoDateString).max(400),
})

/**
 * Egy beállítás beolvasása. Hiányzó kulcs, hibás JSON vagy séma-eltérés esetén
 * az alapérték jön vissza — WARN naplósor kíséretében.
 *
 * ponytail: nincs memóriabeli gyorsítótár. Ez egy elsődleges-kulcsos SQLite
 * pont-olvasás (mikroszekundum), a cache viszont érvénytelenítést és a több
 * folyamat közti elcsúszás kockázatát hozná. Ha egyszer profilban látszik,
 * a `updatedAt` oszlop már itt van a verzió-alapú cache-hez.
 */
export function readSetting<T>(
  key: string,
  schema: z.ZodType<T>,
  fallback: T,
  log?: FastifyBaseLogger,
): T {
  const row = getDb().select().from(appSettings).where(eq(appSettings.key, key)).get()
  if (!row) return fallback

  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(row.value)
  } catch (err) {
    log?.warn({ err, key }, `[beallitasok] a(z) '${key}' kulcs értéke nem érvényes JSON — alapérték`)
    return fallback
  }

  const result = schema.safeParse(parsedJson)
  if (!result.success) {
    log?.warn(
      { key, fields: zodIssuesToFields(result.error.issues) },
      `[beallitasok] a(z) '${key}' kulcs tartalma nem felel meg a sémának — alapérték`,
    )
    return fallback
  }
  return result.data
}

/**
 * Egy beállítás mentése. Érvénytelen érték `ValidationError`-t dob (400), a
 * `fields` térképpel — az űrlap ebből festi pirosra a hibás mezőt.
 *
 * Az `actor` alapértéke a rendszer-szerző: így a bootstrap és a
 * háttérfeladatok hívása is auditált, üres szerző nélkül. A Beállítások-route
 * `auditActorFrom(req)`-et ad át.
 */
export function writeSetting<T>(
  key: string,
  schema: z.ZodType<T>,
  value: unknown,
  actor: AuditActor = systemActor(),
): T {
  const result = schema.safeParse(value)
  if (!result.success) {
    throw new ValidationError('A beállítás értéke érvénytelen.', {
      fields: zodIssuesToFields(result.error.issues),
      context: { key },
    })
  }

  const serialized = JSON.stringify(result.data)
  const now = new Date().toISOString()
  const db = getDb()
  const sqlite = getSqlite()

  // A mentés és az audit-bejegyzés EGY tranzakcióban: vagy mindkettő megvan,
  // vagy egyik sem. A `changes` szándékosan nincs kitöltve — a beállítás-blob
  // mező-szintű diffje olvashatatlan naplót adna; a `notes` a kulcsot rögzíti.
  const tx = sqlite.transaction(() => {
    db.insert(appSettings)
      .values({ key, value: serialized, updatedAt: now })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: serialized, updatedAt: now },
      })
      .run()
    recordAudit(
      {
        entityType: 'appSetting',
        entityId: key,
        entityName: key,
        action: 'update',
        // Az `update` üres `changes`-szel nem írna sort (ld. auditService), a
        // beállítás-mentés viszont esemény — ezért egyetlen, kész változás megy.
        changes: [{ field: 'value', label: 'Érték', before: '(korábbi)', after: serialized }],
        actor,
      },
      sqlite,
    )
  })
  withBusyRetry(() => tx.immediate())
  return result.data
}

/** A hatályos pótlék-beállítás. Ezt kapja paraméterként a számítómag. */
export function getAttendanceSettings(log?: FastifyBaseLogger): AttendanceSettings {
  return readSetting(
    ATTENDANCE_SETTINGS_KEY,
    attendanceSettingsSchema,
    DEFAULT_ATTENDANCE_SETTINGS,
    log,
  )
}

/** A pótlék-beállítás mentése. */
export function saveAttendanceSettings(value: unknown, actor?: AuditActor): AttendanceSettings {
  return writeSetting(ATTENDANCE_SETTINGS_KEY, attendanceSettingsSchema, value, actor)
}

/** A hatályos munkanaptár. */
export function getWorkCalendar(log?: FastifyBaseLogger): WorkCalendarSettings {
  return readSetting(WORK_CALENDAR_KEY, workCalendarSchema, DEFAULT_WORK_CALENDAR, log)
}

/** A munkanaptár mentése. */
export function saveWorkCalendar(value: unknown, actor?: AuditActor): WorkCalendarSettings {
  return writeSetting(WORK_CALENDAR_KEY, workCalendarSchema, value, actor)
}

/**
 * Munkanap-függvény a tárolt naptárból. A jelenlét-route-ok EZT adják át a
 * `dayBreakdown` / `monthlySummary` / `workdaysBetween` hívásoknak — nem a
 * `DEFAULT_WORK_CALENDAR`-t.
 */
export function getWorkdayFn(log?: FastifyBaseLogger): WorkdayFn {
  return workdayFnFor(getWorkCalendar(log))
}
