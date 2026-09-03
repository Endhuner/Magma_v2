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

/* ------------------------------------------------------------------ *
 * Készlet-kulcsok (10. terv 2. feladat)
 * ------------------------------------------------------------------ */

/** A polc-nézet állvány-konfigurációjának kulcsa. */
export const WAREHOUSE_RACKS_KEY = 'warehouse-racks'

export const warehouseRacksSchema = z.array(
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    levels: z.number().int().min(1).max(20),
    binsPerLevel: z.number().int().min(1).max(50),
  }),
)

export type WarehouseRacks = z.infer<typeof warehouseRacksSchema>

/**
 * Alapérték: üres — a valós adatban a kulcs testreszabva ÁT VAN migrálva
 * (A/B/C állvány, 4×3). Polc-szerkesztő UI nem épül (YAGNI): adminnak ott a
 * PUT /settings/warehouse-racks.
 */
export function getWarehouseRacks(log?: FastifyBaseLogger): WarehouseRacks {
  return readSetting(WAREHOUSE_RACKS_KEY, warehouseRacksSchema, [], log)
}

export function saveWarehouseRacks(value: unknown, actor?: AuditActor): WarehouseRacks {
  return writeSetting(WAREHOUSE_RACKS_KEY, warehouseRacksSchema, value, actor)
}

/* ------------------------------------------------------------------ *
 * Cégadat (feladó) — 10. terv 7. feladat
 * ------------------------------------------------------------------ */

/** A saját cég (feladó) beállítás-kulcsa. */
export const COMPANY_KEY = 'company'

/** A v3 beégetett feladó-adata — ez az alapérték, amíg az admin nem ír felül. */
export const DEFAULT_COMPANY = {
  name: 'Magma Kft',
  address: 'H-1211 Budapest, Déli utca 13.',
  city: 'Budapest',
  country: 'Magyarország',
  taxNumber: 'HU10368152-2-43',
}

export type CompanyInfo = typeof DEFAULT_COMPANY

/** Írás-séma: a név kötelező, ismeretlen mező 400 (`.strict()`). */
export const companySchema = z
  .object({
    name: z.string().min(1).max(200),
    address: z.string().max(200),
    city: z.string().max(100),
    country: z.string().max(100),
    taxNumber: z.string().max(50),
  })
  .strict()

/**
 * A feladó MAI adata — a pecsét (`sequenceStamp`) is ezt fagyasztja a jegyre,
 * a papír pedig ebből kapja a `sender*` mezőket (`templateRender`).
 *
 * OLVASÁSKOR engedékeny: a tárolt blob RÉSZLEGES is lehet (a 0008 előtti kézi
 * beállítások), a hiányzó mezőket az alapérték tölti — sérült JSON-nál WARN és
 * teljes alapérték. Nyomtatás közben a beégetett feladó jobb, mint a bukás.
 *
 * A `.strip()` KELL: a `.partial()` örökölné az írási út `.strict()`-jét, és egy
 * IDEGEN kulcsot (pl. kézzel beírt `email`) tartalmazó blobnál az egész olvasás
 * elbukna — a rendszer némán a TELJES beégetett alapértékre esne vissza, azaz a
 * mentett cégnév eltűnne a nyomtatott bizonylatról. Így az ismeretlen kulcs
 * kiesik, a mentett mezők megmaradnak. (Az írási út `.strict()`-je marad.)
 */
export function companyInfo(log?: FastifyBaseLogger): CompanyInfo {
  return {
    ...DEFAULT_COMPANY,
    ...readSetting(COMPANY_KEY, companySchema.partial().strip(), {}, log),
  }
}

/** A cégadat mentése. A már pecsételt bizonylatokat NEM érinti (0008). */
export function saveCompany(value: unknown, actor?: AuditActor): CompanyInfo {
  return writeSetting(COMPANY_KEY, companySchema, value, actor)
}

/**
 * Anyag-könyvelési vízválasztó tételenként: { itemId → YYYY-MM-DD }. Az élő
 * becslés csak az ENNÉL KÉSŐBBI műszakokat számolja fogyásnak (63. döntés).
 *
 * BELSŐ kulcs: a routes/settings SETTINGS map-jébe NEM kerül be (ismeretlen
 * kulcs ott 404 marad) — kizárólag a material-status/material-action végpont
 * olvassa/írja.
 */
export const MATERIAL_BOOKED_THROUGH_KEY = 'material-booked-through'

export const materialBookedThroughSchema = z.record(
  z.string(),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
)

export type MaterialBookedThrough = z.infer<typeof materialBookedThroughSchema>

export function getMaterialBookedThrough(log?: FastifyBaseLogger): MaterialBookedThrough {
  return readSetting(MATERIAL_BOOKED_THROUGH_KEY, materialBookedThroughSchema, {}, log)
}

export function saveMaterialBookedThrough(
  value: unknown,
  actor?: AuditActor,
): MaterialBookedThrough {
  return writeSetting(MATERIAL_BOOKED_THROUGH_KEY, materialBookedThroughSchema, value, actor)
}

/**
 * Munkanap-függvény a tárolt naptárból. A jelenlét-route-ok EZT adják át a
 * `dayBreakdown` / `monthlySummary` / `workdaysBetween` hívásoknak — nem a
 * `DEFAULT_WORK_CALENDAR`-t.
 */
export function getWorkdayFn(log?: FastifyBaseLogger): WorkdayFn {
  return workdayFnFor(getWorkCalendar(log))
}
