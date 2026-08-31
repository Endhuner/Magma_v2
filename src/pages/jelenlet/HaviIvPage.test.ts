/**
 * `munkarendSzoveg` / `savokSzovege` — a havi ív két szöveg-előállító tiszta
 * függvénye. DOM nélkül tesztelhetők.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_ATTENDANCE_SETTINGS, DEFAULT_WORK_CALENDAR } from '@produktivpro/contracts'
import { munkarendSzoveg, potlekSzoveg, savokSzovege } from './HaviIvPage'

describe('munkarendSzoveg', () => {
  it('a hétfő–péntek alap-munkarendet folytonos tartományként írja', () => {
    expect(munkarendSzoveg(DEFAULT_WORK_CALENDAR)).toBe('H–P, ünnepnapokkal')
  })

  it('nem folytonos munkarendnél felsorolást ad', () => {
    expect(
      munkarendSzoveg({ ...DEFAULT_WORK_CALENDAR, workdays: [1, 3, 5], observeHolidays: false }),
    ).toBe('H, Sze, P, ünnepnapok nélkül')
  })

  it('munkanap nélküli naptárra jelzi', () => {
    expect(munkarendSzoveg({ ...DEFAULT_WORK_CALENDAR, workdays: [] })).toBe(
      'nincs munkanap, ünnepnapokkal',
    )
  })
})

describe('savokSzovege', () => {
  it('üres napra üres szöveg', () => {
    expect(savokSzovege({ punches: [] })).toBe('')
  })

  it('több sávot középpont-tal fűz össze, nyitott sávot „nyitott”-ként jelöl', () => {
    const nap = {
      punches: [
        {
          inAt: '2026-08-29T05:00:00.000Z',
          outAt: '2026-08-29T09:00:00.000Z',
          spillsToNextDay: false,
        },
        { inAt: '2026-08-29T10:00:00.000Z', outAt: null, spillsToNextDay: false },
      ],
    }
    expect(savokSzovege(nap)).toContain('–')
    expect(savokSzovege(nap)).toContain('nyitott')
    expect(savokSzovege(nap).split(' · ')).toHaveLength(2)
  })

  it('az átnyúló sávot `(+1)` jelöli', () => {
    const nap = {
      punches: [
        { inAt: '2026-08-28T22:00:00.000Z', outAt: '2026-08-29T06:00:00.000Z', spillsToNextDay: true },
      ],
    }
    expect(savokSzovege(nap)).toMatch(/\(\+1\)$/)
  })
})

describe('potlekSzoveg', () => {
  it('az alapértékekből a beégetett szöveggel egyező mondatot ad', () => {
    expect(potlekSzoveg(DEFAULT_ATTENDANCE_SETTINGS)).toBe(
      'délutáni (14:00–22:00) ×1,15 · éjszakai (22:00–06:00) ×1,30 · hétvégi és ünnepnap ×1,50',
    )
  })

  it('I5: a beállított (nem alapértelmezett) szorzót és órát tükrözi', () => {
    const szoveg = potlekSzoveg({
      ...DEFAULT_ATTENDANCE_SETTINGS,
      afternoonStartHour: 12,
      weekendMultiplier: 1.75,
    })
    expect(szoveg).toContain('délutáni (12:00–22:00)')
    expect(szoveg).toContain('×1,75')
  })
})
