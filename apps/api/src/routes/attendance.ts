/**
 * Jelenlét-sávok backendje a kioszk-végponton túl (rés-lista 12. tétel).
 *
 *   GET    /api/v1/attendance                 — Napi lista (admin)
 *   PATCH  /api/v1/attendance/:id             — sáv javítása ID alapján (admin)
 *   DELETE /api/v1/attendance/:id             — sáv törlése ID alapján (admin)
 *   GET    /api/v1/attendance/month           — Havi ív adatai
 *   GET    /api/v1/attendance/kiosk           — kioszk-rács (session nélkül)
 *   POST   /api/v1/attendance/offline-punch   — offline sor visszajátszása
 *                                               (kioszk-eszközkód VAGY munkamenet;
 *                                                ld. `offlinePunchGuard`)
 *
 * A PIN-es rögzítést NEM ez a fájl végzi: az a `routes/attendancePunch.ts`
 * `POST /api/v1/attendance/punch` végpontja (kioszk, PIN-nel, session nélkül).
 *
 * SZABÁLY (spec 5.4): a szerkesztés és a törlés **`id` alapján** megy. A TIR 3.1
 * `PUT /{index}` / `DELETE /{index}` megoldása a lista pillanatnyi rendezésétől
 * függött: két egyidejű szerkesztő más sort talált el, mint amit a felületen
 * kijelölt. Ezt nem vesszük át.
 *
 * SZABÁLY (spec 5.2): a 16 óránál régebbi nyitott sáv figyelmeztető jelzést kap
 * (`openTooLong`), de **nem záródik automatikusan** — az automatikus lezárás
 * kitalált távozási időt írna a HR-adatba, ami adathamisítás. Csak ember
 * javíthatja, a PATCH-en keresztül.
 *
 * SZABÁLY (spec 5.5): a havi ívet admin bárkiről lekérheti, operátor KIZÁRÓLAG
 * a sajátját — és az `employeeId` ilyenkor a JWT-ből jön, nem a kérésből. Kézzel
 * írt URL-lel sem lehet más ívét megnézni: eltérő `employeeId` → 403.
 *
 * SZABÁLY (00-dontesek 2. + rés-lista 7.): a PATCH KÖTELEZŐEN verziófejlécet
 * vár (`x-if-unmodified-since`) — hiányzik → 428, ütközik → 409. A jelenlét is
 * a közös `assertVersionMatches`-t hívja, nem saját ellenőrzést.
 *
 * SZABÁLY (rés-lista 3., kemény invariáns): minden mutáció ugyanabban a
 * tranzakcióban auditál. A törlés a közös `moveToTrash`-en megy, ami a
 * lomtárazást, a törlést és az audit-írást egyben végzi.
 */
import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyRequest,
  preHandlerAsyncHookHandler,
} from 'fastify'
import { randomUUID } from 'node:crypto'
import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import { z } from 'zod'
import {
  dayBreakdown,
  dayMinutes,
  formatMinutes,
  isoDate,
  monthlySummary,
  usedLeaveWorkdays,
  weightedMinutes,
  type AttendanceSettings,
  type Breakdown,
  type WorkdayFn,
} from '@produktivpro/contracts'
import { getDb, getSqlite } from '../db/connection.js'
import { PUNCH_SOURCES, attendancePunches, leaveRequests, users } from '../db/schema.js'
import { getAttendanceSettings, getWorkdayFn } from '../lib/appSettings.js'
import { auditActorFrom, diffChanges, recordAudit, type AuditActor } from '../lib/auditService.js'
import { requireAuth, requireRole } from '../lib/authGuards.js'
import { hasKioskTokenHeader, verifyKioskToken } from '../lib/kioskToken.js'
import { requirePermission } from '../lib/permissions.js'
import { getRequestId } from '../lib/requestContext.js'
import { assertVersionMatches } from '../lib/concurrency.js'
import { likeNeedle } from '../lib/crudFactory.js'
import { broadcast } from '../lib/sseBroadcaster.js'
import { moveToTrash, registerTrashable } from '../lib/trashService.js'
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  withBusyRetry,
} from '../lib/errors.js'

/**
 * A sáv lomtárazható. A regisztráció a modul betöltésekor fut — a
 * `trashService` innen tudja, melyik táblából és melyik oszlopból dolgozzon.
 * A `work_date` a névoszlop: a sávnak nincs saját neve, a lomtár-listán a
 * „Jelenléti sáv — 2026-08-03" alak a leginkább beazonosítható.
 */
registerTrashable('attendancePunch', { table: 'attendance_punches', nameColumn: 'work_date' })

/**
 * Ennyi óra után kap figyelmeztetést a nyitott sáv (elfelejtett kijelentkezés).
 * Egyetlen forrás: a lista és a havi ív is ezt használja.
 */
export const STALE_OPEN_HOURS = 16

const STALE_OPEN_MS = STALE_OPEN_HOURS * 60 * 60 * 1000

const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/
const isoDateField = z.string().regex(isoDatePattern, 'Dátum kell, ÉÉÉÉ-HH-NN alakban')
const isoInstantField = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Érvénytelen időbélyeg')

/**
 * A Napi lista lekérdező-paraméterei.
 *
 * A nevek a terv 2.2.3 pontjának KÖZÖS lista-konvencióját követik
 * (`q` / `from` / `to` / `status` / `limit` / `offset`), hogy a jelenlétnek ne
 * legyen saját paraméter-nyelvjárása a többi listához képest.
 *
 * A `status` értékkészlete a jelenlét sajátja: `mind | bent | lezart` — és
 * KIZÁRÓLAG ez (40. döntés). Az `open`/`closed` alias egy nem létező hívó
 * kedvéért élt volna; két elfogadott név egy fogalomra azt jelenti, hogy a
 * következő olvasó két helyen keresi az igazságot.
 */
export const attendanceListQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  from: isoDateField.optional(),
  to: isoDateField.optional(),
  status: z.enum(['mind', 'bent', 'lezart']).default('mind'),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
  offset: z.coerce.number().int().min(0).default(0),
})

export type AttendanceListQuery = z.infer<typeof attendanceListQuerySchema>

/** Egy sor a Napi listán — a spec 5.4 oszlopainak pontos megfelelője. */
export interface AttendanceListItem {
  id: string
  employeeId: string
  employeeName: string
  workDate: string
  inAt: string
  outAt: string | null
  source: string
  note: string
  /** Ennek a SÁVNAK a hossza percben (nyitott sávnál `now`-ig). */
  durationMinutes: number
  /** A dolgozó ADOTT NAPI összes perce — a „Nap össz." oszlop. */
  dayTotalMinutes: number
  open: boolean
  /** 16 óránál régebben nyitott sáv: valószínűleg elfelejtett kijelentkezés. */
  openTooLong: boolean
  createdAt: string
  /** A verzió is: a PATCH ezt küldi vissza `x-if-unmodified-since` fejlécben. */
  updatedAt: string
}

export interface AttendanceListResult {
  items: AttendanceListItem[]
  /** A szűrőknek megfelelő ÖSSZES sáv száma (nem csak a lapon lévőké). */
  total: number
  /**
   * Hány dolgozó van éppen bent — a fejléc „Bent: N fő" jelzője. Szándékosan
   * FÜGGETLEN a szűrőktől: a „most bent lévők" a teljes üzemre értendő, nem
   * arra a névre vagy dátumsávra, amit a felhasználó épp beállított.
   */
  openCount: number
}

/**
 * Egy sáv → lista-sor. A 44. rés döntése: a PATCH is EZT az alakot adja
 * vissza, nem a nyers `punch` sort — a `dayTotalMinutes` és az `employeeName`
 * nélkül a Napi lista sora félig üresen frissülne a javítás után.
 */
export function toListItem(
  punch: typeof attendancePunches.$inferSelect,
  employeeName: string,
  dayTotalMinutes: number,
  now: Date = new Date(),
): AttendanceListItem {
  const open = punch.outAt === null
  return {
    id: punch.id,
    employeeId: punch.employeeId,
    employeeName,
    workDate: punch.workDate,
    inAt: punch.inAt,
    outAt: punch.outAt,
    source: punch.source,
    note: punch.note,
    durationMinutes: dayMinutes([punch], now),
    dayTotalMinutes,
    open,
    openTooLong: open && now.getTime() - Date.parse(punch.inAt) >= STALE_OPEN_MS,
    createdAt: punch.createdAt,
    updatedAt: punch.updatedAt,
  }
}

/** A szűrőkből épített WHERE — a lista, a darabszám és az export is ezt hívja. */
function listFilters(query: AttendanceListQuery): SQL | undefined {
  const parts: SQL[] = []
  if (query.q) {
    // A minta-escape a crudFactory `likeNeedle`-je — a `%`/`_`/`\` a keresett
    // szöveg része marad, nem helyettesítő. ponytail: a `lower()`+LIKE az
    // SQLite-ban csak ASCII-ra kis/nagybetű-független; ha az ékezetes
    // névkeresés kevés lesz, a felső korlát az ICU-bővítmény vagy egy
    // normalizált `name_search` oszlop.
    parts.push(sql`lower(${users.name}) LIKE ${likeNeedle(query.q)} ESCAPE '\\'`)
  }
  if (query.from) parts.push(gte(attendancePunches.workDate, query.from))
  if (query.to) parts.push(lte(attendancePunches.workDate, query.to))
  if (query.status === 'bent') parts.push(isNull(attendancePunches.outAt))
  if (query.status === 'lezart') parts.push(isNotNull(attendancePunches.outAt))
  return parts.length > 0 ? and(...parts) : undefined
}

/**
 * A Napi lista adatai. Külön exportált függvény, mert az Excel-export
 * (`routes/attendanceExport.ts`) UGYANEZT a szűrést használja — két
 * implementáció garantáltan szétcsúszna, és az export mást mutatna, mint a
 * képernyő.
 */
export function fetchAttendanceList(
  query: AttendanceListQuery,
  now: Date = new Date(),
): AttendanceListResult {
  const db = getDb()
  const where = listFilters(query)

  const rows = db
    .select({
      punch: attendancePunches,
      employeeName: users.name,
    })
    .from(attendancePunches)
    .innerJoin(users, eq(users.id, attendancePunches.employeeId))
    .where(where)
    .orderBy(desc(attendancePunches.workDate), desc(attendancePunches.inAt))
    .limit(query.limit)
    .offset(query.offset)
    .all()

  const totalRow = db
    .select({ n: count() })
    .from(attendancePunches)
    .innerJoin(users, eq(users.id, attendancePunches.employeeId))
    .where(where)
    .get()

  const openRow = db
    .select({ n: count() })
    .from(attendancePunches)
    .where(isNull(attendancePunches.outAt))
    .get()

  // „Nap össz." — a lapon szereplő (dolgozó, nap) párokhoz tartozó ÖSSZES sáv
  // kell hozzá, nem csak azok, amik a lapra fértek. Ezért egy második, szűk
  // lekérdezés megy a lapon előforduló dolgozókra és napokra.
  const employeeIds = [...new Set(rows.map((r) => r.punch.employeeId))]
  const workDates = [...new Set(rows.map((r) => r.punch.workDate))]
  const dayTotals = new Map<string, number>()
  if (employeeIds.length > 0 && workDates.length > 0) {
    const dayRows = db
      .select({
        employeeId: attendancePunches.employeeId,
        workDate: attendancePunches.workDate,
        inAt: attendancePunches.inAt,
        outAt: attendancePunches.outAt,
      })
      .from(attendancePunches)
      .where(
        and(
          inArray(attendancePunches.employeeId, employeeIds),
          inArray(attendancePunches.workDate, workDates),
        ),
      )
      .all()
    for (const r of dayRows) {
      const key = `${r.employeeId}|${r.workDate}`
      dayTotals.set(key, (dayTotals.get(key) ?? 0) + dayMinutes([r], now))
    }
  }

  const items: AttendanceListItem[] = rows.map(({ punch, employeeName }) =>
    toListItem(punch, employeeName, dayTotals.get(`${punch.employeeId}|${punch.workDate}`) ?? 0, now),
  )

  return { items, total: totalRow?.n ?? 0, openCount: openRow?.n ?? 0 }
}

// ── Havi ív ────────────────────────────────────────────────────────────────

const monthQuerySchema = z.object({
  // `min(1)`, nem `uuid()` — az azonosító-tér a `users.id`, aminek a
  // fejlesztői bypass-sora (`dev-admin`) nem UUID (ld. attendancePunch.ts).
  employeeId: z.string().min(1, 'Érvénytelen dolgozó-azonosító').optional(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'A hónap alakja ÉÉÉÉ-HH'),
})

/** A hónap első és utolsó napja `YYYY-MM-DD` alakban. */
function monthRange(month: string): { first: string; last: string } {
  const [y, m] = month.split('-').map(Number) as [number, number]
  // A 0. nap az előző hónap utolsó napja — így nem kell hónaphossz-táblázat.
  const lastDay = new Date(y, m, 0).getDate()
  return { first: `${month}-01`, last: `${month}-${String(lastDay).padStart(2, '0')}` }
}

/** A hónap napjai `YYYY-MM-DD` listaként. */
function monthDays(month: string): string[] {
  const { last } = monthRange(month)
  const lastDay = Number(last.slice(8))
  return Array.from({ length: lastDay }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
}

export interface MonthSheetDay {
  date: string
  workday: boolean
  punches: Array<{
    id: string
    inAt: string
    outAt: string | null
    source: string
    note: string
    open: boolean
    openTooLong: boolean
    /** true, ha a sáv átnyúlik a következő naptári napra — a UI `(+1)` jelölése. */
    spillsToNextDay: boolean
    /** A sáv verziója — a havi ívről indított javítás is ezt küldi fejlécben. */
    updatedAt: string
  }>
  minutes: number
  /** `ó:pp` — a felület és a nyomtatott ív ugyanazt a formázást használja. */
  minutesLabel: string
  breakdown: Breakdown
  weighted: number
  /** `'approved' | 'pending' | null` — a sor háttérszínét ez adja. */
  leaveStatus: string | null
}

/**
 * Egy dolgozó egy hónapjának adatai: naponkénti bontás + havi összesítő +
 * éves szabadságkeret-állás.
 */
export function fetchMonthSheet(
  employeeId: string,
  month: string,
  settings: AttendanceSettings,
  workdayFn: WorkdayFn,
  now: Date = new Date(),
): {
  employee: { id: string; name: string }
  month: string
  days: MonthSheetDay[]
  summary: ReturnType<typeof monthlySummary>
  leave: { yearlyLeaveDays: number; usedWorkdays: number; remainingWorkdays: number }
} {
  const db = getDb()
  const employee = db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.id, employeeId))
    .get()
  if (!employee) throw new NotFoundError('A dolgozó nem található.')

  const { first, last } = monthRange(month)
  const punches = db
    .select()
    .from(attendancePunches)
    .where(
      and(
        eq(attendancePunches.employeeId, employeeId),
        gte(attendancePunches.workDate, first),
        lte(attendancePunches.workDate, last),
      ),
    )
    .orderBy(attendancePunches.workDate, attendancePunches.inAt)
    .all()

  const year = Number(month.slice(0, 4))
  const yearLeaves = db
    .select({
      fromDate: leaveRequests.fromDate,
      toDate: leaveRequests.toDate,
      status: leaveRequests.status,
    })
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.employeeId, employeeId),
        lte(leaveRequests.fromDate, `${year}-12-31`),
        gte(leaveRequests.toDate, `${year}-01-01`),
      ),
    )
    .all()

  const byDate = new Map<string, typeof punches>()
  for (const p of punches) {
    const bucket = byDate.get(p.workDate)
    if (bucket) bucket.push(p)
    else byDate.set(p.workDate, [p])
  }

  const days: MonthSheetDay[] = monthDays(month).map((date) => {
    const dayPunches = byDate.get(date) ?? []
    const breakdown = dayBreakdown(dayPunches, workdayFn, settings, now)
    const minutes = dayMinutes(dayPunches, now)
    // A jóváhagyott kérelem erősebb jelzés, mint a függő — az első nyer.
    const covering = yearLeaves.filter((l) => l.fromDate <= date && date <= l.toDate)
    const leaveStatus =
      covering.find((l) => l.status === 'approved')?.status ??
      covering.find((l) => l.status === 'pending')?.status ??
      null
    return {
      date,
      workday: workdayFn(date),
      punches: dayPunches.map((p) => {
        const open = p.outAt === null
        return {
          id: p.id,
          inAt: p.inAt,
          outAt: p.outAt,
          source: p.source,
          note: p.note,
          open,
          openTooLong: open && now.getTime() - Date.parse(p.inAt) >= STALE_OPEN_MS,
          spillsToNextDay: p.outAt !== null && isoDate(new Date(p.outAt)) !== date,
          updatedAt: p.updatedAt,
        }
      }),
      minutes,
      minutesLabel: formatMinutes(minutes),
      breakdown,
      weighted: weightedMinutes(breakdown, settings),
      leaveStatus,
    }
  })

  const usedWorkdays = usedLeaveWorkdays(yearLeaves, year, workdayFn)
  return {
    employee,
    month,
    days,
    summary: monthlySummary(punches, workdayFn, settings),
    leave: {
      yearlyLeaveDays: settings.yearlyLeaveDays,
      usedWorkdays,
      remainingWorkdays: settings.yearlyLeaveDays - usedWorkdays,
    },
  }
}

/**
 * Kinek az ívét kérdezi a hívó — a hozzáférési szabály EGYETLEN helye.
 *
 * Admin: bárkié (`employeeId` kötelező a kérésben). Bárki más: kizárólag a
 * sajátja, és az azonosító a JWT-ből jön. Ha a kérés MÁS azonosítót ad meg,
 * az nem elnézés, hanem próbálkozás → 403, nem csendes felülírás.
 */
function resolveSheetEmployeeId(
  user: { id: string; role: string },
  requested: string | undefined,
  log: FastifyBaseLogger,
): string {
  if (user.role === 'admin') {
    if (!requested) {
      throw new ValidationError('Hiányzik a dolgozó azonosítója.', {
        fields: { employeeId: 'Kötelező mező' },
      })
    }
    return requested
  }
  if (requested && requested !== user.id) {
    log.warn(
      { userId: user.id, role: user.role, requested },
      'jelenlét: idegen havi ív lekérése megtagadva',
    )
    throw new ForbiddenError('Csak a saját havi íved nézheted meg.')
  }
  return user.id
}

// ── PATCH / DELETE ─────────────────────────────────────────────────────────

/**
 * Testvér-átfedés őre (záró kör I4). Két átfedő sáv MINDKETTŐ percei
 * beleszámítanak a napi összegbe — 09:00–12:00 mellé 10:00–11:00 négy órát ad
 * három helyett. Ez bér, tehát nem „szépséghiba".
 *
 * Fél-nyílt intervallum: a 12:00-kor záruló és a 12:00-kor kezdődő sáv NEM
 * fedi egymást (`in_at < ujOut AND (out_at IS NULL OR out_at > ujIn)`).
 *
 * A nyitott sáv jobb vége „végtelen" — a szentinel bármely valós időbélyegnél
 * későbbi, így a szöveges összehasonlítás is helyes sorrendet ad.
 *
 * SZÁNDÉKOSAN NINCS `work_date`-szűrő: az éjszakai műszak sávja a KEZDŐ nap
 * dátumát viseli (ld. `spillsToNextDay`), ezért a naptári napra szűkítő őr a
 * 23:00→07:00 sáv hajnali óráit másnapi sávnak engedte volna át — duplán
 * számolt, éjszakai pótlékkal szorzott bér. Az őr VALÓS IDŐBEN metsz, nem
 * naptári napban; a lezárt sávok alatt nincs más háló (a részleges unique
 * index csak a NYITOTT sávot fogja).
 *
 * ponytail: dolgozónként teljes előzmény, dátumhatár nélkül — az
 * `employee_id` index miatt ez pont-lekérdezés. Ha egy dolgozó sávjainak
 * száma egyszer megfájdul, a felső korlát egy ±48 órás időablak a bemenő sáv
 * körül (in_at/out_at összevetéssel) — de a `work_date` SOSEM lehet a határ.
 */
const VEGTELEN = '9999-12-31T23:59:59.999Z'

function assertNincsAtfedes(
  employeeId: string,
  ujIn: string,
  ujOut: string | null,
  kivetelId: string | null,
): void {
  const feltetelek = [
    eq(attendancePunches.employeeId, employeeId),
    lt(attendancePunches.inAt, ujOut ?? VEGTELEN),
    or(isNull(attendancePunches.outAt), gt(attendancePunches.outAt, ujIn)) as SQL,
  ]
  if (kivetelId !== null) feltetelek.push(ne(attendancePunches.id, kivetelId))

  const utkozo = getDb()
    .select({ id: attendancePunches.id })
    .from(attendancePunches)
    .where(and(...feltetelek))
    .get()
  if (utkozo) {
    throw new ValidationError('Ez a sáv átfedi a dolgozó egy másik sávját.', {
      fields: { inAt: 'Átfedő időszak' },
      context: { conflictingPunchId: utkozo.id },
    })
  }
}

const patchBodySchema = z
  .object({
    inAt: isoInstantField.optional(),
    outAt: isoInstantField.nullable().optional(),
    workDate: isoDateField.optional(),
    note: z.string().max(500).optional(),
    // 39. döntés: a `source` értékkészletének EGYETLEN forrása a schema.ts.
    source: z.enum(PUNCH_SOURCES).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Nincs módosítandó mező')

/** Az offline sor egy művelete — az alak a 37. rés döntésében rögzített. */
const offlinePunchBodySchema = z.object({
  // `min(1)`, nem `uuid()` — ld. a monthQuerySchema megjegyzését.
  employeeId: z.string().min(1, 'Érvénytelen dolgozó-azonosító'),
  tipus: z.enum(['in', 'out']),
  at: isoInstantField,
})

/**
 * Az offline-punch őre — az EGYETLEN végpont, amit a kioszk-eszközkód nyit.
 *
 * KÉT, egymást kizáró út:
 *
 *  1. ESZKÖZKÓD (`x-kiosk-token`). Ha a fejléc ott van, KIZÁRÓLAG az dönt:
 *     érvényes → tovább (a handler bárkinek engedi a bélyegzést), rossz → 403
 *     beszédes üzenettel. A rossz kódot SZÁNDÉKOSAN nem ejtjük vissza a
 *     munkamenet-útra: ha a tablet be van állítva, de a kódja elavult, azt meg
 *     kell mondani — különben a műhely csak annyit lát, hogy „nem megy", és a
 *     bélyegzés némán elveszne.
 *     A kód NEM tölti ki a `req.user`-t: munkamenet nem lesz belőle.
 *
 *  2. MUNKAMENET. A szokásos páros: `requireAuth` + a szerep-mátrix
 *     `attendance` szintje. Kódolt szerep-korlát itt már nincs — az
 *     alapértelmezett `viewer`-nek `attendance: 'none'` jár, tehát ugyanúgy
 *     403-at kap, csak most a mátrixtól (ami az admin által állítható igazság)
 *     és nem egy külön szerep-listától. A CÉLPONTOT ezután a handler szűkíti
 *     a saját azonosítóra.
 */
const KIOSK_DEVICE_FLAG = Symbol.for('produktivpro.kioskDevice')

/** Eszközkóddal jött-e a kérés (a guard jelöli meg). */
function isKioskDevice(req: FastifyRequest): boolean {
  return (req as unknown as Record<symbol, unknown>)[KIOSK_DEVICE_FLAG] === true
}

// `function`, nem nyíl: a Fastify hook-típusa `this`-t köt (a példányt), és a
// két beágyazott őrt ezzel a `this`-szel kell továbbhívni.
const offlinePunchGuard: preHandlerAsyncHookHandler = async function (req, reply) {
  if (hasKioskTokenHeader(req)) {
    if (verifyKioskToken(req)) {
      ;(req as unknown as Record<symbol, unknown>)[KIOSK_DEVICE_FLAG] = true
      return
    }
    req.log.warn({ ip: req.ip }, 'kioszk: érvénytelen eszközkód az offline visszajátszáson')
    throw new ForbiddenError(
      'A kioszk-eszközkód érvénytelen vagy visszavont. Az admin generáljon újat a Felhasználók képernyőn, és állítsd be a tableten.',
    )
  }
  const denied = await requireAuth.call(this, req, reply)
  if (denied) return denied
  return requirePermission('attendance').call(this, req, reply)
}

export async function attendanceRoutes(app: FastifyInstance): Promise<void> {
  /** Napi lista — mások munkaideje HR-adat, ezért adminjog (spec 5.5). */
  app.get('/attendance', { preHandler: [requireRole('admin'), requirePermission('attendance')] }, async (req) => {
    // 38. döntés: `parse` — a ZodError-t a közös hibakezelő fordítja borítékká.
    return fetchAttendanceList(attendanceListQuerySchema.parse(req.query))
  })

  /**
   * Havi ív. `requireAuth` és nem `requireRole('admin')`: a dolgozó a SAJÁT
   * ívét megnézheti (spec 5.5, jóváhagyott lazítás) — a szűkítést a
   * `resolveSheetEmployeeId` végzi.
   */
  app.get('/attendance/month', { preHandler: [requireAuth, requirePermission('attendance')] }, async (req) => {
    const query = monthQuerySchema.parse(req.query)
    const user = req.user
    if (!user) throw new ForbiddenError('Ehhez nincs jogosultságod.')
    const employeeId = resolveSheetEmployeeId(user, query.employeeId, req.log)
    return fetchMonthSheet(
      employeeId,
      query.month,
      getAttendanceSettings(req.log),
      getWorkdayFn(req.log),
    )
  })

  /**
   * Sáv javítása — ID alapján, sosem lista-index alapján.
   *
   * A verzióellenőrzés az ELSŐ lépés az írás előtt: hiányzó fejléc 428, eltérő
   * verzió 409 — a HR-adat felülírása nem történhet észrevétlenül.
   */
  app.patch<{ Params: { id: string } }>(
    '/attendance/:id',
    { preHandler: [requireRole('admin'), requirePermission('attendance')] },
    async (req) => {
      const body = patchBodySchema.parse(req.body)
      const db = getDb()
      const row = db
        .select({ punch: attendancePunches, employeeName: users.name })
        .from(attendancePunches)
        .innerJoin(users, eq(users.id, attendancePunches.employeeId))
        .where(eq(attendancePunches.id, req.params.id))
        .get()
      if (!row) throw new NotFoundError('A munkaidő-sáv nem található.')
      const current = row.punch

      assertVersionMatches(req, current)

      const inAt = body.inAt ?? current.inAt
      const outAt = body.outAt !== undefined ? body.outAt : current.outAt
      if (outAt !== null && Date.parse(outAt) <= Date.parse(inAt)) {
        throw new ValidationError('A távozás nem lehet korábbi a belépésnél.', {
          fields: { outAt: 'A távozás nem lehet korábbi a belépésnél' },
        })
      }
      // A `work_date` a BELÉPÉS napja (spec 5.2). Ha az `inAt` változik és a
      // hívó nem adott meg napot, újraszámoljuk — különben a sáv átcsúszna egy
      // olyan nap alá, amelyiken el sem kezdődött.
      const workDate = body.workDate ?? (body.inAt ? isoDate(new Date(body.inAt)) : current.workDate)

      // Az átfedés-őr az ÍRÁS előtt, a saját sort kizárva.
      assertNincsAtfedes(current.employeeId, inAt, outAt, current.id)

      const patch = {
        inAt,
        outAt,
        workDate,
        note: body.note ?? current.note,
        source: body.source ?? current.source,
        updatedAt: new Date().toISOString(),
      }
      const after = { ...current, ...patch }

      // Az írás és az audit EGY tranzakcióban: ha a naplózás elbukik, a
      // javítás is visszagördül. Az egy-nyitott-sáv szabályt a részleges unique
      // index őrzi; a constraint-hibát a közös `setErrorHandler` fordítja 409-re.
      const sqlite = getSqlite()
      const tx = sqlite.transaction(() => {
        db.update(attendancePunches).set(patch).where(eq(attendancePunches.id, current.id)).run()
        recordAudit(
          {
            entityType: 'attendancePunch',
            entityId: current.id,
            entityName: `${row.employeeName} — ${current.workDate}`,
            action: 'update',
            changes: diffChanges('attendancePunch', current, after),
            actor: auditActorFrom(req),
          },
          sqlite,
        )
      })
      withBusyRetry(() => tx.immediate())

      // 43. döntés: a jelzés a sikeres commit UTÁN, a tranzakción KÍVÜL megy ki.
      broadcast('attendance', 'update', current.id)

      req.log.info({ punchId: current.id, userId: req.user?.id }, 'jelenlét: sáv módosítva')

      // 44. rés: a válasz a lista-sor alakja, nem a nyers `punch` sor. A „Nap
      // össz." a javítás UTÁNI állapotból számol — az áthelyezett sáv az új
      // napja alatt összegződik.
      const now = new Date()
      const dayRows = db
        .select()
        .from(attendancePunches)
        .where(
          and(
            eq(attendancePunches.employeeId, after.employeeId),
            eq(attendancePunches.workDate, after.workDate),
          ),
        )
        .all()
      return toListItem(after, row.employeeName, dayMinutes(dayRows, now), now)
    },
  )

  /**
   * Sáv törlése — ID alapján. A közös `moveToTrash` végzi: a törölt sor teljes
   * tartalma a lomtárba kerül, az eredeti sor törlődik, és megszületik az
   * audit-bejegyzés — mindhárom EGY tranzakcióban. A HR-adat visszaállítható
   * marad, és nem lehet olyan állapot, amiben a sáv eltűnt, de nyoma sem maradt.
   */
  app.delete<{ Params: { id: string } }>(
    '/attendance/:id',
    { preHandler: [requireRole('admin'), requirePermission('attendance')] },
    async (req) => {
      const item = withBusyRetry(() =>
        moveToTrash({
          entityType: 'attendancePunch',
          entityId: req.params.id,
          actor: auditActorFrom(req),
          notes: 'Jelenléti sáv törölve a Napi listáról.',
        }),
      )
      broadcast('attendance', 'delete', item.entityId)
      req.log.info({ punchId: item.entityId, userId: req.user?.id }, 'jelenlét: sáv törölve')
      return { ok: true as const, id: item.entityId, trashId: item.id }
    },
  )

  /**
   * Kioszk-rács (37. rés): a mai sávok és a szabadság-állapot dolgozónként.
   *
   * ILLESZTÉSI JAVÍTÁS (JOG-2). A rácson eddig SEMMILYEN őr nem állt, azzal az
   * indoklással, hogy amit kiad, az „a belépőképernyő `/auth/users-public`
   * listájával azonos kitettségi szint". Ez mérve NEM igaz: a users-public
   * csak azonosítót, nevet és szerepet ad, a rács viszont nevesített
   * dolgozókról ad be-időbélyeget ÉS jóváhagyott szabadság-állapotot — a
   * `/leave` ugyanezt idegen dolgozóra 403-mal zárja. A hálózaton bárki
   * lekérdezhette, ki van bent és ki van szabadságon.
   *
   * A műhelyi tablet útja megmarad: UGYANAZ az őr, mint az offline
   * bélyegzésen — eszközkód (`x-kiosk-token`) VAGY munkamenet + `attendance`
   * jog. Az írás oldala eddig is ezt kérte; innentől az olvasás sem
   * eszköz-független.
   */
  app.get('/attendance/kiosk', { preHandler: offlinePunchGuard }, async (req) => {
    const db = getDb()
    const now = new Date()
    // A SZERVER helyi napja — nem a tableté (a kliens ezt kapja meg `date`-ben).
    const date = isoDate(now)

    // SZABÁLY (felhasználói döntés, 2026-08-31): az ADMIN szerep NEM jelenik meg
    // a kioszkon — az iroda nem bélyegez, a rács a műhelyé. Az admin jelenléti
    // adatát így sem veszítjük el: a PIN-es végpont továbbra is fogadja, és a
    // Napi listán kézzel is rögzíthető/javítható. Ha valaha kell egy irodai
    // dolgozó a rácsra, a helyes megoldás NEM a szerep lazítása, hanem egy
    // felhasználónkénti „megjelenik a kioszkon" kapcsoló.
    const employees = db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.active, true), ne(users.role, 'admin')))
      .orderBy(users.name)
      .all()

    // A mai sávok ÉS a még nyitott sáv — utóbbi `work_date`-től függetlenül.
    // Az éjszakai műszak sávja a KEZDŐ nap dátumát viseli, ezért a naptári
    // napra szűrő rács a tegnap 19:00-kor bejelentkezett dolgozónál üres
    // kártyát mutatott: „Érkezés"-t kínált annak, aki KIlépni jött. Online ez
    // kozmetikai (a `/attendance/punch` szerver-oldalon dönt irányt), OFFLINE
    // viszont a sor `in`-t rögzített, amit a visszajátszás az átfedés-őrrel
    // 400-zal dobott — a bélyegzés elveszett.
    //
    // KITETTSÉG: a jóváhagyott kör „a mai sávok + az aktív dolgozók neve"; egy
    // tegnap nyitott sáv be-időbélyege ugyanaz az adatfajta ugyanarról a
    // dolgozóról, tehát a kör érdemben nem tágul. Lezárt tegnapi sáv továbbra
    // sem kerül ki.
    //
    // ponytail: EGY lekérdezés `or`-ral, nem kettő + egyesítés — a duplikátum
    // így fel sem merül (dolgozónként legfeljebb egy nyitott sáv van, ezt a
    // részleges unique index garantálja).
    const todaysPunches = db
      .select()
      .from(attendancePunches)
      .where(or(eq(attendancePunches.workDate, date), isNull(attendancePunches.outAt)))
      .orderBy(attendancePunches.inAt)
      .all()
    const punchesByEmployee = new Map<string, Array<{ id: string; inAt: string; outAt: string | null }>>()
    for (const p of todaysPunches) {
      const bucket = punchesByEmployee.get(p.employeeId)
      const item = { id: p.id, inAt: p.inAt, outAt: p.outAt }
      if (bucket) bucket.push(item)
      else punchesByEmployee.set(p.employeeId, [item])
    }

    // Csak a JÓVÁHAGYOTT szabadság számít „Szabadságon"-nak — a függő kérelem
    // még nem távollét.
    const onLeaveToday = new Set(
      db
        .select({ employeeId: leaveRequests.employeeId })
        .from(leaveRequests)
        .where(
          and(
            eq(leaveRequests.status, 'approved'),
            lte(leaveRequests.fromDate, date),
            gte(leaveRequests.toDate, date),
          ),
        )
        .all()
        .map((l) => l.employeeId),
    )

    return {
      date,
      munkanap: getWorkdayFn(req.log)(date),
      employees: employees.map((e) => ({
        id: e.id,
        name: e.name,
        onLeave: onLeaveToday.has(e.id),
        punches: punchesByEmployee.get(e.id) ?? [],
      })),
    }
  })

  /**
   * Az offline sor visszajátszása (37. rés). PIN-t nem kér (az a rögzítéskor
   * elveszett, ld. KioszkPage). A szerver a rögzítés VALÓDI idejét (`at`)
   * fogadja el, nem a beérkezését, és `kiosk-offline` forrást ír — a Napi
   * listán látszik, hogy a sáv utólag, ellenőrizetlen PIN-nel érkezett.
   *
   * KI KINEK BÉLYEGEZHET (F4, 2. kör). Az őr (`offlinePunchGuard`) után itt
   * dől el a CÉLPONT:
   *
   *   eszközkóddal (a műhelyi tablet) → bárkinek — ez a kioszk létoka
   *   admin-munkamenettel            → bárkinek
   *   egyéb munkamenettel            → KIZÁRÓLAG magának
   *
   * Az utolsó sor a lyuk, amit betöm: a tablet operátorként áll bejelentkezve,
   * tehát eddig BÁRMELYIK operátor elküldhette ugyanezt a kérést a saját
   * telefonjáról, más nevében és tetszőleges időponttal.
   */
  app.post('/attendance/offline-punch', { preHandler: offlinePunchGuard }, async (req, reply) => {
    const body = offlinePunchBodySchema.parse(req.body)
    const eszkoz = isKioskDevice(req)
    if (!eszkoz && req.user?.role !== 'admin' && body.employeeId !== req.user?.id) {
      req.log.warn(
        { userId: req.user?.id, role: req.user?.role, employeeId: body.employeeId },
        'jelenlét: idegen dolgozó offline bélyegzése eszközkód nélkül — megtagadva',
      )
      throw new ForbiddenError(
        'Csak a saját bélyegzésedet küldheted fel. A műhelyi tabletnek ehhez kioszk-eszközkód kell: az admin a Felhasználók képernyőn generálja le, és a Kioszk oldal „Eszközkód" gombjával kell beállítani.',
      )
    }
    // Az audit-szerző eszközkódos úton MAGA A TABLET: munkamenet nincs, tehát
    // az `auditActorFrom` a rendszer-nevet írná, ami elfedné, hogy a sáv a
    // műhelyi kioszkról jött. Üres szerző így sem kerül a naplóba.
    const actor: AuditActor = eszkoz
      ? { userId: null, userName: 'Kioszk (eszközkód)', requestId: getRequestId(req) }
      : auditActorFrom(req)

    const db = getDb()
    const sqlite = getSqlite()

    const employee = db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.id, body.employeeId))
      .get()
    if (!employee) throw new NotFoundError('A dolgozó nem található.')

    // Normalizált ISO (ms, UTC) — a schema.ts időbélyeg-alakja, és így a
    // szöveges összehasonlítás (CHECK, verzió) is időrendet jelent.
    const atIso = new Date(body.at).toISOString()
    const nowIso = new Date().toISOString()

    if (body.tipus === 'in') {
      assertNincsAtfedes(body.employeeId, atIso, null, null)
      const punch = {
        id: randomUUID(),
        employeeId: body.employeeId,
        workDate: isoDate(new Date(atIso)),
        inAt: atIso,
        outAt: null,
        source: 'kiosk-offline' as const,
        note: '',
        createdAt: nowIso,
        updatedAt: nowIso,
      }
      // Az egy-nyitott-sáv szabályt a részleges unique index őrzi; a
      // constraint-hibát a közös hibakezelő fordítja 409-es borítékra.
      const tx = sqlite.transaction(() => {
        db.insert(attendancePunches).values(punch).run()
        recordAudit(
          {
            entityType: 'attendancePunch',
            entityId: punch.id,
            entityName: `${employee.name} — ${punch.workDate}`,
            action: 'punchIn',
            notes: 'Offline sorból visszajátszva.',
            actor,
          },
          sqlite,
        )
      })
      withBusyRetry(() => tx.immediate())
      broadcast('attendance', 'create', punch.id)
      req.log.info({ punchId: punch.id, employeeId: body.employeeId }, 'jelenlét: offline érkezés')
      void reply.status(201)
      return { ok: true as const, action: 'in' as const, id: punch.id }
    }

    const open = db
      .select()
      .from(attendancePunches)
      .where(and(eq(attendancePunches.employeeId, body.employeeId), isNull(attendancePunches.outAt)))
      .get()
    if (!open) {
      throw new NotFoundError('Ehhez a dolgozóhoz nincs nyitott munkaidő-sáv, amit le lehetne zárni.')
    }
    if (atIso <= open.inAt) {
      throw new ValidationError('A távozás nem lehet korábbi a belépésnél.', {
        fields: { at: 'A távozás nem lehet korábbi a belépésnél' },
      })
    }

    // M6: a lezárás is offline sorból jött — a `source` ezt mondja meg, ezért a
    // Napi lista „Forrás" oszlopa nem állítja, hogy a sáv végig kioszkon ment.
    const after = { ...open, outAt: atIso, source: 'kiosk-offline' as const, updatedAt: nowIso }
    const tx = sqlite.transaction(() => {
      db.update(attendancePunches)
        .set({ outAt: atIso, source: 'kiosk-offline', updatedAt: nowIso })
        .where(eq(attendancePunches.id, open.id))
        .run()
      recordAudit(
        {
          entityType: 'attendancePunch',
          entityId: open.id,
          entityName: `${employee.name} — ${open.workDate}`,
          action: 'punchOut',
          changes: diffChanges('attendancePunch', open, after),
          notes: 'Offline sorból visszajátszva.',
          actor,
        },
        sqlite,
      )
    })
    withBusyRetry(() => tx.immediate())
    broadcast('attendance', 'update', open.id)
    req.log.info({ punchId: open.id, employeeId: body.employeeId }, 'jelenlét: offline távozás')
    return { ok: true as const, action: 'out' as const, id: open.id }
  })
}
