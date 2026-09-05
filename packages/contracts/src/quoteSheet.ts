/**
 * Ajánlati lap — fej + tételsorok számítómagja (12. terv 1. feladat,
 * 69–73. döntés).
 *
 * A horgony a tulajdonos által ténylegesen vezetett „Csaba" munkalap, cellára
 * pontosan:
 *
 * | cella | jelentés | képlet |
 * |---|---|---|
 * | `S`  | anyagár/db (€)            | `=O*$AG$1*1.06/1000` |
 * | `T`  | öntési munkadíj/db (€)    | `=(AA/D/$AD$1)` |
 * | `U`/`V` | utómunka / bevonat €/db | kézzel írt |
 * | `W`  | darab ár össz (€)         | `=S+T+V+U` |
 * | `X`  | éves öntési munkadíj (€)  | `=T*I` |
 * | `Y`  | éves szükséges idő (h)    | `=I/D*P/60/60` |
 * | `Z`  | nap                       | `=Y/16` |
 * | `AB` | gép óradíja (€)           | `=AA*(60/P)*60/$AD$1` |
 * | `AD1`| €-árfolyam = 355, `AG1` MPB = 3,57 | fej-paraméter |
 *
 * **Új árképlet NEM születik:** a soronkénti számokat a MEGLÉVŐ `calcQuote`
 * adja (`quoteCalc.ts`), csak a fej beállításaival — a mag ezt hívja, nem
 * másolja a képleteket. Ami itt jön hozzá: az utómunka és a bevonat rátétele,
 * a szerszám-bontás összege, az éves számok és az ajánlat-szintű összesítő.
 *
 * A TÍZ KIMONDOTT ELTÉRÉS az Excel szerkezetétől:
 *  1. A vevő (`A` oszlop, soronként ismételve) FEJ-mező — egy ajánlat egy vevőnek megy.
 *  2. Az árfolyam és az MPB fej-mező, mentéskor FAGYASZTVA. A munkafüzet három
 *     árfolyamot (355/370/380) és két MPB-t (3,57/3,00) használ egyszerre;
 *     ajánlatonként EGYET kényszerítünk ki (70. döntés).
 *  3. A lövésár (`AA`, soronként kézzel írt HUF) helyett gép-NÉV, a fej
 *     gép-táblájából. Az eredmény azonos: Agrati = 110 HUF/lövés.
 *  4. A `db ár kalkulátor` `C23` felcserélt gép-hivatkozását (Műanyag→L7,
 *     Idra→L6) NEM replikáljuk — a helyes `H3` ágat követjük (72. döntés).
 *  5. A szerszámár a BONTÁS TELJES összege (+ próbaöntés), nem `G2 = J2 + L2`:
 *     az Excel a `Csúszka` (M) és a `Melegcsat.` (N) oszlopot kihagyja az
 *     összegből, ami néma alulárazás, amint valaki kitölti. Az Excel-invariáns
 *     megmarad: üres M és N mellett 4000 + 4500 = 8500 € (71. döntés).
 *  6. Az `X` „Megjegyzés" fejléc alatti `=T*I` (és az `AD` duplikátuma) helyett
 *     ajánlat-szintű összesítő sáv, saját néven.
 *  7. A `Z2 = Y2/16` beégetett 16-osa helyett `workHoursPerDay` a fejen (a lap
 *     alján a mini-blokk `S11 = 13`-at mond — két ellentmondó szám egy lapon).
 *  8. A `J` „Anyagár (EUR)" és a `K` „Tömb (EUR)" átfedő fogalma EGY mező:
 *     „Tömb / acél (€)" (`toolBlockEur`).
 *  9. A `Q10:V11` mini-blokk (halott `V11` hivatkozás, fordított fejlécek) és a
 *     `B32 = B31*4.3` („a hét 4,3 nap") NEM jön át; a kapacitás a `calcQuote`-ból.
 * 10. Az `U8: 0,117` (az utómunka-lap `F2`-je kézzel odaírva) helyett a soron
 *     élő `postProcessEur` mező.
 *
 * ponytail: az utómunka és a bevonat EGY-EGY szám a soron, nem `operations[]`
 * tömb. A mennyezet: több utómunka-lépést (menet + csomagolás + …) kézzel kell
 * összeadni, és a Kalkulátor oldalról kézzel átírni — pontosan úgy, ahogy ma az
 * Excelben. A felnyitás útja, ha zavaróvá válik: a `postProcessEur` mező
 * `operations: { cycleTimeS, hourlyRateHuf }[]` tömbbé nyílik, és a MÁR MEGLÉVŐ
 * `postProcessPieceEur` fut rajta soronként — a mag kész, csak hívó kell.
 */
import { z } from 'zod'
import {
  DEFAULT_QUOTE_CALC_SETTINGS,
  calcQuote,
  type QuoteCalcSettings,
  type QuoteMachine,
} from './quoteCalc.ts'

/**
 * ELEM-SZÁM PLAFON a tárolt `items` tömbön (a `PRICE_LIST_MAX_ITEMS`
 * precedense): a bizalmi határon a tétel-szám nem lehet korlátlan. A valós
 * lapon KÉT sor van, évi néhány ajánlattal — 200 bőkezű, de véges.
 */
export const QUOTE_MAX_ROWS = 200

/** Egy gép a fej fagyasztott gép-táblájában. */
const machineSchema = z
  .object({
    name: z.string().max(80),
    shotFeeHuf: z.number().nonnegative(),
    maxShotWeightG: z.number().nonnegative(),
  })
  .strict()

/**
 * Egy tételsor — a `quotes.items` JSON-tömb eleme.
 *
 * MINDEN szám `nonnegative()`: a bizalmi határ a szerver. Egy negatív súly
 * néma negatív anyagárat, egy negatív szerszám-tétel néma alulárazást szülne;
 * a felület őre a képernyőn zár, de a route a kapu.
 */
export const quoteRowSchema = z
  .object({
    /**
     * A sor azonossága NEM a rajzszám: a két valós Excel-sor UGYANAZ a
     * `700-00039`, két szerszám-változatban (4 g és 10,8 g).
     */
    id: z.string().min(1).max(64),
    partNumber: z.string().max(120).default(''),
    name: z.string().max(200).default(''),
    material: z.string().max(80).default(''),
    /** Excel `H`: „szerszám méret" (246x196) — szabad szöveg. */
    toolSizeNote: z.string().max(120).default(''),
    note: z.string().max(500).default(''),

    cavityCount: z.number().nonnegative(),
    weightG: z.number().nonnegative(),
    cycleTimeS: z.number().nonnegative(),
    yearlyQty: z.number().nonnegative(),
    /** A fej gép-táblájának egy neve (ismeretlennél az ELSŐ gép — `calcQuote`). */
    machineName: z.string().max(80).default(''),

    /** Excel `U` és `V`: kézzel írt €/db, a darabárba adódik. */
    postProcessEur: z.number().nonnegative(),
    coatingEur: z.number().nonnegative(),

    // A szerszám-bontás. Az összeg KÜLÖN tétel, a darabárba nem megy bele.
    /** Excel `J`+`K` egyesítve: tömb / acél (€). */
    toolBlockEur: z.number().nonnegative(),
    /** Excel `L`: megmunkálás (€). */
    toolMachiningEur: z.number().nonnegative(),
    /** Excel `M`: csúszka (€) — az Excel képlete kihagyja, mi nem. */
    toolSlideEur: z.number().nonnegative(),
    /** Excel `N`: melegcsatorna (€) — ugyanaz. */
    toolHotRunnerEur: z.number().nonnegative(),
    /** Próbaöntés (T0/T1) — az EGYETLEN tétel az Excel oszlopain FELÜL. */
    toolTrialEur: z.number().nonnegative(),
  })
  .strict()

export type QuoteRow = z.infer<typeof quoteRowSchema>

/**
 * A fej — a `quotes.calc` JSON-blob. A TELJES beállítás-készletet hordozza,
 * hogy a mag SEMMIT ne olvasson a defaultból: ez a fagyasztás lényege
 * (70. döntés). A mentett ajánlat számai nem változnak attól, hogy valaki
 * átírja a terméktörzset vagy a kalkulátor eszköz-beállítását.
 */
export const quoteHeadSchema = z
  .object({
    eurHuf: z.number().positive(),
    machines: z.array(machineSchema).min(1).max(50),
    burnRate: z.number().nonnegative(),
    sprueRate: z.number().nonnegative(),
    workHoursPerDay: z.number().positive(),
    workdaysPerMonth: z.number().positive(),
    defaultMpbEurPerKg: z.number().nonnegative(),
    /** Az ajánlat anyagár-bázisa (€/kg) — Csaba `AG1` = 3,57. */
    mpbEurPerKg: z.number().positive(),
  })
  .strict()

export type QuoteSheetHead = QuoteCalcSettings & { mpbEurPerKg: number }

/** Egy kiszámolt tételsor. A számolt oszlopok NEM tárolódnak (70. döntés). */
export interface QuoteRowResult {
  id: string
  /** Excel `S`: anyagár/db (€), leégéssel. */
  materialPerPieceEur: number
  /** Excel `T`: öntési munkadíj/db (€) — a ciklusidőt SZÁNDÉKOSAN nem használja. */
  laborPerPieceEur: number
  /** Excel `W`: darab ár össz (€) = anyagár + munkadíj + utómunka + bevonat. */
  piecePriceEur: number
  /** A szerszám-bontás összege (€) — KÜLÖN tétel, a darabárban nincs benne. */
  toolPriceEur: number
  /** Excel `X`: éves öntési munkadíj (€). */
  yearlyLaborEur: number
  /** Éves árbevétel (€) = darabár × éves mennyiség. */
  yearlyRevenueEur: number
  /** Éves anyagigény (kg), leégéssel. */
  yearlyMaterialKg: number
  /** Excel `Y`: éves mennyiséghez szükséges idő (h). */
  hoursForYearlyQty: number
  /** Excel `Z`: nap (a fej `workHoursPerDay`-ével, nem a beégetett 16-tal). */
  daysForYearlyQty: number
  /** Excel `AB`: a gép óradíja. */
  machineHourlyHuf: number
  machineHourlyEur: number
  shotWeightG: number
  shotWeightExceedsMachine: boolean
  /** A ténylegesen használt gép — a felület a lövésárat ez mellé írja ki. */
  machine: QuoteMachine
  /** A ciklusidő a névleges 20 s-tól ±25%-nál jobban eltér. Az árat nem mozdítja. */
  cycleTimeOffNominal: boolean
}

/** Az ajánlat-szintű összesítő sáv (az Excel `X`/`AD` duplikátuma helyett). */
export interface QuoteSheetTotals {
  toolPriceEur: number
  yearlyRevenueEur: number
  yearlyLaborEur: number
  yearlyMaterialKg: number
  hoursForYearlyQty: number
}

export interface QuoteSheetResult {
  rows: QuoteRowResult[]
  totals: QuoteSheetTotals
}

/**
 * Egy tételsor kiszámolása a FEJ paramétereivel.
 *
 * A darabár-részt a `calcQuote` adja (az Excel `db ár kalkulátor` lapjának 13
 * invariánsával mérve); itt csak a rátét, a szerszám-bontás és az éves számok
 * jönnek hozzá.
 */
export function calcQuoteRow(row: QuoteRow, head: QuoteSheetHead): QuoteRowResult {
  const alap = calcQuote(
    {
      weightG: row.weightG,
      yearlyQty: row.yearlyQty,
      cavityCount: row.cavityCount,
      cycleTimeS: row.cycleTimeS,
      machineName: row.machineName,
      mpbEurPerKg: head.mpbEurPerKg,
    },
    head,
  )

  // Excel W = S + T + V + U. A szerszámár NINCS benne — külön tétel.
  const piecePriceEur =
    alap.materialPerPieceEur + alap.laborPerPieceEur + row.postProcessEur + row.coatingEur

  return {
    id: row.id,
    materialPerPieceEur: alap.materialPerPieceEur,
    laborPerPieceEur: alap.laborPerPieceEur,
    piecePriceEur,
    // A TELJES bontás — az Excel `G2 = J2 + L2` a csúszkát és a melegcsatornát
    // kihagyja; üres M és N mellett az eredmény azonos (8500 €).
    toolPriceEur:
      row.toolBlockEur +
      row.toolMachiningEur +
      row.toolSlideEur +
      row.toolHotRunnerEur +
      row.toolTrialEur,
    yearlyLaborEur: alap.laborPerPieceEur * row.yearlyQty,
    yearlyRevenueEur: piecePriceEur * row.yearlyQty,
    yearlyMaterialKg: alap.yearlyMaterialKg,
    hoursForYearlyQty: alap.hoursForYearlyQty,
    daysForYearlyQty: alap.daysForYearlyQty,
    machineHourlyHuf: alap.machineHourlyHuf,
    machineHourlyEur: alap.machineHourlyEur,
    shotWeightG: alap.shotWeightG,
    shotWeightExceedsMachine: alap.shotWeightExceedsMachine,
    machine: alap.machine,
    cycleTimeOffNominal: alap.cycleTimeOffNominal,
  }
}

/** A teljes lap: soronkénti eredmény + az ajánlat-szintű összesítő. */
export function calcQuoteSheet(
  head: QuoteSheetHead,
  rows: readonly QuoteRow[],
): QuoteSheetResult {
  const kiszamolt = rows.map((r) => calcQuoteRow(r, head))
  const totals: QuoteSheetTotals = {
    toolPriceEur: 0,
    yearlyRevenueEur: 0,
    yearlyLaborEur: 0,
    yearlyMaterialKg: 0,
    hoursForYearlyQty: 0,
  }
  for (const r of kiszamolt) {
    totals.toolPriceEur += r.toolPriceEur
    totals.yearlyRevenueEur += r.yearlyRevenueEur
    totals.yearlyLaborEur += r.yearlyLaborEur
    totals.yearlyMaterialKg += r.yearlyMaterialKg
    totals.hoursForYearlyQty += r.hoursForYearlyQty
  }
  return { rows: kiszamolt, totals }
}

/** Pozitív szám vagy a tartalék — nullával/negatívval nem árazunk. */
function pozitiv(ertek: unknown, tartalek: number): number {
  return typeof ertek === 'number' && Number.isFinite(ertek) && ertek > 0 ? ertek : tartalek
}

/** Nem-negatív szám vagy a tartalék (a leégés és az engusz lehet 0). */
function nemNegativ(ertek: unknown, tartalek: number): number {
  return typeof ertek === 'number' && Number.isFinite(ertek) && ertek >= 0 ? ertek : tartalek
}

/**
 * A tárolt `calc` blob visszaolvasása — mezőnként, defaultra eső, NEM dobó.
 *
 * A `raw` lehet `''` (a `quotes.calc` DB-alapértéke: a `deserializeJsonFields`
 * az üres stringet SZÁNDÉKOSAN kihagyja), objektum, vagy szemét. Egy régi vagy
 * hiányos ajánlat megnyitása nem dönthet el egy képernyőt; a hiányzó mező a
 * mai defaultra esik, és a lap kiírja, mivel számolt.
 */
export function parseQuoteHead(raw: unknown): QuoteSheetHead {
  const d = DEFAULT_QUOTE_CALC_SETTINGS
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>

  const gepek = machineSchema.array().min(1).safeParse(o.machines)

  return {
    eurHuf: pozitiv(o.eurHuf, d.eurHuf),
    machines: gepek.success ? gepek.data : d.machines,
    burnRate: nemNegativ(o.burnRate, d.burnRate),
    sprueRate: nemNegativ(o.sprueRate, d.sprueRate),
    workHoursPerDay: pozitiv(o.workHoursPerDay, d.workHoursPerDay),
    workdaysPerMonth: pozitiv(o.workdaysPerMonth, d.workdaysPerMonth),
    defaultMpbEurPerKg: nemNegativ(o.defaultMpbEurPerKg, d.defaultMpbEurPerKg),
    mpbEurPerKg: pozitiv(o.mpbEurPerKg, d.defaultMpbEurPerKg),
  }
}
