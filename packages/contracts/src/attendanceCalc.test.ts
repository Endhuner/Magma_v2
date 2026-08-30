/**
 * A jelenlét-számítási mag tesztjei (spec 8. fejezet).
 *
 * A dátumokat HELYI idővel építjük és ISO-stringgé alakítjuk, ezért a tesztek
 * a futtató gép időzónájától függetlenül ugyanazt adják.
 *
 * Naptári fogódzók: 2026-08-28 péntek, 2026-08-29 szombat, 2026-08-31 hétfő,
 * 2026-08-20 (Államalapítás) csütörtök, de munkaszüneti nap.
 */

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ATTENDANCE_SETTINGS,
  dayBreakdown,
  dayMinutes,
  formatMinutes,
  monthlySummary,
  openPunch,
  usedLeaveWorkdays,
  weightedMinutes,
  workdaysBetween,
  type Punch,
} from './attendanceCalc.ts'
import { workdayFnFor } from './workCalendar.ts'

const workday = workdayFnFor()

/** Helyi idejű időpont ISO-stringként. */
function at(y: number, m: number, d: number, h: number, min = 0): string {
  return new Date(y, m - 1, d, h, min, 0, 0).toISOString()
}

let seq = 0
function punch(workDate: string, inAt: string, outAt: string | null = null): Punch {
  seq += 1
  return {
    id: `p${seq}`,
    employeeId: 'dolgozo-1',
    workDate,
    inAt,
    outAt,
    source: 'kiosk',
    note: '',
  }
}

describe('napi összeg', () => {
  it('több sávot ad össze (ebédszünet)', () => {
    const p = [
      punch('2026-08-31', at(2026, 8, 31, 8, 0), at(2026, 8, 31, 12, 0)),
      punch('2026-08-31', at(2026, 8, 31, 12, 30), at(2026, 8, 31, 16, 30)),
    ]
    expect(dayMinutes(p)).toBe(480)
    expect(formatMinutes(dayMinutes(p))).toBe('8:00')

    const b = dayBreakdown(p, workday)
    // 08:00–12:00 és 12:30–14:00 normál, 14:00–16:30 délutáni.
    expect(b).toEqual({ normal: 330, afternoon: 150, night: 0, weekend: 0 })
  })

  it('a nyitott sáv a megadott `now`-ig számol', () => {
    const p = [punch('2026-08-31', at(2026, 8, 31, 8, 0), null)]
    const now = new Date(2026, 7, 31, 9, 30)

    expect(openPunch(p)).toBe(p[0])
    expect(dayMinutes(p, now)).toBe(90)
    expect(dayBreakdown(p, workday, DEFAULT_ATTENDANCE_SETTINGS, now)).toEqual({
      normal: 90,
      afternoon: 0,
      night: 0,
      weekend: 0,
    })
  })

  it('lezárt sávoknál nincs nyitott sáv', () => {
    const p = [punch('2026-08-31', at(2026, 8, 31, 8, 0), at(2026, 8, 31, 16, 0))]
    expect(openPunch(p)).toBeNull()
  })
})

describe('naphatár', () => {
  it('az éjfélen átnyúló sáv a belépés napjához tartozik és nem hasad', () => {
    // Szerda 22:00 → csütörtök 06:00; mindkét nap munkanap.
    const p = [punch('2026-09-02', at(2026, 9, 2, 22, 0), at(2026, 9, 3, 6, 0))]

    expect(p.map((x) => x.workDate)).toEqual(['2026-09-02'])
    expect(dayMinutes(p)).toBe(480)
    // Minden perc az éjszakai ablakban van (22:00–06:00).
    expect(dayBreakdown(p, workday)).toEqual({
      normal: 0,
      afternoon: 0,
      night: 480,
      weekend: 0,
    })
  })

  it('KULCS-ESET: péntek 22:00 → szombat 06:02 = 2:00 éjszakai + 6:02 hétvégi', () => {
    const p = [punch('2026-08-28', at(2026, 8, 28, 22, 0), at(2026, 8, 29, 6, 2))]

    const b = dayBreakdown(p, workday)
    expect(b).toEqual({ normal: 0, afternoon: 0, night: 120, weekend: 362 })

    expect(dayMinutes(p)).toBe(482)
    expect(formatMinutes(dayMinutes(p))).toBe('8:02')

    // 120×1,30 + 362×1,50 = 156 + 543 = 699 perc = 11:39
    // A lebegőpontos szorzat pontossága nem garantált egészre — a forintra
    // kerekítés szabálya a 2+. feladat rétegéé, itt csak közelítést állítunk.
    expect(weightedMinutes(b)).toBeCloseTo(699, 6)
    expect(formatMinutes(weightedMinutes(b))).toBe('11:39')
  })

  it('óraátállítás: a sávösszeg a VALÓS eltelt idő (tavasz 420, ősz 540 perc)', () => {
    // Epoch-horgonyzott bemenet (UTC ISO), ezért a teszt a futtató gép
    // időzónájától függetlenül ugyanazt adja. A `nextHour` DST-őrsora nélkül
    // ez vagy végtelen ciklusba futna, vagy rossz (falióra szerinti, nem
    // valós) percösszeget adna az átállás éjszakáján.
    const eset = [
      { in: '2026-03-28T21:00:00.000Z', out: '2026-03-29T04:00:00.000Z', total: 420 }, // tavaszi (−1 óra)
      { in: '2026-10-24T20:00:00.000Z', out: '2026-10-25T05:00:00.000Z', total: 540 }, // őszi (+1 óra)
    ]
    for (const e of eset) {
      const p = [{ inAt: e.in, outAt: e.out }]
      const b = dayBreakdown(p, workday)
      expect(dayMinutes(p)).toBe(e.total)
      // Sávösszeg-invariáns: a négy sáv perce mindig kiadja a teljes összeget.
      expect(b.normal + b.afternoon + b.night + b.weekend).toBe(e.total)
    }
  })
})

describe('sávba sorolás', () => {
  it('nem-munkanapon minden perc hétvégi', () => {
    const szombat = [punch('2026-08-29', at(2026, 8, 29, 8, 0), at(2026, 8, 29, 16, 0))]
    expect(dayBreakdown(szombat, workday)).toEqual({
      normal: 0,
      afternoon: 0,
      night: 0,
      weekend: 480,
    })

    // 2026-08-20 csütörtök, de Államalapítás — szintén nem munkanap.
    const unnep = [punch('2026-08-20', at(2026, 8, 20, 6, 0), at(2026, 8, 20, 14, 0))]
    expect(dayBreakdown(unnep, workday)).toEqual({
      normal: 0,
      afternoon: 0,
      night: 0,
      weekend: 480,
    })
  })

  it('a 14:00-s határon pontosan vág', () => {
    const p = [punch('2026-08-31', at(2026, 8, 31, 13, 0), at(2026, 8, 31, 15, 0))]
    expect(dayBreakdown(p, workday)).toEqual({
      normal: 60,
      afternoon: 60,
      night: 0,
      weekend: 0,
    })

    const eppen = [punch('2026-08-31', at(2026, 8, 31, 13, 59), at(2026, 8, 31, 14, 1))]
    expect(dayBreakdown(eppen, workday)).toEqual({
      normal: 1,
      afternoon: 1,
      night: 0,
      weekend: 0,
    })
  })

  it('a 22:00-s határon pontosan vág', () => {
    const p = [punch('2026-08-31', at(2026, 8, 31, 21, 0), at(2026, 8, 31, 23, 0))]
    expect(dayBreakdown(p, workday)).toEqual({
      normal: 0,
      afternoon: 60,
      night: 60,
      weekend: 0,
    })
  })

  it('a 06:00-s határon a hajnali rész éjszakai, utána normál', () => {
    const p = [punch('2026-08-31', at(2026, 8, 31, 5, 0), at(2026, 8, 31, 7, 0))]
    expect(dayBreakdown(p, workday)).toEqual({
      normal: 60,
      afternoon: 0,
      night: 60,
      weekend: 0,
    })
  })

  it('a szorzók nem halmozódnak: a hétvégi éjszakai perc hétvégi', () => {
    const p = [punch('2026-08-29', at(2026, 8, 29, 23, 0), at(2026, 8, 30, 0, 0))]
    expect(dayBreakdown(p, workday)).toEqual({
      normal: 0,
      afternoon: 0,
      night: 0,
      weekend: 60,
    })
  })

  it('a sávhatárok beállíthatók, nem beégetettek', () => {
    const sajat = { ...DEFAULT_ATTENDANCE_SETTINGS, afternoonStartHour: 12, nightStartHour: 20 }
    const p = [punch('2026-08-31', at(2026, 8, 31, 11, 0), at(2026, 8, 31, 21, 0))]
    expect(dayBreakdown(p, workday, sajat)).toEqual({
      normal: 60, //  11:00–12:00
      afternoon: 480, // 12:00–20:00
      night: 60, //    20:00–21:00
      weekend: 0,
    })
  })
})

describe('súlyozás', () => {
  it('mind a négy sávra a saját szorzójával számol', () => {
    const b = { normal: 60, afternoon: 60, night: 60, weekend: 60 }
    // 60 + 69 + 78 + 90
    expect(weightedMinutes(b)).toBeCloseTo(297, 10)
  })

  it('a szorzók a beállításból jönnek', () => {
    const b = { normal: 0, afternoon: 100, night: 0, weekend: 0 }
    expect(weightedMinutes(b, { ...DEFAULT_ATTENDANCE_SETTINGS, afternoonMultiplier: 2 })).toBeCloseTo(200, 6)
  })
})

describe('havi összesítő', () => {
  it('a hiányos (nyitott) napot kihagyja, de jelzi', () => {
    const p = [
      punch('2026-08-31', at(2026, 8, 31, 8, 0), at(2026, 8, 31, 16, 0)),
      punch('2026-09-01', at(2026, 9, 1, 8, 0), null), // elfelejtett kijelentkezés
    ]
    const s = monthlySummary(p, workday)

    expect(s.daysWorked).toBe(1)
    expect(s.openPunches).toBe(1)
    expect(s.normal).toBe(360) // 08:00–14:00
    expect(s.afternoon).toBe(120) // 14:00–16:00
    expect(s.night).toBe(0)
    expect(s.weekend).toBe(0)
    expect(s.weighted).toBeCloseTo(360 + 120 * 1.15, 6)
  })

  it('egy naphoz tartozó több sáv egy ledolgozott nap', () => {
    const p = [
      punch('2026-08-31', at(2026, 8, 31, 8, 0), at(2026, 8, 31, 12, 0)),
      punch('2026-08-31', at(2026, 8, 31, 12, 30), at(2026, 8, 31, 16, 30)),
      punch('2026-08-28', at(2026, 8, 28, 8, 0), at(2026, 8, 28, 12, 0)),
    ]
    const s = monthlySummary(p, workday)
    expect(s.daysWorked).toBe(2)
    expect(s.normal + s.afternoon).toBe(720)
  })
})

describe('munkanap-számlálás', () => {
  it('a `workdaysBetween` évhatáron is helyesen vág', () => {
    // 2025-12-29 H, 30 K, 31 Sze munkanap; 2026-01-01 Cs ünnep; 01-02 P munkanap.
    expect(workdaysBetween('2025-12-29', '2026-01-02', workday)).toBe(4)
    expect(workdaysBetween('2026-01-01', '2026-01-01', workday)).toBe(0)
    expect(workdaysBetween('2026-01-05', '2026-01-04', workday)).toBe(0)
  })

  it('a `usedLeaveWorkdays` csak a jóváhagyottat és csak az adott évet számolja', () => {
    const kerelmek = [
      { fromDate: '2025-12-29', toDate: '2026-01-02', status: 'approved' }, // évhatáron
      { fromDate: '2026-02-02', toDate: '2026-02-06', status: 'approved' }, // teljes hét
      { fromDate: '2026-03-02', toDate: '2026-03-06', status: 'pending' }, // nem számít
    ]
    // 2026-ból: 01-02 (1 nap) + 02-02…02-06 (5 nap)
    expect(usedLeaveWorkdays(kerelmek, 2026, workday)).toBe(6)
    // 2025-ből: 12-29, 12-30, 12-31 = 3 nap
    expect(usedLeaveWorkdays(kerelmek, 2025, workday)).toBe(3)
  })
})

describe('formázás', () => {
  it('percből `ó:pp`', () => {
    expect(formatMinutes(0)).toBe('0:00')
    expect(formatMinutes(65)).toBe('1:05')
    expect(formatMinutes(699)).toBe('11:39')
  })
})
