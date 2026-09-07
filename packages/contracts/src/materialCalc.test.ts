/**
 * Anyagfogyás-számítómag (10. terv 2. feladat, 63. döntés) — a v3
 * `@produktivpro/shared/materialCalc` portja a v4 alakjaira egyszerűsítve:
 * a számok valódi számok, a műszak közvetlenül `productId`-t hordoz (a
 * szerver a rendelés-joint SQL-ben végzi el).
 */
import { describe, expect, it } from 'vitest'
import { computeConsumptionKg, materialNameMatches, shotConsumptionKg } from './materialCalc.ts'

describe('materialCalc — anyagfogyás (63. döntés)', () => {
  it('név-párosítás kétirányú tartalmazás, ékezet- és kisbetű-érzéketlen; 2 karakter alatt sosem', () => {
    expect(materialNameMatches('Z410 tömb', 'Z410')).toBe(true)
    expect(materialNameMatches('z410', 'Z410 TÖMB')).toBe(true)
    expect(materialNameMatches('Z', 'Z410')).toBe(false)
    expect(materialNameMatches('Z410', '')).toBe(false)
  })

  it('lövésenkénti fogyás: fészek × darabsúly + beömlő, kg-ban; hiányzó fészek = 1', () => {
    expect(shotConsumptionKg({ nestCount: 4, weightPerPieceG: 10, spruWeightG: 5 }, 1000)).toBe(45)
    expect(shotConsumptionKg({ nestCount: null, weightPerPieceG: 10, spruWeightG: 0 }, 100)).toBe(1)
    expect(shotConsumptionKg({ nestCount: 4, weightPerPieceG: 10, spruWeightG: 5 }, 0)).toBe(0)
  })

  it('összfogyás: csak az afterDate UTÁNI (>) műszakok, csak párosuló anyagú termékek; egy tizedesre kerekít', () => {
    const shifts = [
      { productId: 'p1', date: '2026-09-01', shotsCount: 1000 },
      { productId: 'p1', date: '2026-09-02', shotsCount: 1000 },
      { productId: 'p2', date: '2026-09-02', shotsCount: 500 }, // másik anyag — kimarad
    ]
    const products = [
      { id: 'p1', material: 'Z410', nestCount: 2, weightPerPieceG: 10, spruWeightG: 0 },
      { id: 'p2', material: 'PA66', nestCount: 1, weightPerPieceG: 10, spruWeightG: 0 },
    ]
    expect(computeConsumptionKg('Z410 tömb', shifts, products, { afterDate: '2026-09-01' })).toBe(20)
    // afterDate nélkül minden Z410-es műszak számít.
    expect(computeConsumptionKg('Z410 tömb', shifts, products, {})).toBe(40)
    // Ismeretlen termékű műszak nem dob, csak kimarad.
    expect(
      computeConsumptionKg('Z410 tömb', [{ productId: 'nincs', date: '2026-09-02', shotsCount: 10 }], products, {}),
    ).toBe(0)
  })
})

/**
 * ILLESZTÉSI VIZSGÁLAT (lánc-5). A Gyártás modul kimondottan azért fagyasztja
 * a műszakra a fészekszámot (0011), hogy „a törzsadat átírása ne írja át a
 * régi tényt" — az Anyag modul viszont a termék MAI fészkével szorozta a
 * lövésszámot. Ugyanarra az 50 lövéses műszakra a Gyártás 200 db-ot mondott
 * (fészek 4), az Anyag 400 db-nyi beolvasztott fémet (fészek 8), és a becsült
 * alapanyag-készlet egyetlen törzsadat-javítástól, VISSZAMENŐLEG csúszott el.
 */
describe('a műszakra befagyasztott fészekszám nyer a termék MAI értékével szemben', () => {
  const termek = {
    id: 'p1',
    material: 'Z410',
    nestCount: 8, // a MAI, javított érték
    weightPerPieceG: 20,
    spruWeightG: null,
  }

  it('a műszak saját fészekszámával számol, ha van', () => {
    const kg = computeConsumptionKg(
      'Z410 tömb',
      [{ productId: 'p1', date: '2026-09-05', shotsCount: 50, nestCount: 4 }],
      [termek],
    )
    expect(kg).toBe(4) // 50 × (4 × 20 g) = 4 kg — NEM 8
  })

  it('fészekszám nélküli (0011 előtti) műszaknál a termék mai értéke a tartalék', () => {
    const kg = computeConsumptionKg(
      'Z410 tömb',
      [{ productId: 'p1', date: '2026-09-05', shotsCount: 50 }],
      [termek],
    )
    expect(kg).toBe(8)
  })

  it('a 0 vagy negatív befagyasztott fészek nem tekinthető ténynek', () => {
    const kg = computeConsumptionKg(
      'Z410 tömb',
      [{ productId: 'p1', date: '2026-09-05', shotsCount: 50, nestCount: 0 }],
      [termek],
    )
    expect(kg).toBe(8)
  })
})
