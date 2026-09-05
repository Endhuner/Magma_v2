/**
 * Darabár-kalkulátor — a v3 `src/lib/quoteCalc.ts` HŰ portja (11. terv 3.
 * feladat, 66. döntés).
 *
 * A képletek az eredeti Excelből származnak („Árajánlat KALKULÁTOR MINTA.xlsx"),
 * cellahivatkozásokkal jelölve; a `quoteCalc.test.ts` az Excel TÉNYLEGES
 * értékei ellen méri őket.
 *
 * AMIT KI KELL MONDANI, mert a képlet ránézésre másnak látszik: a **munkadíj
 * nem használja a ciklusidőt**. Tisztán a gép lövésárából és a fészekszámból
 * jön (Excel C23). A ciklusidő és a gép óradíja KIJELZETT kapacitás-adat, az
 * árba nem megy bele — a szerszámár szintén külön tétel. Erre külön teszt-blokk
 * áll, hogy a port ne „javítsa meg" azt, ami nem hibás.
 *
 * HÁROM kimondott eltérés a v3-tól:
 * 1. A `generateQuoteNumber` NEM jön át (66. döntés — nincs ajánlat, aminek
 *    számot adjon).
 * 2. A `postProcessPieceEur` nulla/negatív ciklusidőre 0-t ad, nem `Infinity`-t.
 *    A v3 a HÍVÓ oldalán szűrt; a magban a helye — egy félig kitöltött
 *    utómunka-sor nem szülhet végtelen darabárat.
 * 3. A `cavityCount` és a `cycleTimeS` `Math.max(1, …)`-szal védve: a v3 ezt is
 *    a hívóban tette. A nullázás így a KAPACITÁS-adatokat torzítja, nem az árat
 *    — de a mag akkor sem oszt nullával.
 */

export interface QuoteMachine {
  name: string
  /** Lövésár (HUF/lövés) — ebből származik az óradíj és a munkadíj. */
  shotFeeHuf: number
  /** Kiönthető mennyiség (g/lövés) — e fölött figyelmeztetünk. */
  maxShotWeightG: number
}

export interface QuoteCalcSettings {
  /** HUF/EUR árfolyam. */
  eurHuf: number
  machines: QuoteMachine[]
  /** Leégés (Abbrand) — az anyagigényt növeli. Excel: ×1,06. */
  burnRate: number
  /** Engusz-arány a lövéssúlyban. Excel: ×1,25 (C11 = C10×0,25). */
  sprueRate: number
  /** Műszak-órák naponta (Excel B27 = 16). */
  workHoursPerDay: number
  /** Munkanapok havonta (Excel C5 = C4/21). */
  workdaysPerMonth: number
  /** Default anyagár-bázis (MPB, €/kg). */
  defaultMpbEurPerKg: number
}

export const DEFAULT_QUOTE_CALC_SETTINGS: QuoteCalcSettings = {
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
}

/**
 * A lövésár mögötti NÉVLEGES ciklusidő (s) — az Excelből BIZONYÍTOTT: a
 * gép-tábla óradíj-oszlopa `O6 = L6*(60/$C$9)*60`, és `C9 = 20`. A lövésár
 * tehát egy 20 s-os ciklusidőn rögzített óradíj (12. terv, 72. döntés).
 */
export const NOMINAL_CYCLE_TIME_S = 20

/** Ekkora relatív óradíj-eltéréstől jelzünk (±25%). Az ÁRAT nem mozdítja. */
export const CYCLE_DEVIATION_LIMIT = 0.25

export interface QuoteCalcInput {
  /** 1 db nettó súlya grammban. */
  weightG: number
  yearlyQty: number
  cavityCount: number
  cycleTimeS: number
  /** A beállításokban szereplő gép neve. */
  machineName: string
  /** Anyagár-bázis €/kg (MPB). */
  mpbEurPerKg: number
}

export interface QuoteCalcResult {
  /** Anyagár leégéssel — Excel H2: súly × MPB × (1+leégés) / 10. */
  materialPer100Eur: number
  materialPerPieceEur: number
  /** Munkadíj — Excel C23: lövésár / fészek / árfolyam × 100. */
  laborPer100Eur: number
  laborPerPieceEur: number
  totalPer100Eur: number
  totalPerPieceEur: number
  /** Lövés súlya engusszal — Excel C12: fészek × súly × (1+engusz). */
  shotWeightG: number
  shotWeightExceedsMachine: boolean
  /** A ténylegesen használt gép (ismeretlen névnél az ELSŐ) — a figyelmeztetéshez. */
  machine: QuoteMachine
  /** Gép óradíja — Excel O/P oszlop: lövésár × lövés/óra. */
  machineHourlyHuf: number
  machineHourlyEur: number
  shotsPerHour: number
  piecesPerHour: number
  piecesPerDay: number
  daysForYearlyQty: number
  hoursForYearlyQty: number
  /** Éves anyagigény kg leégéssel — Excel D3. */
  yearlyMaterialKg: number
  /**
   * A valós ciklusidő a NÉVLEGES 20 s-tól ±25%-nál jobban eltér, tehát a
   * lövésár-alapú munkadíj félrevisz (hosszú ciklusú darabot alulárazunk).
   * FIGYELMEZTETÉS: az árat NEM változtatja (72. döntés).
   */
  cycleTimeOffNominal: boolean
}

export function calcQuote(input: QuoteCalcInput, settings: QuoteCalcSettings): QuoteCalcResult {
  const machine =
    settings.machines.find((m) => m.name === input.machineName) ?? settings.machines[0]
  const burn = 1 + settings.burnRate
  // A nullázás a KAPACITÁST torzítja el, nem az árat — de nullával nem osztunk.
  const cavityCount = Math.max(1, input.cavityCount)
  const cycleTimeS = Math.max(1, input.cycleTimeS)

  const materialPer100Eur = (input.weightG * input.mpbEurPerKg * burn) / 10
  // Excel C23 — CIKLUSIDŐ NÉLKÜL. Ez nem hiányzik innen, ez a képlet.
  const laborPer100Eur = (machine.shotFeeHuf / cavityCount / settings.eurHuf) * 100

  const shotsPerHour = 3600 / cycleTimeS
  const piecesPerHour = shotsPerHour * cavityCount
  const piecesPerDay = piecesPerHour * settings.workHoursPerDay
  const shotWeightG = cavityCount * input.weightG * (1 + settings.sprueRate)
  const machineHourlyHuf = machine.shotFeeHuf * shotsPerHour
  const nevlegesOradij = (machine.shotFeeHuf * 3600) / NOMINAL_CYCLE_TIME_S

  return {
    materialPer100Eur,
    materialPerPieceEur: materialPer100Eur / 100,
    laborPer100Eur,
    laborPerPieceEur: laborPer100Eur / 100,
    totalPer100Eur: materialPer100Eur + laborPer100Eur,
    totalPerPieceEur: (materialPer100Eur + laborPer100Eur) / 100,
    shotWeightG,
    shotWeightExceedsMachine: shotWeightG > machine.maxShotWeightG,
    machine,
    machineHourlyHuf,
    machineHourlyEur: machineHourlyHuf / settings.eurHuf,
    shotsPerHour,
    piecesPerHour,
    piecesPerDay,
    daysForYearlyQty: input.yearlyQty / piecesPerDay,
    hoursForYearlyQty: input.yearlyQty / piecesPerHour,
    yearlyMaterialKg: (input.yearlyQty * input.weightG * burn) / 1000,
    cycleTimeOffNominal:
      Math.abs(machineHourlyHuf - nevlegesOradij) / nevlegesOradij > CYCLE_DEVIATION_LIMIT,
  }
}

export interface PostProcessInput {
  /** Egy darab művelet-ideje másodpercben (Excel B oszlop). */
  cycleTimeS: number
  /** A művelet óradíja HUF-ban (Excel C oszlop). */
  hourlyRateHuf: number
}

/**
 * Utómunka darabár €-ban — Excel D–F: db/óra = 3600/idő; db ár =
 * óradíj / db-óra / árfolyam.
 *
 * Nulla vagy negatív ciklusidőnél 0 — a v3-ban ezt a hívó szűrte, itt a mag
 * teszi: egy félig kitöltött sor nem adhat `Infinity` darabárat.
 */
export function postProcessPieceEur(input: PostProcessInput, eurHuf: number): number {
  if (input.cycleTimeS <= 0 || eurHuf <= 0) return 0
  const piecesPerHour = 3600 / input.cycleTimeS
  return input.hourlyRateHuf / piecesPerHour / eurHuf
}
