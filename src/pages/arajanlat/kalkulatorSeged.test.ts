/**
 * A kalkulátor tiszta segédrétege (11. terv 3. feladat, 66. döntés).
 *
 * A KÉPLET nincs itt: azt a `calcQuote` / `postProcessPieceEur` adja a
 * contractsból. Itt csak az van, amit a képernyő tesz hozzá: szöveg → szám
 * magyar tizedesvesszővel, a „mérhető-e már" őr, az utómunka-sorok összege és
 * az ESZKÖZÖN megjegyzett beállítás visszaolvasása.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_QUOTE_CALC_SETTINGS } from '@produktivpro/contracts'
import {
  beallitasErvenyes,
  beallitasOlvas,
  kesz,
  szam,
  utomunkaOsszeg,
} from './kalkulatorSeged'

describe('szam — a numpad vesszője nem lehet néma NaN', () => {
  it('magyar tizedesvessző elfogadva, üres/betű → tartalék', () => {
    expect(szam('14,85')).toBe(14.85)
    expect(szam('', 3)).toBe(3)
    expect(szam('abc', 0)).toBe(0)
  })
})

describe('kesz — mikor van értelme számolni', () => {
  it('kész-e a számítás: súly, fészek és ciklusidő mind > 0', () => {
    expect(kesz({ weightG: '4', cavityCount: '8', cycleTimeS: '20' })).toBe(true)
    expect(kesz({ weightG: '4', cavityCount: '', cycleTimeS: '20' })).toBe(false)
    expect(kesz({ weightG: '0', cavityCount: '8', cycleTimeS: '20' })).toBe(false)
  })
})

describe('utomunkaOsszeg', () => {
  it('utómunka-összeg: a hiányos sorok kimaradnak, a többi összeadódik', () => {
    expect(
      utomunkaOsszeg(
        [
          { cycleTimeS: '12', hourlyRateHuf: '3000' },
          { cycleTimeS: '', hourlyRateHuf: '9' },
        ],
        370,
      ),
    ).toBeCloseTo(0.027027027, 8)
  })
})

describe('beallitasOlvas — a sérült tárhely nem viheti el a lapot', () => {
  it('a beállítás-olvasó sérült localStorage-ból a defaultot adja, nem dob', () => {
    expect(beallitasOlvas('{nem json')).toEqual(DEFAULT_QUOTE_CALC_SETTINGS)
  })

  it('a beállítás-olvasó hiányzó gép-listát is túlél (a default gépekre esik vissza)', () => {
    expect(beallitasOlvas(JSON.stringify({ eurHuf: 400 })).machines).toHaveLength(3)
    expect(beallitasOlvas(JSON.stringify({ eurHuf: 400 })).eurHuf).toBe(400)
  })

  it('szemét gép-sor kiesik, a jó megmarad', () => {
    const b = beallitasOlvas(
      JSON.stringify({ machines: [{ name: 'X', shotFeeHuf: 50, maxShotWeightG: 300 }, 42, null] }),
    )
    expect(b.machines).toEqual([{ name: 'X', shotFeeHuf: 50, maxShotWeightG: 300 }])
  })

  it('üres gép-lista → a defaultok (számolni gép nélkül nem lehet)', () => {
    expect(beallitasOlvas(JSON.stringify({ machines: [] })).machines).toHaveLength(3)
  })
})

describe('a NEGATÍV pénzügyi bemenet nem szülhet néma negatív árat', () => {
  it('a negatív szám a tartalékra esik — az MPB és a fix költség közös olvasóján', () => {
    expect(szam('-5', 3)).toBe(3)
    expect(szam('-0,5')).toBe(0)
    expect(szam('4,25')).toBe(4.25)
  })
})

describe('beallitasErvenyes — a kiürített mező nem rögzülhet hamis árfolyamként', () => {
  it('a nulla/negatív árfolyam a defaultra esik, a jó érték marad', () => {
    expect(beallitasErvenyes({ ...DEFAULT_QUOTE_CALC_SETTINGS, eurHuf: 0 }).eurHuf).toBe(
      DEFAULT_QUOTE_CALC_SETTINGS.eurHuf,
    )
    expect(beallitasErvenyes({ ...DEFAULT_QUOTE_CALC_SETTINGS, eurHuf: 400 }).eurHuf).toBe(400)
  })

  it('a nulla lövésár a gép SAJÁT alapértékére esik (különben 70%-os alá-árazás)', () => {
    const rontott = {
      ...DEFAULT_QUOTE_CALC_SETTINGS,
      machines: DEFAULT_QUOTE_CALC_SETTINGS.machines.map((g) => ({ ...g, shotFeeHuf: 0 })),
    }
    expect(beallitasErvenyes(rontott).machines).toEqual(DEFAULT_QUOTE_CALC_SETTINGS.machines)
  })

  it('a tárolt, már elrontott beállítás VISSZAOLVASÁSKOR is gyógyul', () => {
    expect(beallitasOlvas(JSON.stringify({ eurHuf: 0 })).eurHuf).toBe(
      DEFAULT_QUOTE_CALC_SETTINGS.eurHuf,
    )
  })
})
