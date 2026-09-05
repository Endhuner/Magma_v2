/**
 * A darabár-kalkulátor magja (11. terv 3. feladat, 66. döntés).
 *
 * A horgony az eredeti Excel („Árajánlat KALKULÁTOR MINTA.xlsx" / db ár
 * kalkulátor) tényleges értékei — ha az app mást számol, mint az Excel, ez a
 * teszt bukik. A számok a v3 `quoteCalc.test.ts`-éből jönnek, változatlanul.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_QUOTE_CALC_SETTINGS,
  NOMINAL_CYCLE_TIME_S,
  calcQuote,
  postProcessPieceEur,
} from './quoteCalc.ts'

const EXCEL = {
  weightG: 4,
  yearlyQty: 80000,
  cavityCount: 8,
  cycleTimeS: 20,
  machineName: 'Idra',
  mpbEurPerKg: 3,
}

describe('calcQuote — az Excel értékeivel', () => {
  const r = calcQuote(EXCEL, DEFAULT_QUOTE_CALC_SETTINGS)

  it('anyagár (leégéssel, Excel H2): 1,272 €/100 db', () => {
    expect(r.materialPer100Eur).toBeCloseTo(1.272, 4)
    expect(r.materialPerPieceEur).toBeCloseTo(0.01272, 6)
  })

  it('munkadíj (Idra 90 HUF/lövés, Excel C23): 3,040540540540541 €/100 db', () => {
    expect(r.laborPer100Eur).toBeCloseTo(3.040540540540541, 6)
  })

  it('össz darabár: 4,312540540540541 €/100 db', () => {
    expect(r.totalPer100Eur).toBeCloseTo(4.312540540540541, 6)
  })

  it('lövés súlya engusszal (Excel C12): 8 × 4 × 1,25 = 40 g', () => {
    expect(r.shotWeightG).toBeCloseTo(40, 6)
  })

  it('gép óradíja: 16 200 HUF = 43,78378378378378 €', () => {
    expect(r.machineHourlyHuf).toBeCloseTo(16200, 3)
    expect(r.machineHourlyEur).toBeCloseTo(43.78378378378378, 6)
  })

  it('kapacitás: 1440 db/óra, 23 040 db/nap (16 h)', () => {
    expect(r.piecesPerHour).toBeCloseTo(1440, 3)
    expect(r.piecesPerDay).toBeCloseTo(23040, 3)
  })

  it('éves leöntés: 3,4722222 nap = 55,5555555 óra', () => {
    expect(r.daysForYearlyQty).toBeCloseTo(3.4722222, 4)
    expect(r.hoursForYearlyQty).toBeCloseTo(55.5555555, 4)
  })

  it('éves anyagigény (Excel D3): 80000 × 4 g × 1,06 = 339,2 kg', () => {
    expect(r.yearlyMaterialKg).toBeCloseTo(339.2, 3)
  })

  it('figyelmeztet, ha a lövéssúly meghaladja a gép kapacitását', () => {
    const nehez = calcQuote(
      { ...EXCEL, weightG: 40, machineName: 'Műanyag' },
      DEFAULT_QUOTE_CALC_SETTINGS,
    )
    expect(nehez.shotWeightG).toBeCloseTo(400, 3) // 8 × 40 × 1,25 — a Műanyag max 250 g
    expect(nehez.shotWeightExceedsMachine).toBe(true)
  })
})

// A FELMÉRÉS KIEMELT MEGÁLLAPÍTÁSA — ez a teszt őrzi, hogy a port ne
// „javítsa meg" a munkadíj-képletet a ciklusidővel.
describe('a munkadíj NEM használja a ciklusidőt', () => {
  it('a ciklusidő tízszerezése a munkadíjat és az anyagárat NEM változtatja', () => {
    const a = calcQuote(EXCEL, DEFAULT_QUOTE_CALC_SETTINGS)
    const b = calcQuote({ ...EXCEL, cycleTimeS: 200 }, DEFAULT_QUOTE_CALC_SETTINGS)
    expect(b.laborPer100Eur).toBeCloseTo(a.laborPer100Eur, 10)
    expect(b.totalPerPieceEur).toBeCloseTo(a.totalPerPieceEur, 10)
  })

  it('a ciklusidő CSAK a kapacitás-adatokat és a gép óradíját mozdítja', () => {
    const b = calcQuote({ ...EXCEL, cycleTimeS: 200 }, DEFAULT_QUOTE_CALC_SETTINGS)
    expect(b.piecesPerHour).toBeCloseTo(144, 6)
    expect(b.machineHourlyHuf).toBeCloseTo(1620, 6)
  })

  it('a fészekszám VISZONT osztja a munkadíjat (lövésár / fészek)', () => {
    const b = calcQuote({ ...EXCEL, cavityCount: 16 }, DEFAULT_QUOTE_CALC_SETTINGS)
    expect(b.laborPer100Eur).toBeCloseTo(1.5202702702702703, 6)
  })

  it('ismeretlen gépnév → az ELSŐ gép (a v3 tartaléka), nem hiba', () => {
    expect(
      calcQuote({ ...EXCEL, machineName: 'nincs ilyen' }, DEFAULT_QUOTE_CALC_SETTINGS)
        .machineHourlyHuf,
    ).toBeCloseTo(130 * 180, 3) // Műanyag 130 HUF/lövés
  })
})

// A port három kimondott eltérése a v3-tól: a nullák nem szülhetnek
// `Infinity`-t vagy `NaN`-t egy PÉNZÜGYI mezőben.
describe('nulla-védelem — a mag nem oszt nullával', () => {
  it('nulla fészekszám: a munkadíj véges (a mag 1-gyel véd)', () => {
    const b = calcQuote({ ...EXCEL, cavityCount: 0 }, DEFAULT_QUOTE_CALC_SETTINGS)
    expect(b.laborPer100Eur).toBeCloseTo((90 / 370) * 100, 6)
    expect(Number.isFinite(b.totalPerPieceEur)).toBe(true)
  })

  it('nulla ciklusidő: a kapacitás véges, nem Infinity', () => {
    const b = calcQuote({ ...EXCEL, cycleTimeS: 0 }, DEFAULT_QUOTE_CALC_SETTINGS)
    expect(Number.isFinite(b.piecesPerHour)).toBe(true)
    expect(Number.isFinite(b.machineHourlyHuf)).toBe(true)
  })
})

// A NÉVLEGES CIKLUSIDŐ (12. terv 1. feladat, 72. döntés). A gép-tábla óradíj-
// oszlopa (`O6 = L6*(60/$C$9)*60`) a `C9 = 20` cellán áll — a lövésár tehát egy
// 20 s-os ciklusidőn rögzített óradíj. A jelzés az ÁRAT nem mozdítja.
describe('NOMINAL_CYCLE_TIME_S — a lövésár mögötti névleges ciklusidő', () => {
  it('20 s — a gép-tábla O oszlopa ezzel képzi az óradíjat ($C$9 = 20)', () => {
    expect(NOMINAL_CYCLE_TIME_S).toBe(20)
    // Excel O7: Idra 90 HUF/lövés × (60/20) × 60 = 16 200 HUF/h
    const r = calcQuote({ ...EXCEL, cycleTimeS: 20 }, DEFAULT_QUOTE_CALC_SETTINGS)
    expect(r.machineHourlyHuf).toBeCloseTo(16200, 6)
    expect(r.cycleTimeOffNominal).toBe(false)
  })

  it('a névlegestől ±25%-nál jobban eltérő ciklusidő JELEZ, de az árat nem mozdítja', () => {
    const a = calcQuote(EXCEL, DEFAULT_QUOTE_CALC_SETTINGS)
    const b = calcQuote({ ...EXCEL, cycleTimeS: 40 }, DEFAULT_QUOTE_CALC_SETTINGS)
    expect(b.cycleTimeOffNominal).toBe(true)
    expect(b.laborPer100Eur).toBeCloseTo(a.laborPer100Eur, 10)
  })
})

describe('postProcessPieceEur — utómunka darabár (Excel D–F)', () => {
  it('óradíj / (3600/idő) / árfolyam: 3000 HUF/óra, 12 s → 0,027027… €/db', () => {
    expect(postProcessPieceEur({ cycleTimeS: 12, hourlyRateHuf: 3000 }, 370)).toBeCloseTo(
      0.027027027,
      8,
    )
  })

  it('nulla ciklusidő → 0, nem Infinity (a fél kitöltött sor nem robbanthatja fel az árat)', () => {
    expect(postProcessPieceEur({ cycleTimeS: 0, hourlyRateHuf: 3000 }, 370)).toBe(0)
  })
})

describe('DEFAULT_QUOTE_CALC_SETTINGS — a v3 defaultjai, változatlanul', () => {
  it('370 HUF/EUR; Műanyag 130/250 g, Idra 90/1000 g, Agrati 110/1000 g; leégés 6%, engusz 25%, 16 h/nap, MPB 3', () => {
    expect(DEFAULT_QUOTE_CALC_SETTINGS).toEqual({
      eurHuf: 370,
      machines: [
        { name: 'Műanyag', shotFeeHuf: 130, maxShotWeightG: 250 },
        { name: 'Idra', shotFeeHuf: 90, maxShotWeightG: 1000 },
        { name: 'Agrati', shotFeeHuf: 110, maxShotWeightG: 1000 },
      ],
      burnRate: 0.06,
      sprueRate: 0.25,
      workHoursPerDay: 16,
      workdaysPerMonth: 21,
      defaultMpbEurPerKg: 3,
    })
  })
})
