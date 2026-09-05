/**
 * Az ajánlati lap számítómagja (12. terv 1. feladat, 69–73. döntés).
 *
 * A horgony a „Csaba" munkalap 2. és 3. sora, CELLÁRA pontosan (a feltárás
 * `arajanlat-excel-kiiratas.txt` kiíratásából). A fej: `eurHuf: 355` (AD1),
 * `mpbEurPerKg: 3,57` (AG1), leégés 6%, engusz 25%, 16 h/nap, gép: Agrati
 * (110 HUF/lövés, 1000 g).
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_QUOTE_CALC_SETTINGS } from './quoteCalc.ts'
import {
  QUOTE_MAX_ROWS,
  calcQuoteRow,
  calcQuoteSheet,
  parseQuoteHead,
  quoteRowSchema,
} from './quoteSheet.ts'

const FEJ = {
  ...DEFAULT_QUOTE_CALC_SETTINGS,
  eurHuf: 355, // Csaba AD1 — NEM a 370 és NEM a 380
  mpbEurPerKg: 3.57, // Csaba AG1
}

/** Csaba 2. sor — 700-00039 Rasterring small, 246x196, 4 g. */
const SOR2 = {
  id: 'r1',
  partNumber: '700-00039',
  name: 'Rasterring small',
  cavityCount: 8,
  material: 'z-410',
  toolSizeNote: '246x196',
  weightG: 4,
  cycleTimeS: 20,
  yearlyQty: 200000,
  machineName: 'Agrati',
  postProcessEur: 0,
  coatingEur: 0,
  toolBlockEur: 4000,
  toolMachiningEur: 4500,
  toolSlideEur: 0,
  toolHotRunnerEur: 0,
  toolTrialEur: 0,
  note: '',
}
/** Csaba 3. sor — UGYANAZ a rajzszám, 246x296, 10,8 g. */
const SOR3 = { ...SOR2, id: 'r2', toolSizeNote: '246x296', weightG: 10.8 }

describe('calcQuoteRow — a „Csaba" lap 2. sorának celláival', () => {
  const r = calcQuoteRow(SOR2, FEJ)

  it('S2 anyagár/db = 0,0151368 €', () =>
    expect(r.materialPerPieceEur).toBeCloseTo(0.0151368, 10))
  it('T2 öntési munkadíj/db = 0,038732394366197184 € (110/8/355)', () =>
    expect(r.laborPerPieceEur).toBeCloseTo(0.038732394366197184, 12))
  it('W2 darab ár össz = 0,05386919436619718 €', () =>
    expect(r.piecePriceEur).toBeCloseTo(0.05386919436619718, 12))
  it('X2 éves öntési munkadíj = 7746,478873239436 €', () =>
    expect(r.yearlyLaborEur).toBeCloseTo(7746.478873239436, 6))
  it('Y2 éves szükséges idő = 138,88888888888889 h', () =>
    expect(r.hoursForYearlyQty).toBeCloseTo(138.88888888888889, 9))
  it('Z2 nap = 8,680555555555555 (16 órás műszakkal)', () =>
    expect(r.daysForYearlyQty).toBeCloseTo(8.680555555555555, 9))
  it('AB2 óradíj = 55,774647887323944 € (19 800 HUF / 355)', () => {
    expect(r.machineHourlyHuf).toBeCloseTo(19800, 6)
    expect(r.machineHourlyEur).toBeCloseTo(55.774647887323944, 9)
  })
  it('lövéssúly = 8 × 4 × 1,25 = 40 g, az Agrati 1000 g-os korlátja alatt', () => {
    expect(r.shotWeightG).toBeCloseTo(40, 9)
    expect(r.shotWeightExceedsMachine).toBe(false)
  })
})

describe('calcQuoteRow — a 3. sor: UGYANAZ a rajzszám, más súly', () => {
  const r = calcQuoteRow(SOR3, FEJ)
  it('S3 anyagár/db = 0,04086936 €', () =>
    expect(r.materialPerPieceEur).toBeCloseTo(0.04086936, 10))
  it('T3 munkadíj VÁLTOZATLAN — a súly nem hat rá', () =>
    expect(r.laborPerPieceEur).toBeCloseTo(0.038732394366197184, 12))
  it('W3 darab ár össz = 0,07960175436619718 €', () =>
    expect(r.piecePriceEur).toBeCloseTo(0.07960175436619718, 12))
})

describe('szerszámár — a BONTÁS ÖSSZEGE (eltérés az Excel G2 = J2+L2-től)', () => {
  it('üres csúszkával és melegcsatornával az Excel 8500-át adja', () =>
    expect(calcQuoteRow(SOR2, FEJ).toolPriceEur).toBeCloseTo(8500, 6))

  // EZ a valódi állítás: az Excel G2 itt is 8500-at adna — némán 1400-zal
  // kevesebbet. A v4 nem replikálja.
  it('kitöltött csúszka + melegcsatorna + próbaöntés BENNE van az összegben', () => {
    const bovitett = { ...SOR2, toolSlideEur: 900, toolHotRunnerEur: 500, toolTrialEur: 300 }
    expect(calcQuoteRow(bovitett, FEJ).toolPriceEur).toBeCloseTo(10200, 6)
  })

  it('a szerszámár NEM megy bele a darabárba', () => {
    const dragabb = { ...SOR2, toolBlockEur: 999999 }
    expect(calcQuoteRow(dragabb, FEJ).piecePriceEur).toBeCloseTo(
      calcQuoteRow(SOR2, FEJ).piecePriceEur,
      12,
    )
  })
})

describe('utómunka és bevonat — kézi €/db, a darabárba adódik (Excel U + V → W)', () => {
  it('0,117 utómunka + 0,02 bevonat pontosan 0,137-tel emeli a W-t', () => {
    const alap = calcQuoteRow(SOR2, FEJ).piecePriceEur
    const r = calcQuoteRow({ ...SOR2, postProcessEur: 0.117, coatingEur: 0.02 }, FEJ)
    expect(r.piecePriceEur).toBeCloseTo(alap + 0.137, 12)
  })
})

describe('ciklusidő-eltérés — FIGYELMEZTETÉS, az árat NEM mozdítja', () => {
  it('20 s = a névleges, nincs jelzés', () =>
    expect(calcQuoteRow(SOR2, FEJ).cycleTimeOffNominal).toBe(false))
  it('25 s: az óradíj a névleges 80%-a — a ±25%-os sávon BELÜL', () =>
    expect(calcQuoteRow({ ...SOR2, cycleTimeS: 25 }, FEJ).cycleTimeOffNominal).toBe(false))
  it('40 s: az óradíj a névleges 50%-a — JELEZ', () =>
    expect(calcQuoteRow({ ...SOR2, cycleTimeS: 40 }, FEJ).cycleTimeOffNominal).toBe(true))
  it('a jelzés az ÁRAT nem érinti — 40 s-nál is 0,038732… a munkadíj', () =>
    expect(calcQuoteRow({ ...SOR2, cycleTimeS: 40 }, FEJ).laborPerPieceEur).toBeCloseTo(
      0.038732394366197184,
      12,
    ))
})

describe('calcQuoteSheet — ajánlat-szintű összesítő a két valós sorra', () => {
  const { rows, totals } = calcQuoteSheet(FEJ, [SOR2, SOR3])

  it('mind a két sor kiszámolva', () => expect(rows).toHaveLength(2))
  it('szerszámár össz = 2 × 8500 = 17 000 €', () =>
    expect(totals.toolPriceEur).toBeCloseTo(17000, 6))
  it('éves árbevétel = 10 773,838873239436 + 15 920,350873239437 = 26 694,18974647887 €', () =>
    expect(totals.yearlyRevenueEur).toBeCloseTo(26694.18974647887, 6))
  it('éves öntési munkadíj = 2 × 7746,478873239436 = 15 492,957746478873 €', () =>
    expect(totals.yearlyLaborEur).toBeCloseTo(15492.957746478873, 6))
  it('éves anyagigény = 848 + 2289,6 = 3137,6 kg (leégéssel)', () =>
    expect(totals.yearlyMaterialKg).toBeCloseTo(3137.6, 6))
  it('éves gépóra = 2 × 138,88888888888889 = 277,77777777777777 h', () =>
    expect(totals.hoursForYearlyQty).toBeCloseTo(277.77777777777777, 6))
  it('üres ajánlaton minden összesítő 0, és nem NaN', () => {
    const ures = calcQuoteSheet(FEJ, [])
    expect(ures.totals.toolPriceEur).toBe(0)
    expect(ures.totals.yearlyRevenueEur).toBe(0)
    expect(Number.isNaN(ures.totals.yearlyMaterialKg)).toBe(false)
  })
})

describe('A FEJ FAGYASZT — ez a terv legfontosabb állítása', () => {
  it('355-ös árfolyammal 0,038732…, 370-essel 0,037162… — a fej dönt, nem a default', () => {
    expect(calcQuoteRow(SOR2, { ...FEJ, eurHuf: 370 }).laborPerPieceEur).toBeCloseTo(
      110 / 8 / 370,
      12,
    )
    expect(calcQuoteRow(SOR2, FEJ).laborPerPieceEur).toBeCloseTo(110 / 8 / 355, 12)
  })
  it('a DEFAULT_QUOTE_CALC_SETTINGS megváltoztatása NEM hat a fejjel számolt sorra', () => {
    // A fej TELJES beállítás-készletet hordoz: a mag semmit nem olvas a defaultból.
    const r = calcQuoteRow(SOR2, {
      ...FEJ,
      machines: [{ name: 'Agrati', shotFeeHuf: 110, maxShotWeightG: 1000 }],
    })
    expect(r.laborPerPieceEur).toBeCloseTo(0.038732394366197184, 12)
  })
})

describe('parseQuoteHead — a tárolt `calc` blob visszaolvasása', () => {
  it('ép blobot változatlanul ad vissza', () => expect(parseQuoteHead(FEJ).eurHuf).toBe(355))
  it('ÜRES string (a quotes.calc DB-alapértéke) → defaultok, nem robbanás', () =>
    expect(parseQuoteHead('').eurHuf).toBe(DEFAULT_QUOTE_CALC_SETTINGS.eurHuf))
  it('hiányos blobnál mezőnként esik vissza a defaultra', () =>
    expect(parseQuoteHead({ eurHuf: 355 }).sprueRate).toBe(0.25))
  it('szemét gép-táblánál a default gépek jönnek (nem üres lista)', () =>
    expect(parseQuoteHead({ machines: 'nem tömb' }).machines).toHaveLength(3))
  it('negatív árfolyam a defaultra esik — nullával/negatívval nem árazunk', () =>
    expect(parseQuoteHead({ eurHuf: -1 }).eurHuf).toBe(DEFAULT_QUOTE_CALC_SETTINGS.eurHuf))
})

describe('quoteRowSchema — a bizalmi határ', () => {
  it('elfogadja a valós sort', () => expect(quoteRowSchema.safeParse(SOR2).success).toBe(true))
  it('negatív súlyt elutasít (néma negatív darabár)', () =>
    expect(quoteRowSchema.safeParse({ ...SOR2, weightG: -1 }).success).toBe(false))
  it('negatív szerszám-tételt elutasít', () =>
    expect(quoteRowSchema.safeParse({ ...SOR2, toolSlideEur: -5 }).success).toBe(false))
  it('ismeretlen mezőt elutasít (`.strict()`)', () =>
    expect(quoteRowSchema.safeParse({ ...SOR2, xyz: 1 }).success).toBe(false))
  it('a sor-plafon 200', () => expect(QUOTE_MAX_ROWS).toBe(200))
})
