/**
 * Az ajánlati lap tiszta segédrétege (12. terv 2. feladat).
 *
 * A KÉPLET nincs itt: azt a `calcQuoteRow` / `calcQuoteSheet` adja a
 * contractsból — ugyanaz a mag, amit a „Csaba" lap 38 cella-tesztje mér. Itt
 * csak az van, amit a képernyő tesz hozzá: szöveg ↔ szám a mentéshez, az
 * előtöltés a terméktörzsből, és a sor saját azonossága.
 */
import { describe, expect, it } from 'vitest'
import {
  URES_SOR,
  bemenetbolSor,
  sorbolBemenet,
  kihagyottSorok,
  kulcsbolSzazalek,
  sorokBol,
  szazalekbolKulcs,
  termekbolSor,
  ujSorId,
  type TermekElotoltes,
} from './ajanlatSeged'

/** Egy TELJES adatú termék a törzsből — a 102-ből 77 ilyen (75%). */
const TERMEK: TermekElotoltes = {
  drawingNumber: '700-00039',
  productName: 'Rasterring small',
  nestCount: 8,
  weightPerPiece: 4,
  cycleTime: 20,
  material: 'z-410',
}

describe('termekbolSor — előtöltés a terméktörzsből (75%-os lefedettség)', () => {
  it('a kitöltött termék hat mezőt tölt', () => {
    const sor = termekbolSor(URES_SOR, TERMEK)
    expect(sor.partNumber).toBe('700-00039')
    expect(sor.name).toBe('Rasterring small')
    expect(sor.cavityCount).toBe('8')
    expect(sor.weightG).toBe('4')
    expect(sor.cycleTimeS).toBe('20')
    expect(sor.material).toBe('z-410')
  })

  it('a HIÁNYOS terméknél a hiányzó mező ÜRESEN marad — nem 0', () => {
    // A 102-ből 25 termék hiányos. Egy „automatikusnak látszó, de 0-t író"
    // mező rosszabb, mint a nyíltan üres.
    const sor = termekbolSor(URES_SOR, {
      drawingNumber: 'X',
      productName: 'Y',
      nestCount: null,
      weightPerPiece: null,
      cycleTime: null,
      material: 'z-410',
    })
    expect(sor.cavityCount).toBe('')
    expect(sor.weightG).toBe('')
    expect(sor.cycleTimeS).toBe('')
  })

  it('az előtöltés JAVASLAT, nem zár: a súly felülírható marad', () => {
    // A két valós Excel-sor UGYANAZ a termék, 4 g és 10,8 g súllyal.
    const a = termekbolSor(URES_SOR, TERMEK)
    const b = { ...a, weightG: '10.8' }
    expect(bemenetbolSor(b).weightG).toBeCloseTo(10.8, 9)
  })

  it('a kézzel írt árakat és a szerszám-bontást NEM nullázza', () => {
    const kezzel = { ...URES_SOR, postProcessEur: '0,117', toolBlockEur: '4000' }
    const sor = termekbolSor(kezzel, TERMEK)
    expect(sor.postProcessEur).toBe('0,117')
    expect(sor.toolBlockEur).toBe('4000')
  })
})

describe('a sor AZONOSSÁGA nem a rajzszám', () => {
  it('két sor ugyanazzal a rajzszámmal két KÜLÖNBÖZŐ id-t kap', () => {
    expect(ujSorId()).not.toBe(ujSorId())
  })
})

describe('bemenetbolSor — szöveg → szám a mentéshez', () => {
  it('magyar tizedesvesszőt is elfogad', () =>
    expect(bemenetbolSor({ ...URES_SOR, weightG: '10,8' }).weightG).toBeCloseTo(10.8, 9))
  it('negatívot 0-ra vág (a szerver is elutasítaná)', () =>
    expect(bemenetbolSor({ ...URES_SOR, toolSlideEur: '-5' }).toolSlideEur).toBe(0))
  it('a félkész sor is menthető — üres mező = 0, nem NaN', () =>
    expect(Number.isNaN(bemenetbolSor(URES_SOR).weightG)).toBe(false))
  it('a szöveges mezőket változatlanul viszi át', () => {
    const sor = bemenetbolSor({ ...URES_SOR, partNumber: '700-00039', note: 'próba' })
    expect(sor.partNumber).toBe('700-00039')
    expect(sor.note).toBe('próba')
  })
})

describe('sorokBol — az idegen `items` blob nem viheti el a listát', () => {
  it('a nem-tömb üres listát ad', () => {
    expect(sorokBol('')).toEqual([])
    expect(sorokBol(null)).toEqual([])
  })
  it('az ép sort átengedi, a hiányosat KIHAGYJA (nem NaN-t visz az összegbe)', () => {
    const ep = bemenetbolSor({ ...URES_SOR, id: 'r1', weightG: '4', cavityCount: '8' })
    // Egy v3-ból örökölt tétel: nincs se `weightG`, se `cavityCount`.
    expect(sorokBol([ep, { description: 'régi tétel', qty: 3 }])).toEqual([ep])
  })
})

describe('kihagyottSorok — a kihagyás LÁTSZIK, nem némán vész el', () => {
  it('ép blobnál nulla', () => {
    const ep = bemenetbolSor({ ...URES_SOR, id: 'r1', weightG: '4', cavityCount: '8' })
    expect(kihagyottSorok([ep])).toBe(0)
    expect(kihagyottSorok([])).toBe(0)
  })
  it('a nem-tömb blob is nulla (nincs mit elveszíteni)', () => {
    expect(kihagyottSorok('')).toBe(0)
    expect(kihagyottSorok(null)).toBe(0)
  })
  it('megszámolja, hány tételt nem tud beolvasni', () => {
    const ep = bemenetbolSor({ ...URES_SOR, id: 'r1', weightG: '4', cavityCount: '8' })
    expect(kihagyottSorok([ep, { description: 'régi tétel' }, 42])).toBe(2)
  })
})

describe('sorbolBemenet — a mentett sor visszatöltése a mezőkbe', () => {
  it('oda-vissza megőrzi a számokat', () => {
    const eredeti = bemenetbolSor({
      ...URES_SOR,
      id: 'r1',
      weightG: '10,8',
      cavityCount: '8',
      cycleTimeS: '20',
      yearlyQty: '200000',
      toolBlockEur: '4000',
    })
    const vissza = bemenetbolSor(sorbolBemenet(eredeti))
    expect(vissza).toEqual(eredeti)
  })

  it('a szerszám-beépítés kapcsolója BOOLEAN marad az oda-vissza úton', () => {
    // 10. kör: a kapcsoló SORONKÉNTI (75. döntés). Ha a mezők közti
    // szöveg-oda-vissza „true"-vá vagy ''-vé mosná, a másolt sor rossz módban
    // árazna — és a mentett ajánlat száma megváltozna.
    const be = bemenetbolSor({ ...URES_SOR, id: 'r1', toolInPiecePrice: true, toolAmortQty: '50000' })
    expect(be.toolInPiecePrice).toBe(true)
    expect(be.toolAmortQty).toBe(50000)
    const vissza = sorbolBemenet(be)
    expect(vissza.toolInPiecePrice).toBe(true)
    expect(vissza.toolAmortQty).toBe('50000')
    expect(bemenetbolSor(vissza)).toEqual(be)
  })

  it('az ÜRES sor kikapcsolt beépítéssel indul — a mai viselkedés az alapértelmezés', () => {
    expect(URES_SOR.toolInPiecePrice).toBe(false)
    expect(bemenetbolSor(URES_SOR).toolInPiecePrice).toBe(false)
  })

  it('a nulla mező ÜRESEN jön vissza — a félkész sor félkésznek látszik', () => {
    // A `weightG: 0` a „még nem írtam be" állapot: 0-t kiírva a mező
    // kitöltöttnek látszana, és a számolt cella 0 Ft-ot mondana.
    const b = sorbolBemenet(bemenetbolSor(URES_SOR))
    expect(b.weightG).toBe('')
    expect(b.cavityCount).toBe('')
  })
})

/**
 * 10. kör utójavítás: a haszonkulcs-mező a KIÍRÁST kerekítette egy tizedesre,
 * a TÁROLT értéket nem — 12,34% beírására a lap „12,3%"-ot állított, miközben
 * 1,1234-gyel árazott. Pénzügyi képernyőn a kiírt és a használt kulcs
 * ugyanaz a szám kell legyen.
 */
describe('haszonkulcs — a kiírt százalék és a tárolt kulcs ugyanaz', () => {
  it('a beírt 12,34% NEM csonkul 12,3-ra', () => {
    expect(szazalekbolKulcs(12.34)).toBeCloseTo(0.1234, 12)
    expect(kulcsbolSzazalek(0.1234)).toBe(12.34)
  })
  it('oda-vissza: amit a mező kiír, azzal árazunk', () => {
    for (const sz of [0, 5, 12.34, 15, 7.5, 33.33, 100]) {
      const kulcs = szazalekbolKulcs(sz)
      expect(kulcsbolSzazalek(kulcs)).toBe(sz)
    }
  })
  it('a lebegőpontos zaj nem szivárog ki a mezőbe', () => {
    // 0,15 × 100 = 15,000000000000002 — kerekítés nélkül EZ került a mezőbe.
    expect(kulcsbolSzazalek(0.15)).toBe(15)
    expect(kulcsbolSzazalek(0.07)).toBe(7)
  })
  it('egy MÁR MENTETT, kerekítetlen kulcs igazat mond, nem kerekítve hazudik', () => {
    // A 4.28.0 ezt 0,1234-ként mentette és „12,3%"-ot írt ki.
    expect(kulcsbolSzazalek(0.1234)).toBe(12.34)
  })
  it('szemét bevitel 0 kulcs', () => {
    expect(szazalekbolKulcs(Number.NaN)).toBe(0)
    expect(szazalekbolKulcs(-5)).toBe(0)
  })
})
