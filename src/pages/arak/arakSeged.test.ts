/**
 * Az Árak képernyő tiszta segédrétege (11. terv 2. feladat, 67–68. döntés).
 *
 * A számokat a `materialPriceCalc` magja adja — itt csak az van, amit a
 * képernyő tesz hozzá: szűrés, élő újraszámolás, a beviteli mező érvényessége
 * és a korrekció iránya.
 */
import { describe, expect, it } from 'vitest'
import { arSorok, korrekcioIrany, mpErvenyes, mpSzam, szurtSorok, type ArakSor } from './arakSeged'

const ELA = 'pl-ela'
const SEIDEL = 'pl-seidel'

const MINTA: ArakSor[] = [
  {
    listId: ELA,
    sorszam: 0,
    customer: 'Ela',
    partNumber: '90ZA-B001-06',
    name: 'zárbetét - 3mm',
    weightG: 14.85,
    basePricePer100Eur: 20.89,
    lotSize: '',
    linked: true,
    productId: 'p1',
    burnRate: 0.06,
    mpbEurPerKg: 2.33,
    currentMpEurPerKg: 3.35,
    duplikatumJelolt: false,
    parositatlan: false,
    ikerPartNumber: null,
  },
  {
    listId: ELA,
    sorszam: 1,
    customer: 'Ela',
    partNumber: 'ZARBETET-2',
    name: 'Zárbetét fedél',
    weightG: 10,
    basePricePer100Eur: 12,
    lotSize: '',
    linked: false,
    productId: null,
    burnRate: 0.06,
    mpbEurPerKg: 2.33,
    currentMpEurPerKg: 3.35,
    duplikatumJelolt: false,
    parositatlan: false,
    ikerPartNumber: null,
  },
  {
    listId: SEIDEL,
    sorszam: 2,
    customer: 'Seidel Gmbh&co Kg',
    partNumber: 'MB44',
    name: 'RING ZAMAK',
    weightG: 34,
    basePricePer100Eur: 15.99788,
    lotSize: 10000,
    linked: true,
    productId: 'p2',
    burnRate: 0.06,
    mpbEurPerKg: 3,
    currentMpEurPerKg: 3.57,
    duplikatumJelolt: true,
    parositatlan: false,
    ikerPartNumber: null,
  },
  {
    listId: SEIDEL,
    sorszam: 3,
    customer: 'Seidel Gmbh&co Kg',
    partNumber: '',
    name: 'Euroloc 3 sperrhacken',
    weightG: null,
    basePricePer100Eur: 12,
    lotSize: null,
    linked: false,
    productId: null,
    burnRate: 0.06,
    mpbEurPerKg: 3,
    currentMpEurPerKg: 3.57,
    duplikatumJelolt: false,
    parositatlan: true,
    ikerPartNumber: '37409035',
  },
]

describe('szurtSorok — vevő + szabadszöveg', () => {
  it('vevő nélkül minden sor', () => {
    expect(szurtSorok(MINTA, { lista: '', szoveg: '' })).toHaveLength(4)
  })

  it('vevőre szűkít az árlista AZONOSÍTÓJÁVAL (a név nem egyedi)', () => {
    expect(szurtSorok(MINTA, { lista: ELA, szoveg: '' })).toHaveLength(2)
  })

  it('szabadszöveg: cikkszám, megnevezés és vevő — ÉKEZET-ÉRZÉKETLEN', () => {
    expect(szurtSorok(MINTA, { lista: '', szoveg: 'zarbetet' })).toHaveLength(2)
    expect(szurtSorok(MINTA, { lista: '', szoveg: '90za' })).toHaveLength(1)
    expect(szurtSorok(MINTA, { lista: '', szoveg: 'seidel' })).toHaveLength(2)
  })

  it('a két szűrő ÉS-kapcsolatban áll', () => {
    expect(szurtSorok(MINTA, { lista: ELA, szoveg: 'seidel' })).toHaveLength(0)
  })
})

describe('arSorok — élő újraszámolás a beírt anyagárral', () => {
  it('a tárolt MP-vel a mag invariánsát adja (Ela 90ZA-B001-06)', () => {
    const sor = arSorok(MINTA, {})[0]
    expect(sor.currentPerPiece).toBeCloseTo(0.22495582, 8)
    expect(sor.laborPer100).toBeCloseTo(17.222347, 6)
  })

  it('a beírt MP azonnal átvezet — MENTÉS NÉLKÜL', () => {
    const sor = arSorok(MINTA, { [ELA]: 4.0 })[0]
    // 20,89 + 14,85 × (4 − 2,33) × 1,06 / 10 = 23,518747 €/100 db
    expect(sor.currentPer100).toBeCloseTo(23.518747, 6)
    expect(sor.currentPerPiece).toBeCloseTo(0.23518747, 8)
  })

  it('a másik árlista sorát NEM mozdítja', () => {
    const seidel = arSorok(MINTA, { [ELA]: 4.0 })[2]
    // 15,99788 + 34 × (3,57 − 3) × 1,06 / 10 = 18,05216 €/100 db — a SAJÁT MP-jével.
    expect(seidel.currentPerPiece).toBeCloseTo(0.1805216, 8)
  })

  it('a munkadíj a tárolt ÉS a beírt anyagártól is FÜGGETLEN', () => {
    expect(arSorok(MINTA, { [ELA]: 9.99 })[0].laborPer100).toBeCloseTo(17.222347, 6)
  })

  it('súly vagy alapár nélküli sor: nincs szám, nem NULLA', () => {
    const ures = arSorok(MINTA, {})[3]
    expect(ures.currentPerPiece).toBeNull()
    expect(ures.laborPer100).toBeNull()
    expect(ures.korrekcioPer100).toBeNull()
  })
})

describe('mpErvenyes / mpSzam — a beviteli mező őre', () => {
  it('üres, betű és negatív érték NEM ír', () => {
    expect(mpErvenyes('')).toBe(false)
    expect(mpErvenyes('   ')).toBe(false)
    expect(mpErvenyes('abc')).toBe(false)
    expect(mpErvenyes('-1')).toBe(false)
  })

  it('a magyar tizedesvessző ELFOGADOTT', () => {
    expect(mpErvenyes('3,57')).toBe(true)
    expect(mpSzam('3,57')).toBe(3.57)
    expect(mpSzam('3.57')).toBe(3.57)
  })

  it('a nulla érvényes: az „anyagár nélküli ár" legitim beállítás', () => {
    expect(mpErvenyes('0')).toBe(true)
    expect(mpSzam('0')).toBe(0)
  })

  it('érvénytelen bevitelre a szám null — nincs mit menteni', () => {
    expect(mpSzam('abc')).toBeNull()
    expect(mpSzam('')).toBeNull()
  })
})

describe('korrekcioIrany — drágult / olcsóbb / semleges', () => {
  it('pozitív = drágult (warn), negatív = olcsóbb (ok), nulla és hiány = semleges', () => {
    expect(korrekcioIrany(1.74)).toBe('warn')
    expect(korrekcioIrany(-0.5)).toBe('ok')
    expect(korrekcioIrany(0)).toBe('semleges')
    expect(korrekcioIrany(null)).toBe('semleges')
  })
})
