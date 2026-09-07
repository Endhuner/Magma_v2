/**
 * A gyártás tiszta számítómagja — a kliens ÉS a szerver KÖZÖS képletei
 * (9. terv 2. feladat; a `workCalendar.ts` / `attendanceCalc.ts` precedense).
 *
 * Ami itt él: darabszám-képlet, túltermelés-szétosztás (57. döntés),
 * de/du-határ, Kezdő-előtöltés, hiányzó-műszak lista, auto-Szünetel szabály
 * (56. döntés) és a határidő-sürgősség. Tiszta függvények — se DB, se hálózat.
 *
 * Beégetett konstansok (elfogadott feltételezés, 00-dontesek 6. kör): a
 * műszak-javaslat 1440 lövés, a de/du határ 14:00 — a v3-ban is az volt.
 */
import { parseDate, isoDate, type WorkdayFn } from './workCalendar.ts'

/** A Vég-javaslat: Kezdő + ennyi lövés. */
export const SUGGESTED_SHIFT_SHOTS = 1440

/** A de/du műszakpár — az adatban csak ez létezik. */
export type ShiftPeriod = 'de' | 'du'

/**
 * A műszak-kód magyar felirata. A rögzítő űrlap legördülője „Délelőtt"-öt
 * kínált, a listák és a javító dialógus címe viszont a nyers `de` kódot írta
 * ki — a felhasználó ugyanarra a dologra két nevet látott (FEL-05).
 */
export const MUSZAK_FELIRAT: Record<ShiftPeriod, string> = {
  de: 'Délelőtt',
  du: 'Délután',
}

/** Magyar felirat a műszak-kódhoz; ismeretlen kódra maga a kód. */
export function muszakFelirat(shift: string): string {
  return MUSZAK_FELIRAT[shift as ShiftPeriod] ?? shift
}

/** Hány teljes munkanap műszak nélkül → automatikus Szünetel (56. döntés). */
export const AUTO_PAUSE_WORKDAYS = 2

/** Hány napra visszamenőleg keres hiányzó műszakot a banner. */
export const MISSING_SHIFT_LOOKBACK_DAYS = 7

/**
 * Darab = lövés × fészekszám. Hiányzó vagy nem-pozitív fészek = 1 — a régi
 * adatban van fészek nélküli termék, ott a lövés maga a darab.
 */
export function producedFrom(shotsCount: number, nestCount: number | null | undefined): number {
  const nest = typeof nestCount === 'number' && nestCount > 0 ? nestCount : 1
  return shotsCount * nest
}

export interface SplitShiftInput {
  shotsCount: number
  nestCount: number | null | undefined
  /** Hány darab hiányzik még a rendelésből (amountPc − eddig gyártott). */
  neededPieces: number
  endShotsAbsolute: number | null
}

export interface ShiftPart {
  shotsCount: number
  producedQuantity: number
  endShotsAbsolute: number | null
}

/**
 * Túltermelés-szétosztás (57. döntés): ha a műszak több darabot hoz, mint ami
 * a rendelésből hiányzik, a `capped` a hiányig vág (a lövés nem félbevágható —
 * felfelé kerekít), a `rollover` a maradék, FOLYTONOS vég-számlálóval: a
 * capped vég-állása = eredeti vég − rollover-lövések. End nélküli műszaknál
 * mindkét rész end-je null marad.
 */
export function splitShift(input: SplitShiftInput): { capped: ShiftPart; rollover: ShiftPart | null } {
  const nest = typeof input.nestCount === 'number' && input.nestCount > 0 ? input.nestCount : 1
  const produced = producedFrom(input.shotsCount, nest)
  const needed = Math.max(0, input.neededPieces)

  if (produced <= needed) {
    return {
      capped: {
        shotsCount: input.shotsCount,
        producedQuantity: produced,
        endShotsAbsolute: input.endShotsAbsolute,
      },
      rollover: null,
    }
  }

  const cappedShots = Math.min(input.shotsCount, Math.ceil(needed / nest))
  const rolloverShots = input.shotsCount - cappedShots
  return {
    capped: {
      shotsCount: cappedShots,
      producedQuantity: producedFrom(cappedShots, nest),
      endShotsAbsolute:
        input.endShotsAbsolute === null ? null : input.endShotsAbsolute - rolloverShots,
    },
    rollover:
      rolloverShots > 0
        ? {
            shotsCount: rolloverShots,
            producedQuantity: producedFrom(rolloverShots, nest),
            endShotsAbsolute: input.endShotsAbsolute,
          }
        : null,
  }
}

/** 14:00 előtt `de`, utána `du` (helyi idő). */
export function currentShiftNow(now: Date = new Date()): ShiftPeriod {
  return now.getHours() < 14 ? 'de' : 'du'
}

/** Kronológiai kulcs: dátum + műszak (de < du). */
function shiftKey(s: { date: string; shift: ShiftPeriod }): string {
  return `${s.date}|${s.shift === 'de' ? '0' : '1'}`
}

/**
 * A kronológiailag ELŐZŐ műszak a listából a megadott (nap, műszak) előtt —
 * a Kezdő-mező előtöltéséhez: annak a vég-számlálója a javaslat. `null`, ha
 * nincs korábbi műszak.
 */
export function previousShiftFor<T extends { date: string; shift: ShiftPeriod }>(
  shifts: readonly T[],
  target: { date: string; shift: ShiftPeriod },
): T | null {
  const targetKey = shiftKey(target)
  let best: T | null = null
  for (const s of shifts) {
    if (shiftKey(s) >= targetKey) continue
    if (best === null || shiftKey(s) > shiftKey(best)) best = s
  }
  return best
}

function addDays(d: Date, n: number): Date {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

/**
 * Hiányzó műszakok egy Gyártásban lévő rendelésre: a gyártás ELSŐ műszakja
 * utáni (nap, műszak) párok, amikre nincs rögzítés — csak munkanapokon, csak
 * az elmúlt `MISSING_SHIFT_LOOKBACK_DAYS` napban, és a MAI nap nem számít
 * (az még tarthat). Nem Gyártásban lévő vagy műszak nélküli rendelésre üres.
 */
export function missingShifts(
  order: { status: string },
  shifts: readonly { date: string; shift: ShiftPeriod }[],
  workdayFn: WorkdayFn,
  now: Date = new Date(),
): Array<{ date: string; shift: ShiftPeriod }> {
  if (order.status !== 'Gyártásban' || shifts.length === 0) return []

  const recorded = new Set(shifts.map(shiftKey))
  const first = [...shifts].sort((a, b) => shiftKey(a).localeCompare(shiftKey(b)))[0]!
  const firstKey = shiftKey(first)
  const today = isoDate(now)
  const windowStart = isoDate(addDays(now, -MISSING_SHIFT_LOOKBACK_DAYS))
  const from = first.date > windowStart ? first.date : windowStart

  const out: Array<{ date: string; shift: ShiftPeriod }> = []
  for (let d = parseDate(from); isoDate(d) < today; d = addDays(d, 1)) {
    const date = isoDate(d)
    if (!workdayFn(date)) continue
    for (const shift of ['de', 'du'] as const) {
      const candidate = { date, shift }
      // Csak a gyártás első műszakja UTÁNI hiány számít hiánynak.
      if (shiftKey(candidate) <= firstKey) continue
      if (!recorded.has(shiftKey(candidate))) out.push(candidate)
    }
  }
  return out
}

/**
 * Auto-Szünetel (56. döntés): mely Gyártásban lévő rendeléseket kell
 * szüneteltetni, mert az utolsó műszakjuk óta legalább `AUTO_PAUSE_WORKDAYS`
 * TELJES munkanap telt el műszak nélkül (a mai nap nem számít bele — az még
 * tarthat). Műszak nélküli rendelést nem érint.
 */
export function ordersToAutoPause(
  orders: readonly { id: string; status: string }[],
  lastShiftDateByOrder: Readonly<Record<string, string>>,
  workdayFn: WorkdayFn,
  now: Date = new Date(),
): string[] {
  const today = isoDate(now)
  const out: string[] = []
  for (const order of orders) {
    if (order.status !== 'Gyártásban') continue
    const last = lastShiftDateByOrder[order.id]
    if (last === undefined || last === '') continue

    // Teljes munkanapok SZIGORÚAN az utolsó műszak napja és a mai nap között.
    let elapsed = 0
    for (let d = addDays(parseDate(last), 1); isoDate(d) < today; d = addDays(d, 1)) {
      if (workdayFn(isoDate(d))) elapsed++
      if (elapsed >= AUTO_PAUSE_WORKDAYS) break
    }
    if (elapsed >= AUTO_PAUSE_WORKDAYS) out.push(order.id)
  }
  return out
}

export type DeadlineUrgency = 'late' | 'urgent' | 'soon' | 'normal'

/**
 * Határidő-sürgősség a kártya bal-szegélyéhez: lejárt → `late`, ≤3 nap →
 * `urgent`, ≤7 nap → `soon`, különben `normal`. Üres/értelmezhetetlen dátum
 * `normal` — a kártya inkább ne színezzen, mint hamisan.
 */
export function deadlineUrgency(requiredDate: string, now: Date = new Date()): DeadlineUrgency {
  if (!/^\d{4}-\d{2}-\d{2}/.test(requiredDate)) return 'normal'
  const due = parseDate(requiredDate.slice(0, 10))
  const today = parseDate(isoDate(now))
  const diffDays = Math.round((due.getTime() - today.getTime()) / 86_400_000)
  if (diffDays < 0) return 'late'
  if (diffDays <= 3) return 'urgent'
  if (diffDays <= 7) return 'soon'
  return 'normal'
}
