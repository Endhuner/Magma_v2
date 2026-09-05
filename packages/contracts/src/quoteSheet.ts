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
 * ---------------------------------------------------------------------------
 * 10. KÖR — a tulajdonos három árazási opciója (2026-09-05, 74–76. döntés)
 *
 * Mindhárom ÚJ mező úgy van bekötve, hogy az **alapértéke a mai viselkedés**:
 * `marginRate = 0`, `toolInPiecePrice = false`, `setupFeeEur = 0`. Ez nem
 * kényelmi döntés, hanem a fagyasztás (70. döntés) következménye: egy MÁR
 * KIADOTT ajánlat `calc` blobjában és `items` sorain ezek a mezők nincsenek
 * ott, tehát a defaultjuk dönti el, változik-e a száma. Nem változik.
 *
 *  - **Haszonkulcs (74.)**: ajánlat-szintű, a TELJES önköltségre vetül — abba a
 *    beépített szerszám-hányad is beleértve. Egy darabár EGY kulccsal
 *    számolódik; két különböző haszonkulcs egy áron belül nem magyarázható el
 *    sem a vevőnek, sem annak, aki a lapot ellenőrzi. A KÜLÖN tételként
 *    maradó szerszámár viszont haszonkulcs NÉLKÜL megy: az a szerszámkészítő
 *    átmenő ára, amit a tulajdonos kézzel ír be — oda a haszon már bele van
 *    árazva, a rávetítés néma dupla terhelés lenne.
 *  - **Szerszám a darabárban (75.)**: SORONKÉNTI kapcsoló + saját elszámolási
 *    darabszám. A szerszám soronkénti tulajdonság (a két valós Excel-sor KÉT
 *    külön szerszám), ezért ajánlat-szintű alapérték-mező nem épül: az egy
 *    második igazság lenne egy két-soros lapon.
 *  - **Felrakási díj (76.)**: fej-szintű €/ALKALOM, a darabárba NEM vetül és az
 *    éves árbevételben SINCS benne. A tulajdonos „alkalom"-ról beszélt, a v3
 *    füzet is €/alkalom-ot ír, és darabra osztani csak egy alkalmankénti
 *    mennyiséggel lehetne, amit nem mérünk (ezt a 9. kör már elutasította).
 * ---------------------------------------------------------------------------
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

    /**
     * A szerszámár BELE-épül-e a darabárba (75. döntés, 2026-09-05).
     *
     * `.default(false)` — MENTETT sorokban nincs ilyen mező, és a mai
     * viselkedés (külön tétel) az alapértelmezés: egy kiadott ajánlat száma
     * nem változhat meg attól, hogy az opció megépült.
     */
    toolInPiecePrice: z.boolean().default(false),
    /**
     * Elszámolási darabszám a beépítéshez. **0 = a sor éves mennyisége.**
     * Külön mező, mert az amortizáció osztója a ténylegesen LEHÍVOTT
     * mennyiség, ami nem feltétlenül az éves prognózis.
     */
    toolAmortQty: z.number().nonnegative().default(0),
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

    /**
     * Haszonkulcs — AJÁNLAT-SZINTŰ, a tulajdonos szó szerinti kérése
     * („Igen, ajánlat-szinten", 2026-09-05, 74. döntés). Tizedes tört: 0,15 =
     * 15%. `.default(0)`, mert a MENTETT ajánlatok blobjában nincs — és 0-val
     * a számaik betűre ugyanazok maradnak.
     */
    marginRate: z.number().nonnegative().default(0),
    /**
     * Felrakási díj €/ALKALOM (76. döntés). A darabárba NEM vetül: nem tudjuk,
     * hány alkalom lesz. 0 = nincs az ajánlatban.
     */
    setupFeeEur: z.number().nonnegative().default(0),
  })
  .strict()

export type QuoteSheetHead = QuoteCalcSettings & {
  mpbEurPerKg: number
  /** Haszonkulcs tizedes törtként (0,15 = 15%). */
  marginRate: number
  /** Felrakási díj €/alkalom — a darabáron KÍVÜL. */
  setupFeeEur: number
}

/** Egy kiszámolt tételsor. A számolt oszlopok NEM tárolódnak (70. döntés). */
export interface QuoteRowResult {
  id: string
  /** Excel `S`: anyagár/db (€), leégéssel. */
  materialPerPieceEur: number
  /** Excel `T`: öntési munkadíj/db (€) — a ciklusidőt SZÁNDÉKOSAN nem használja. */
  laborPerPieceEur: number
  /**
   * ÖNKÖLTSÉG/db (€) = Excel `W` (anyagár + munkadíj + utómunka + bevonat),
   * PLUSZ a beépített szerszám-hányad, ha a sor úgy van kapcsolva.
   */
  costPerPieceEur: number
  /** Haszon/db (€) = önköltség × haszonkulcs. 0%-nál 0. */
  marginPerPieceEur: number
  /** ELADÁSI ár/db (€) = önköltség + haszon. 0% haszonkulcsnál = az Excel `W`. */
  piecePriceEur: number
  /** A szerszám-bontás TELJES összege (€) — a módtól függetlenül. */
  toolPriceEur: number
  /** A KÜLÖN tételként maradó szerszámár (€) — beépített módban 0. */
  toolSeparateEur: number
  /** A darabárba épített szerszám-hányad (€/db) — kikapcsolva 0. */
  toolPerPieceEur: number
  /** Az elszámolási darabszám, amivel ténylegesen osztottunk (kikapcsolva 0). */
  toolAmortQty: number
  /**
   * A TÉNYLEGESEN érvényesült mód, kiírásra: a nyomtatott ajánlaton ez nem
   * lehet kétséges. Elszámolási darabszám nélkül `false`, akkor is, ha a sor
   * kapcsolója be van kapcsolva.
   */
  toolInPiecePrice: boolean
  /** Excel `X`: éves öntési munkadíj (€). */
  yearlyLaborEur: number
  /** Éves önköltség (€) = önköltség/db × éves mennyiség. */
  yearlyCostEur: number
  /** Éves árbevétel (€) = ELADÁSI darabár × éves mennyiség. */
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
  /** A KÜLÖN tételként kiszámlázott szerszámár — a beépített sorok nincsenek benne. */
  toolPriceEur: number
  /** A DARABÁRBA épített sorok szerszámára — hogy a kettő össze legyen mérhető. */
  toolInPriceEur: number
  /**
   * A TELJES szerszámköltség — `toolPriceEur + toolInPriceEur`, a módtól
   * függetlenül ugyanaz a szám.
   *
   * Ez kell mindenhova, ahol „szerszámár össz" a kérdés. A `toolPriceEur`
   * neve ezt ígéri, de a 10. kör óta CSAK a külön tételes sorokat összegzi —
   * az ajánlat-lista emiatt írt ki 17 000 € helyett 8500 €-t egy beépítéses
   * ajánlatnál. Aki összeget akar, ezt olvassa.
   */
  toolTotalEur: number
  /** Éves önköltség (€) — a fedezet másik fele. */
  yearlyCostEur: number
  /** Éves haszon (€) = árbevétel − önköltség. */
  yearlyMarginEur: number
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

  // A TELJES bontás — az Excel `G2 = J2 + L2` a csúszkát és a melegcsatornát
  // kihagyja; üres M és N mellett az eredmény azonos (8500 €).
  const toolPriceEur =
    row.toolBlockEur +
    row.toolMachiningEur +
    row.toolSlideEur +
    row.toolHotRunnerEur +
    row.toolTrialEur

  // 75. döntés: a szerszám a darabárba építhető, SORONKÉNT. Az osztó a saját
  // elszámolási darabszám, alapból a sor éves mennyisége; ha egyik sincs, a
  // hányad 0 — nullával nem osztunk, és nem adunk `Infinity` darabárat.
  const toolAmortQty = row.toolInPiecePrice ? row.toolAmortQty || row.yearlyQty : 0
  const toolPerPieceEur = toolAmortQty > 0 ? toolPriceEur / toolAmortQty : 0
  /**
   * A TÉNYLEGES mód. A kapcsoló önmagában nem elég: darabszám nélkül nincs mire
   * elosztani, és ha ilyenkor a szerszámat a külön tételből is kivennénk, a
   * teljes szerszámár NÉMÁN eltűnne az ajánlatból. Darabszám nélkül tehát marad
   * külön tétel — a lap pedig kiírja, hogy a kapcsoló nem érvényesült.
   */
  const beepitve = toolPerPieceEur > 0

  // Excel W = S + T + V + U — plusz a beépített szerszám-hányad. Ez az
  // ÖNKÖLTSÉG; az eladási ár ebből a haszonkulccsal jön (74. döntés).
  const costPerPieceEur =
    alap.materialPerPieceEur +
    alap.laborPerPieceEur +
    row.postProcessEur +
    row.coatingEur +
    toolPerPieceEur
  const marginPerPieceEur = costPerPieceEur * head.marginRate
  const piecePriceEur = costPerPieceEur + marginPerPieceEur

  return {
    id: row.id,
    materialPerPieceEur: alap.materialPerPieceEur,
    laborPerPieceEur: alap.laborPerPieceEur,
    costPerPieceEur,
    marginPerPieceEur,
    piecePriceEur,
    toolPriceEur,
    // Beépített módban a szerszám NEM megy külön tételként is: kétszer kérnénk el.
    toolSeparateEur: beepitve ? 0 : toolPriceEur,
    toolPerPieceEur,
    toolAmortQty,
    toolInPiecePrice: beepitve,
    yearlyLaborEur: alap.laborPerPieceEur * row.yearlyQty,
    yearlyCostEur: costPerPieceEur * row.yearlyQty,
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
    toolInPriceEur: 0,
    toolTotalEur: 0,
    yearlyCostEur: 0,
    yearlyMarginEur: 0,
    yearlyRevenueEur: 0,
    yearlyLaborEur: 0,
    yearlyMaterialKg: 0,
    hoursForYearlyQty: 0,
  }
  for (const r of kiszamolt) {
    totals.toolPriceEur += r.toolSeparateEur
    totals.toolInPriceEur += r.toolInPiecePrice ? r.toolPriceEur : 0
    totals.toolTotalEur += r.toolPriceEur

    totals.yearlyCostEur += r.yearlyCostEur
    totals.yearlyMarginEur += r.yearlyRevenueEur - r.yearlyCostEur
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
    // A 10. kör két új fej-mezője. A tartalék 0 — a MÁR MENTETT ajánlatok
    // blobjában nincsenek benne, és 0-val a számaik betűre változatlanok.
    marginRate: nemNegativ(o.marginRate, 0),
    setupFeeEur: nemNegativ(o.setupFeeEur, 0),
  }
}
