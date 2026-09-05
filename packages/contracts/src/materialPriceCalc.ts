/**
 * Mozgó anyagáras árlista-mag (11. terv 1. feladat, 68. döntés) — a v3
 * `src/lib/materialPriceCalc.ts` hű portja, a `shipmentCalc.ts` /
 * `productionCalc.ts` idiómájában: tiszta függvények, se DB, se hálózat. A
 * szerver (`/price-lists/rows`, `/price-lists/order-prices`, ETL) és a kliens
 * (Árak képernyő élő újraszámolása) UGYANEZT a képletet futtatja.
 *
 * A képletek a vevős Excelekből származnak (Ela/Seidel/Systec „aktuális
 * árak"): a szerződéses anyagár-bázistól (MPB) való eltérés — leégéssel
 * növelve — súlyarányosan korrigálja a 100 db-os alapárat. A teszt az
 * Ela-Excel tényleges értékeire és a spec 10.7 munkadíj-invariánsára mér.
 *
 * HÁROM KIMONDOTT ELTÉRÉS a v3-tól:
 *  1. a `periodAverages` NEM jött át (67. döntés — nulla hívója lenne);
 *  2. mezőnevek a v4 sémájára (`customerNameSnapshot`, `weightPerPiece:
 *     number | null`) — a v3 magyar-vesszős string-parse-a elhagyva, a v4-ben
 *     a szám már szám, az értelmezhetetlen eredeti a `*_raw` oszlopban él
 *     (ugyanaz a port-egyszerűsítés, mint a `materialCalc.ts`-nél);
 *  3. új export: `dedupePriceListItems` — a 68. döntés tisztítási szabályának
 *     EGYETLEN TS-implementációja (a `0010` migráció SQL-párját egy teszt köti
 *     hozzá).
 */
import { z } from 'zod'

/** Egy árlista ár-paraméterei. A mezőnevek SZÁNDÉKOSAN a `price_lists` soréi. */
export interface PriceListParams {
  /** Leégés (Abbrand) — vevőnként eltér (Ela/Seidel 6%, Systec 5%). */
  burnRate: number
  /** Szerződéses anyagár-bázis €/kg. */
  mpbEurPerKg: number
  /** Aktuális anyagár €/kg (kézzel átírva, ld. 67. döntés). */
  currentMpEurPerKg: number
}

/** Egy tétel a számításhoz elég szelete. */
export interface PriceListItemInput {
  weightG: number
  basePricePer100Eur: number
}

export interface PriceListItemResult {
  /** Diff. durch MP per kg. */
  diffPerKg: number
  /** Diff + Abbrand per kg. */
  diffWithBurnPerKg: number
  /** Preis-Diff. / 100 St. */
  correctionPer100Eur: number
  /** Aktueller Preis / 100 St. */
  currentPricePer100Eur: number
  currentPricePerPieceEur: number
}

export function calcPriceListItem(
  item: PriceListItemInput,
  params: PriceListParams,
): PriceListItemResult {
  const diffPerKg = params.currentMpEurPerKg - params.mpbEurPerKg
  const diffWithBurnPerKg = diffPerKg * (1 + params.burnRate)
  // g → kg/100 db: ×100/1000 = /10
  const correctionPer100Eur = (item.weightG * diffWithBurnPerKg) / 10
  const currentPricePer100Eur = item.basePricePer100Eur + correctionPer100Eur
  return {
    diffPerKg,
    diffWithBurnPerKg,
    correctionPer100Eur,
    currentPricePer100Eur,
    currentPricePerPieceEur: currentPricePer100Eur / 100,
  }
}

/** Párosítási kulcs: nagybetűs, whitespace-mentes. Üres = SOHA nem találat. */
export function normKey(v: string | null | undefined): string {
  return (v ?? '').toUpperCase().replace(/\s+/g, '')
}

/** Név → nagybetűs szavak, a záró írásjelek nélkül („Kft." → „KFT"). */
function szavak(v: string | null | undefined): string[] {
  return (v ?? '')
    .toUpperCase()
    .split(/\s+/)
    .filter((sz) => sz !== '')
    .map((sz) => sz.replace(/[.,;:]+$/, ''))
}

/**
 * Vevőnév-illeszkedés az árlistához, SZÓHATÁRON (biztonsági felmérés, F4).
 *
 * A 68. döntés részhalmaz-SZABÁLYA marad: az árlisták rövid néven élnek
 * („Ela", „Seidel", „Systec"), a vevők teljes néven („Ela Solutions Kft."),
 * ezért a lista neve továbbra is a vevőnév EGY RÉSZE lehet. A hiba a
 * részhalmaz DURVASÁGA volt: a `normKey` a szóközöket is kidobta, így a
 * puszta `includes` szó KÖZEPÉN is illeszkedett — egy „Elastic Metal Kft."
 * nevű vevő megkapta az „Ela" lista SZERZŐDÉSES árait, holott semmi köze
 * hozzá. Mérve az éles adaton: a régi szabállyal igen, az újjal nem.
 *
 * Az illeszkedés mostantól összefüggő SZÓ-sorozatra megy. A hatás mérve a
 * valós adaton: 21 rendelés párosult előtte, 21 utána, NULLA eltéréssel —
 * az üzleti viselkedés változatlan, csak a rés zárult be.
 */
export function customerMatchesList(
  customerName: string | null | undefined,
  listCustomerName: string | null | undefined,
): boolean {
  const vevo = szavak(customerName)
  const lista = szavak(listCustomerName)
  if (lista.length === 0 || vevo.length === 0) return false
  for (let i = 0; i + lista.length <= vevo.length; i += 1) {
    if (lista.every((sz, j) => vevo[i + j] === sz)) return true
  }
  return false
}

/**
 * Terméktörzs-kapcsolat: a megnevezés és a súly ÉLŐBEN a termékből jön, ha a
 * cikkszám (rajzszám) egyezik — így a termék-módosítás azonnal átvezet az
 * árlistákra és az Árak képernyőre.
 */
export interface ResolvedItemSource {
  name: string
  weightG: number | null
  /** true, ha a terméktörzsből jön (van egyező rajzszámú termék). */
  linked: boolean
  productId?: string
}

/** A termék árlista-szempontból elég szelete (a v4 mezőneveivel). */
export interface PriceProductLike {
  id: string
  customerNameSnapshot?: string | null
  drawingNumber?: string | null
  productName?: string | null
  weightPerPiece?: number | null
}

/** Rajzszám szerinti kereső-index a termékekhez (hívásonként egyszer építsd). */
export function buildProductIndex(
  products: readonly PriceProductLike[],
): Map<string, PriceProductLike[]> {
  const map = new Map<string, PriceProductLike[]>()
  for (const pr of products) {
    const key = normKey(pr.drawingNumber)
    if (!key) continue
    const list = map.get(key)
    if (list) list.push(pr)
    else map.set(key, [pr])
  }
  return map
}

/** Egy árlista-tétel a párosításhoz elég szelete. */
export interface PriceListItemLike {
  partNumber: string
  name?: string | null
  weightG?: number | null
  basePricePer100Eur?: number | null
}

export function resolveItemSource(
  item: PriceListItemLike,
  customerName: string,
  productIndex: Map<string, PriceProductLike[]>,
): ResolvedItemSource {
  const fallback: ResolvedItemSource = {
    name: item.name ?? '',
    weightG: item.weightG ?? null,
    linked: false,
  }
  const candidates = productIndex.get(normKey(item.partNumber))
  if (candidates === undefined || candidates.length === 0) return fallback
  // Több jelöltnél a vevő-név egyezés dönt (a törzsben hosszabb a név,
  // pl. „Ela Solutions Kft." ↔ árlista: „Ela").
  const cust = normKey(customerName)
  const product =
    candidates.length === 1
      ? candidates[0]
      : (candidates.find((c) => normKey(c.customerNameSnapshot).includes(cust)) ?? candidates[0])
  const w = product.weightPerPiece
  return {
    name: product.productName !== null && product.productName !== undefined && product.productName !== ''
      ? product.productName
      : fallback.name,
    // A törzs súlya csak akkor nyer, ha értelmes szám — a `weight_per_piece_raw`-os
    // (NULL súlyú) terméknél a TÁROLT árlista-súly marad, különben 0-s árat adnánk.
    weightG: typeof w === 'number' && Number.isFinite(w) && w > 0 ? w : fallback.weightG,
    linked: true,
    productId: product.id,
  }
}

/** Rendeléshez tartozó darabárak a vevői árlistákból. */
export interface OrderPiecePrices {
  /** Aktuális darabár €/db (élő anyagárral, MP). */
  currentPerPiece: number
  /** Munkadíj €/db (anyagár nélkül — a képlet MP = 0-val). */
  laborPerPiece: number
  /**
   * MELYIK árlistából jött (F4). A párosítás rövid listanévre megy, tehát az
   * iroda nem látta, honnan származik az ár — ha valaha idegen listáról jönne,
   * észrevétlen maradt volna. A felület ezt mutatja a cella tippjében.
   */
  sourceList: string
}

/** Egy árlista a párosításhoz elég szelete. */
export interface PriceListLike extends PriceListParams {
  customerName: string
  items: readonly PriceListItemLike[]
}

/** A rendelés a párosításhoz elég szelete (a v4 mezőneveivel). */
export interface PriceOrderLike {
  customerNameSnapshot?: string | null
  /** A v3 `productName`-je: a RAJZSZÁM, nem a megnevezés. */
  productName?: string | null
}

/**
 * Rendelés darabárai a vevői árlistákból:
 *  - árlista: a rendelés vevő-neve TARTALMAZZA az árlista rövid nevét
 *    (pl. „Ela Solutions Kft." ↔ „Ela");
 *  - tétel: a rendelés termékneve (rajzszám) egyezik a tétel cikkszámával;
 *  - súly élőben a terméktörzsből (`resolveItemSource`).
 *
 * `null`, ha nincs egyezés — a hívó ebből ír kötőjelet. Nulla súlynál és
 * hiányzó alapárnál is `null`: a 0 €-s ár rosszabb, mint a kötőjel.
 */
export function pricesForOrder(
  order: PriceOrderLike,
  priceLists: readonly PriceListLike[],
  productIndex: Map<string, PriceProductLike[]>,
): OrderPiecePrices | null {
  const orderCust = normKey(order.customerNameSnapshot)
  const drawing = normKey(order.productName)
  if (!drawing) return null

  // A JELÖLTEK FAJSÚLY SZERINT (biztonsági felmérés, keszlet-pénz F4). A
  // részhalmaz-szabály a 68. döntésé és MARAD — a hiány a sorrend volt: több
  // egyező listánál az első nyert (tömb-sorrend), tehát az „Elastic Metal Kft."
  // rendelése megkaphatta az „Ela" nevű lista szerződéses árát, akár a saját,
  // pontosan a nevére szóló listája mellett. A rendezés PONTOS egyezést előre,
  // utána a HOSSZABB (fajsúlyosabb) rövid nevet. A találat-HALMAZ nem szűkül:
  // a ciklus változatlanul továbblép, ha a fajsúlyosabb listában nincs meg a
  // rajzszám — csak az dől el determinisztikusan, melyik nyer, ha több is illik.
  const jeloltek = priceLists
    .map((pl) => ({ pl, listCust: normKey(pl.customerName) }))
    // SZÓHATÁRON illeszkedik (F4) — ld. a `customerMatchesList` indoklását.
    .filter((c) => c.listCust !== '' && customerMatchesList(order.customerNameSnapshot, c.pl.customerName))
    .sort((a, b) => {
      const pontosA = a.listCust === orderCust ? 0 : 1
      const pontosB = b.listCust === orderCust ? 0 : 1
      return pontosA - pontosB || b.listCust.length - a.listCust.length
    })

  for (const { pl } of jeloltek) {
    const item = pl.items.find((i) => normKey(i.partNumber) === drawing)
    if (item === undefined || item.basePricePer100Eur === null || item.basePricePer100Eur === undefined)
      continue
    const src = resolveItemSource(item, pl.customerName, productIndex)
    const weightG = src.weightG ?? 0
    if (!weightG) continue
    const input = { weightG, basePricePer100Eur: item.basePricePer100Eur }
    return {
      currentPerPiece: calcPriceListItem(input, pl).currentPricePerPieceEur,
      // Munkadíj = anyagár nélküli ár: ugyanez a képlet MP = 0-val.
      laborPerPiece: calcPriceListItem(input, { ...pl, currentMpEurPerKg: 0 })
        .currentPricePerPieceEur,
      sourceList: pl.customerName,
    }
  }
  return null
}

/**
 * A 68. döntés tisztítási szabálya: CSAK a BÁJTRA azonos (kulcssorrend-
 * független) tételeket vonja össze, az ELSŐ előfordulás helyén, a sorrend
 * megtartásával.
 *
 * Amihez NEM nyúl: eltérő ár, eltérő NÉV, üres cikkszám. A Systec 5 jelöltje
 * (kód-utótagos megnevezés, illetve a `6.50.10.00.20-W1L+R` alatti KÉT valódi
 * termék) így megmarad — azt ember dönti el, nem gép.
 *
 * A kulcs a kulcsnév szerint RENDEZETT `JSON.stringify`. A `0010` migráció
 * SQL-párja (`GROUP BY json_each.value`) a tétel NYERS JSON-szövegére csoportosít,
 * ami kulcssorrend-FÜGGŐ — vagyis a két implementáció EGY pontban szándékosan
 * eltér: `{a,b}` és `{b,a}` a TS-nek azonos, az SQL-nek KÉT sor.
 *
 * Ez az eltérés IRÁNYA a helyes: a TS a megengedőbb (többet von össze), az SQL
 * az óvatosabb (kevesebbet töröl) — pénzügyi adatban a migráció ne törölhessen
 * olyat, amit egy szövegbeli eltérés miatt a szem se lát azonosnak. A VALÓS
 * adaton a kettő ugyanazt adja: mindkét író (a v3 Excel-import és az ETL)
 * ugyanabból az objektum-alakból szerializál, tehát a kulcssorrend fix.
 *
 * Mindkét állítást a `migrations.test.ts` „0010" blokkja méri: az egyezést a
 * három valós árlistán, az eltérést egy kulcssorrend-permutált tételpáron.
 */
export function dedupePriceListItems<T>(items: readonly T[]): { items: T[]; removed: number } {
  const latott = new Set<string>()
  const out: T[] = []
  for (const item of items) {
    const kulcs = stabilKulcs(item)
    if (latott.has(kulcs)) continue
    latott.add(kulcs)
    out.push(item)
  }
  return { items: out, removed: items.length - out.length }
}

/** Kulcssorrend-független JSON-alak — a `JSON.stringify` replacere rendez. */
function stabilKulcs(value: unknown): string {
  return JSON.stringify(value, (_kulcs, ertek: unknown) => {
    if (typeof ertek !== 'object' || ertek === null || Array.isArray(ertek)) return ertek
    const rekord = ertek as Record<string, unknown>
    return Object.fromEntries(Object.keys(rekord).sort().map((k) => [k, rekord[k]]))
  })
}

/* ------------------------------------------------------------------ *
 * A JSON-mezők validálása
 * ------------------------------------------------------------------ */

/**
 * A `price_lists.items` tétel-sémája. NEM elhagyható: a generált kontraktus az
 * `items`-t TEXT-nek látja (`z.string()`), a `crudFactory` `jsonFields`-e pedig
 * csak (de)szerializál — séma nélkül bármilyen szemét beírható lenne egy
 * PÉNZÜGYI mezőbe.
 *
 * A `lotSize` union SZÁNDÉKOS: az élő adatban a Systecnél `"10000"` string, az
 * Elánál és a Seidelnél üres string vagy szám — a v3 nem tipizálta. Nem
 * konvertálunk erővel; a mező semmilyen számításba nem megy bele.
 */
export const priceListItemSchema = z
  .object({
    partNumber: z.string().max(120),
    name: z.string().max(200).optional(),
    lotSize: z.union([z.string().max(40), z.number()]).nullable().optional(),
    weightG: z.number().nonnegative().nullable().optional(),
    // A NEGYEDIK árképző szám. A `burnRate` / `mpbEurPerKg` / `currentMpEurPerKg`
    // mellé ez is `nonnegative`: a `calcPriceListItem` EBBŐL képzi az aktuális
    // árat, tehát egy negatív alapár néma negatív darabárat szülne.
    basePricePer100Eur: z.number().nonnegative().nullable().optional(),
  })
  .strict()

/**
 * ELEM-SZÁM PLAFON a két JSON-tömbön (biztonsági felmérés, bemenet F2). A
 * bizalmi határon eddig SEMMI nem korlátozta a tétel-számot: a 5 MB-os
 * törzs-limit alatt elfért 90 000 tétel, amiből a `/price-lists/rows` ~18
 * mezős sorokat épít — mérve 28 MB-os válasz egy listából, 84 MB háromból,
 * mindet memóriában. A plafon a VALÓS adathoz mérve bőkezű (a legnagyobb élő
 * lista 44 tétel), de véges.
 */
export const PRICE_LIST_MAX_ITEMS = 5000
/** Ugyanez az anyagár-naplóra (egy váltás/hét mellett ~10 évnyi). */
export const PRICE_LIST_MAX_MP_HISTORY = 500

/** Az anyagár-váltások naplója (`price_lists.mp_history`). */
export const mpHistorySchema = z
  .object({
    label: z.string().max(120),
    mp: z.number(),
    setAt: z.string().max(40),
  })
  .strict()
