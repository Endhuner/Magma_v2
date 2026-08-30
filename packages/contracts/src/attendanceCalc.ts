/**
 * Jelenlét-számítás — sávos (punch) modell, tiszta függvények, React nélkül.
 *
 * Két külön kérdés, sosem keverjük (spec 5.2):
 *  - MELYIK NAPHOZ tartozik a sáv → a `workDate` (a BELÉPÉS napja) dönti el.
 *    Az éjfélen átnyúló műszak EGÉSZBEN a belépés napjához tartozik, nem hasad.
 *  - MELYIK PÓTLÉK-SÁVBA esik egy perc → a perc SAJÁT naptári napja és órája
 *    dönti el. Ezért kap a `dayBreakdown` munkanap-függvényt, nem logikai értéket.
 *
 * Négy egymást kizáró sáv, az első illeszkedő nyer (spec 5.3):
 *  1. a perc napja nem munkanap (hétvége vagy ünnep) → `weekend`  ×1,50
 *  2. a perc a 22:00–06:00 ablakban van             → `night`    ×1,30
 *  3. a perc 14:00 után van                          → `afternoon` ×1,15
 *  4. egyébként                                      → `normal`   ×1,00
 * A szorzók NEM halmozódnak: egy hétvégi éjszakai perc `weekend`, nem
 * `weekend × night`.
 *
 * Minden idő helyi idő szerint értelmezett (a folyamat `TZ`-je a
 * konfigurációból jön), az `inAt` / `outAt` viszont ISO-string.
 */

import type { attendancePunchSelectSchema } from './generated/schema.ts'
import { isoDate, type WorkdayFn } from './workCalendar.ts'

/**
 * A `source` értékkészlete — NEM saját deklaráció, hanem a generált sémából
 * származtatott alias (11. döntés: az EGYETLEN forrás a `schema.ts`
 * `PUNCH_SOURCES` konstansa). Szándékosan a séma-OBJEKTUM `.shape.source.options`
 * ÉRTÉKÉN keresztül származtatunk (`typeof ...`), nem az `AttendancePunch['source']`
 * típus-szintű indexelt hozzáféréssel: egy `z.infer`-rel generált, séma-vezérelt
 * típusra vett indexelt hozzáférés (és a rá épülő `Pick`) `unknown`-ra oldódik fel
 * — ez NodeNext ÉS Bundler feloldás alatt is jelentkezik (lásd a `tsc -b` hibáját
 * a korábbi `Pick<AttendancePunch, ...>` próbálkozásnál) —, a séma-értéken
 * keresztüli `.shape...options` viszont mindkét feloldás alatt biztonságos.
 */
export type PunchSource = (typeof attendancePunchSelectSchema.shape.source.options)[number]

/**
 * Egy be/ki sáv. `outAt === null` = a dolgozó még bent van.
 *
 * A `source` a fenti, generált sémából származtatott `PunchSource` alias —
 * ez zárja ki, hogy a DB oszlopkészlete és a számítómag Punch-alakja némán
 * szétcsússzon (11. döntés). A többi mező szándékosan NEM `Pick<AttendancePunch, ...>`
 * (l. fent): a `createdAt`/`updatedAt` audit-mezők a számításhoz nem kellenek,
 * ezért nincsenek a típusban — egy teljes DB-sor (ami tartalmazza őket)
 * szerkezetileg így is átadható.
 */
export interface Punch {
  id: string
  employeeId: string
  /** `YYYY-MM-DD` — a BELÉPÉS napja. */
  workDate: string
  /** ISO időbélyeg (UTC, ms). */
  inAt: string
  /** ISO időbélyeg, vagy `null` (még bent). */
  outAt: string | null
  source: PunchSource
  note: string
}

/** A számításhoz ennyi elég — így részleges rekord is átadható. */
export type PunchTimes = Pick<Punch, 'inAt' | 'outAt'>

export type Band = 'normal' | 'afternoon' | 'night' | 'weekend'

/** Percek sávonként. */
export interface Breakdown {
  normal: number
  afternoon: number
  night: number
  weekend: number
}

export interface AttendanceSettings {
  /** Délutáni pótlék kezdete (óra, 0–23). */
  afternoonStartHour: number
  afternoonMultiplier: number
  /** Éjszakai ablak kezdete (óra) — átnyúlhat éjfélen. */
  nightStartHour: number
  /** Éjszakai ablak vége (óra, kizárólagos). */
  nightEndHour: number
  nightMultiplier: number
  weekendMultiplier: number
  /** Éves szabadságkeret (nap/dolgozó). */
  yearlyLeaveDays: number
}

/** Alapértékek — az `app_settings` `attendance-settings` kulcsán szerkeszthetők. */
export const DEFAULT_ATTENDANCE_SETTINGS: AttendanceSettings = {
  afternoonStartHour: 14,
  afternoonMultiplier: 1.15,
  nightStartHour: 22,
  nightEndHour: 6,
  nightMultiplier: 1.3,
  weekendMultiplier: 1.5,
  yearlyLeaveDays: 25,
}

const MINUTE = 60_000

export function emptyBreakdown(): Breakdown {
  return { normal: 0, afternoon: 0, night: 0, weekend: 0 }
}

function inNightWindow(hour: number, s: AttendanceSettings): boolean {
  // Éjfélen átnyúló ablak (22 → 6), különben egyszerű intervallum.
  return s.nightStartHour > s.nightEndHour
    ? hour >= s.nightStartHour || hour < s.nightEndHour
    : hour >= s.nightStartHour && hour < s.nightEndHour
}

/** Egy időpont pótlék-sávja — a saját naptári napja és órája szerint. */
export function bandAt(
  when: Date,
  workdayFn: WorkdayFn,
  settings: AttendanceSettings = DEFAULT_ATTENDANCE_SETTINGS,
): Band {
  if (!workdayFn(isoDate(when))) return 'weekend'
  const hour = when.getHours()
  if (inNightWindow(hour, settings)) return 'night'
  if (hour >= settings.afternoonStartHour) return 'afternoon'
  return 'normal'
}

/**
 * A következő egész óra. A sávhatárok mind egész órák, ezért óránként lépkedve
 * a besorolás egy szakaszon belül biztosan állandó.
 */
function nextHour(t: Date): Date {
  const x = new Date(t)
  x.setMinutes(0, 0, 0)
  x.setHours(x.getHours() + 1)
  // ponytail: óraátállításkor a helyi „következő óra" visszaugorhat — ilyenkor
  // valós idejű +1 órával lépünk, hogy a ciklus biztosan haladjon.
  if (x.getTime() <= t.getTime()) return new Date(t.getTime() + 60 * MINUTE)
  return x
}

/** Egy intervallum perceinek szétosztása a négy sáv között (helyben összegez). */
function addInterval(
  acc: Breakdown,
  from: Date,
  to: Date,
  workdayFn: WorkdayFn,
  settings: AttendanceSettings,
): void {
  let cursor = from
  while (cursor.getTime() < to.getTime()) {
    const boundary = nextHour(cursor)
    const stop = boundary.getTime() < to.getTime() ? boundary : to
    acc[bandAt(cursor, workdayFn, settings)] += (stop.getTime() - cursor.getTime()) / MINUTE
    cursor = stop
  }
}

/** A sáv vége: a `outAt`, nyitott sávnál a `now`. */
function endOf(p: PunchTimes, now: Date): Date {
  return p.outAt === null ? now : new Date(p.outAt)
}

/** A nyitott sáv, vagy `null`. Dolgozónként legfeljebb egy lehet (DB-index). */
export function openPunch<T extends PunchTimes>(punches: readonly T[]): T | null {
  return punches.find((p) => p.outAt === null) ?? null
}

/** A megadott sávok összes perce; a nyitott sáv a `now`-ig számol. */
export function dayMinutes(punches: readonly PunchTimes[], now: Date = new Date()): number {
  let sum = 0
  for (const p of punches) {
    const from = new Date(p.inAt)
    const to = endOf(p, now)
    const minutes = (to.getTime() - from.getTime()) / MINUTE
    if (Number.isFinite(minutes) && minutes > 0) sum += minutes
  }
  return sum
}

/**
 * A megadott sávok perceinek sávonkénti bontása. A sávok EGÉSZBEN számítanak
 * (nem vágjuk őket naphatáron), a besorolás viszont percenként, a perc saját
 * napja és órája szerint történik. A nyitott sáv a `now`-ig számol.
 */
export function dayBreakdown(
  punches: readonly PunchTimes[],
  workdayFn: WorkdayFn,
  settings: AttendanceSettings = DEFAULT_ATTENDANCE_SETTINGS,
  now: Date = new Date(),
): Breakdown {
  const acc = emptyBreakdown()
  for (const p of punches) {
    const from = new Date(p.inAt)
    const to = endOf(p, now)
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) continue
    if (to.getTime() <= from.getTime()) continue
    addInterval(acc, from, to, workdayFn, settings)
  }
  return acc
}

/** Pótlékolt perc-egyenérték. A szorzók nem halmozódnak. */
export function weightedMinutes(
  b: Breakdown,
  settings: AttendanceSettings = DEFAULT_ATTENDANCE_SETTINGS,
): number {
  return (
    b.normal +
    b.afternoon * settings.afternoonMultiplier +
    b.night * settings.nightMultiplier +
    b.weekend * settings.weekendMultiplier
  )
}

export interface MonthlySummary extends Breakdown {
  /** Pótlékolt perc-egyenérték. */
  weighted: number
  /** Hány különböző `workDate`-en volt lezárt sáv. */
  daysWorked: number
  /** Hány sáv maradt nyitva (hiányos nap) — a felületnek figyelmeztetéshez. */
  openPunches: number
}

/**
 * Havi összesítő. A NYITOTT sávok kimaradnak: nincs hozzájuk távozás, tehát
 * hiányos adat — a darabszámuk viszont visszajön, hogy a havi ív jelölhesse.
 */
export function monthlySummary(
  punches: readonly (PunchTimes & { workDate: string })[],
  workdayFn: WorkdayFn,
  settings: AttendanceSettings = DEFAULT_ATTENDANCE_SETTINGS,
): MonthlySummary {
  const closed = punches.filter((p) => p.outAt !== null)
  const b = dayBreakdown(closed, workdayFn, settings)
  return {
    ...b,
    weighted: weightedMinutes(b, settings),
    daysWorked: new Set(closed.map((p) => p.workDate)).size,
    openPunches: punches.length - closed.length,
  }
}

/**
 * Naponként lépkedő iterátor `YYYY-MM-DD` stringeken. Szándékosan UTC-ben lép,
 * mert itt csak naptári napok vannak — így az óraátállítás nem tud napot
 * duplázni vagy kihagyni.
 */
function* eachDay(from: string, to: string): Generator<string> {
  const cur = new Date(`${from}T00:00:00.000Z`)
  if (Number.isNaN(cur.getTime())) return
  for (;;) {
    const iso = cur.toISOString().slice(0, 10)
    if (iso > to) return
    yield iso
    cur.setUTCDate(cur.getUTCDate() + 1)
  }
}

/** Munkanapok száma egy zárt időszakban — a szabadságkérelem előnézetéhez. */
export function workdaysBetween(from: string, to: string, workdayFn: WorkdayFn): number {
  if (!from || !to || from > to) return 0
  let n = 0
  for (const day of eachDay(from, to)) {
    if (workdayFn(day)) n++
  }
  return n
}

export interface LeaveRequestPeriod {
  fromDate: string
  toDate: string
  status: string
}

/** Jóváhagyott szabadság-munkanapok az adott évben (évhatárnál vágva). */
export function usedLeaveWorkdays(
  requests: readonly LeaveRequestPeriod[],
  year: number,
  workdayFn: WorkdayFn,
): number {
  const yearStart = `${year}-01-01`
  const yearEnd = `${year}-12-31`
  let n = 0
  for (const r of requests) {
    if (r.status !== 'approved') continue
    const from = r.fromDate > yearStart ? r.fromDate : yearStart
    const to = r.toDate < yearEnd ? r.toDate : yearEnd
    if (from > to) continue
    n += workdaysBetween(from, to, workdayFn)
  }
  return n
}

/** Percek `ó:pp` alakban — a Napi lista és a Havi ív közös megjelenítése. */
export function formatMinutes(minutes: number): string {
  const total = Math.round(Math.max(0, minutes))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
