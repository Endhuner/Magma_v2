/**
 * Munkanaptár — magyar munkaszüneti napok + heti munkarend.
 *
 * A jelenlét-számítás (attendanceCalc), a műszakadat-ellenőrzés és a
 * kapacitástervezés közös alapja: mely napok munkanapok. A fix ünnepek mellett
 * a húsvéthoz kötött mozgó ünnepeket (nagypéntek, húsvéthétfő, pünkösdhétfő)
 * is számítjuk a Meeus–Jones–Butcher algoritmussal.
 *
 * Az „áthelyezett munkanapok" (ledolgozott szombat) rendszere évente
 * kormányrendelet-függő, tehát nem számítható — ezeket a beállításban kézzel
 * megadott `extraWorkdays` / `extraOffdays` listával lehet felülbírálni.
 *
 * Döntési sorrend (spec 5.3): extraOffdays → extraWorkdays → hétnap → ünnep.
 *
 * Minden dátum helyi idő szerint értelmezett (a folyamat `TZ`-je a
 * konfigurációból jön, alapértelmezésben Europe/Budapest).
 */

/** Egy nap munkanap-e; `YYYY-MM-DD` bemenetet vár. */
export type WorkdayFn = (date: string) => boolean

export interface WorkCalendarSettings {
  /** Mely hét-napok munkanapok (0 = vasárnap … 6 = szombat). Alap: H–P. */
  workdays: number[]
  /** Figyelembe vegyük-e a magyar munkaszüneti napokat (alap: igen). */
  observeHolidays: boolean
  /** Kézi kivételek: extra munkanapok (`YYYY-MM-DD`), pl. ledolgozott szombat. */
  extraWorkdays: string[]
  /** Kézi kivételek: extra pihenőnapok (`YYYY-MM-DD`), pl. céges leállás. */
  extraOffdays: string[]
}

export const DEFAULT_WORK_CALENDAR: WorkCalendarSettings = {
  workdays: [1, 2, 3, 4, 5], // hétfő–péntek
  observeHolidays: true,
  extraWorkdays: [],
  extraOffdays: [],
}

/** Helyi idő szerinti `YYYY-MM-DD`. */
export function isoDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * Dátum-értelmezés. A csupasz `YYYY-MM-DD` stringet a `new Date()` UTC-ként
 * olvassa, ami negatív eltolású zónában egy nappal visszacsúsztatja a napot —
 * ezért itt kézzel, HELYI éjfélként állítjuk elő.
 */
export function parseDate(value: Date | string): Date {
  if (value instanceof Date) return value
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return new Date(value)
}

/**
 * Húsvétvasárnap dátuma (anonim gregorián / Meeus–Jones–Butcher algoritmus).
 * A magyar mozgó ünnepek ehhez képest: nagypéntek −2, húsvéthétfő +1,
 * pünkösdhétfő +50 nap.
 */
export function easterSunday(year: number): Date {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31) // 3 = március, 4 = április
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(year, month - 1, day)
}

function addDays(d: Date, n: number): Date {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

// ponytail: évenkénti gyorsítótár — az `isWorkday` naponta hívódik egy havi
// íven, az ünneplista viszont évente egyszer változik.
const holidayCache = new Map<number, Set<string>>()

/** A magyar munkaszüneti napok halmaza egy adott évre (`YYYY-MM-DD`). */
export function hungarianHolidays(year: number): Set<string> {
  const cached = holidayCache.get(year)
  if (cached) return cached
  const fixed = [
    `${year}-01-01`, // Újév
    `${year}-03-15`, // Nemzeti ünnep
    `${year}-05-01`, // A munka ünnepe
    `${year}-08-20`, // Államalapítás
    `${year}-10-23`, // 1956 / a köztársaság kikiáltása
    `${year}-11-01`, // Mindenszentek
    `${year}-12-25`, // Karácsony
    `${year}-12-26`, // Karácsony másnapja
  ]
  const easter = easterSunday(year)
  const moving = [
    isoDate(addDays(easter, -2)), // nagypéntek
    isoDate(addDays(easter, 1)), //  húsvéthétfő
    isoDate(addDays(easter, 50)), // pünkösdhétfő
  ]
  const set = new Set([...fixed, ...moving])
  holidayCache.set(year, set)
  return set
}

/** Igaz, ha az adott nap munkanap a megadott naptár szerint. */
export function isWorkday(
  date: Date | string,
  cal: WorkCalendarSettings = DEFAULT_WORK_CALENDAR,
): boolean {
  const d = parseDate(date)
  if (Number.isNaN(d.getTime())) return false
  const iso = isoDate(d)

  // Kézi felülbírálások elsőbbsége.
  if (cal.extraOffdays.includes(iso)) return false
  if (cal.extraWorkdays.includes(iso)) return true

  if (!cal.workdays.includes(d.getDay())) return false
  if (cal.observeHolidays && hungarianHolidays(d.getFullYear()).has(iso)) return false
  return true
}

/** Munkanap-függvény a naptár-beállításból — ezt kapják a jelenlét-számítók. */
export function workdayFnFor(cal: WorkCalendarSettings = DEFAULT_WORK_CALENDAR): WorkdayFn {
  return (date) => isWorkday(date, cal)
}
