/** A munkanaptár tesztjei — ünnepek, mozgó ünnepek, döntési sorrend. */

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WORK_CALENDAR,
  easterSunday,
  hungarianHolidays,
  isoDate,
  isWorkday,
  parseDate,
} from './workCalendar.js'

describe('húsvét és a mozgó ünnepek', () => {
  it('a Meeus–Jones–Butcher algoritmus ismert éveket ad', () => {
    expect(isoDate(easterSunday(2024))).toBe('2024-03-31')
    expect(isoDate(easterSunday(2025))).toBe('2025-04-20')
    expect(isoDate(easterSunday(2026))).toBe('2026-04-05')
  })

  it('nagypéntek, húsvéthétfő és pünkösdhétfő bekerül az ünneplistába', () => {
    const h = hungarianHolidays(2026)
    expect(h.has('2026-04-03')).toBe(true) // nagypéntek
    expect(h.has('2026-04-06')).toBe(true) // húsvéthétfő
    expect(h.has('2026-05-25')).toBe(true) // pünkösdhétfő
    expect(h.has('2026-04-05')).toBe(false) // húsvétvasárnap (amúgy is vasárnap)
  })

  it('a fix ünnepek megvannak', () => {
    const h = hungarianHolidays(2026)
    for (const nap of [
      '2026-01-01',
      '2026-03-15',
      '2026-05-01',
      '2026-08-20',
      '2026-10-23',
      '2026-11-01',
      '2026-12-25',
      '2026-12-26',
    ]) {
      expect(h.has(nap)).toBe(true)
    }
  })
})

describe('isWorkday', () => {
  it('hétköznap munkanap, hétvége nem', () => {
    expect(isWorkday('2026-08-28')).toBe(true) // péntek
    expect(isWorkday('2026-08-29')).toBe(false) // szombat
    expect(isWorkday('2026-08-30')).toBe(false) // vasárnap
    expect(isWorkday('2026-08-31')).toBe(true) // hétfő
  })

  it('az ünnep hétköznap sem munkanap', () => {
    expect(isWorkday('2026-08-20')).toBe(false) // csütörtök, Államalapítás
  })

  it('döntési sorrend: extraOffdays → extraWorkdays → hétnap → ünnep', () => {
    const cal = {
      ...DEFAULT_WORK_CALENDAR,
      extraWorkdays: ['2026-08-29', '2026-08-31'],
      extraOffdays: ['2026-08-31'],
    }
    expect(isWorkday('2026-08-29', cal)).toBe(true) // ledolgozott szombat
    expect(isWorkday('2026-08-31', cal)).toBe(false) // az offday erősebb
  })

  it('az ünnepfigyelés kikapcsolható', () => {
    expect(isWorkday('2026-08-20', { ...DEFAULT_WORK_CALENDAR, observeHolidays: false })).toBe(true)
  })

  it('a `YYYY-MM-DD` HELYI éjfél, nem UTC (nincs egy napos elcsúszás)', () => {
    const d = parseDate('2026-08-29')
    expect(d.getFullYear()).toBe(2026)
    expect(d.getMonth()).toBe(7)
    expect(d.getDate()).toBe(29)
    expect(d.getHours()).toBe(0)
    expect(isoDate(d)).toBe('2026-08-29')
  })

  it('érvénytelen dátum nem munkanap', () => {
    expect(isWorkday('nem-datum')).toBe(false)
  })
})
