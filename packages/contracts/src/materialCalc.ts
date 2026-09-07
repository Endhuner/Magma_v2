/**
 * Anyagfogyás-számítás — a kliens (élő becslés) és a szerver KÖZÖS logikája
 * (10. terv 2. feladat, 63. döntés; a `productionCalc.ts` precedense).
 *
 * Képlet: fogyás(kg) = lövésszám × (fészekszám × darabsúly[g] + beömlő[g]) / 1000
 *
 * A termék ↔ alapanyag párosítás név-alapú: a termék `material` mezője
 * (pl. „Z410") és az alapanyag készlet-tétel neve (pl. „Z410 tömb") közül az
 * egyik tartalmazza a másikat, ékezet- és kisbetű-érzéketlenül.
 *
 * A v3 `@produktivpro/shared/materialCalc` portja, EGYSZERŰSÍTVE a v4
 * alakjaira: a számok valódi számok (nincs magyar-vesszős string-parse), és a
 * műszak közvetlenül `productId`-t hordoz — a rendelés→termék párosítást a
 * hívó (a szerver SQL-joinja) végzi, ezért a v3 `findProductLike`
 * mező-egyezéses tartaléka nem jött át.
 */

/** Egy műszak fogyás-szempontból elég szelete. A `date` YYYY-MM-DD. */
export interface MaterialShiftLike {
  productId: string
  date: string
  shotsCount: number
  /**
   * A MŰSZAKRA BEFAGYASZTOTT fészekszám (0011). Ha van, EZ a tény — a termék
   * mai fészke csak a NULL-os (0011 előtti) sorok tartaléka.
   *
   * ILLESZTÉSI JAVÍTÁS (lánc-5): a Gyártás azért fagyasztja be, hogy „a
   * törzsadat átírása ne írja át a régi tényt", az Anyag viszont a termék MAI
   * fészkével szorzott — ugyanarról az 50 lövéses műszakról a két modul két
   * különböző fészekszámmal beszélt, és egy fészekszám-javítás VISSZAMENŐLEG
   * írta át a beolvasztott kilókat.
   */
  nestCount?: number | null
}

/** Egy termék anyag-szempontból elég szelete. A súlyok grammban. */
export interface MaterialProductLike {
  id: string
  material: string
  nestCount: number | null
  weightPerPieceG: number | null
  spruWeightG: number | null
}

/** Ékezet-eltávolító, kisbetűsítő normalizálás. */
function norm(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
}

/**
 * Igaz, ha az alapanyag-tétel neve és a termék anyag-mezője összetartozik.
 * Tartalmazás mindkét irányban („Z410" ↔ „Z410 tömb"); 2 karakternél rövidebb
 * érték sosem párosul (a „Z" ne találjon meg mindent).
 */
export function materialNameMatches(materialItemName: string, productMaterial: string): boolean {
  const a = norm(materialItemName)
  const b = norm(productMaterial)
  if (a.length < 2 || b.length < 2) return false
  return a.includes(b) || b.includes(a)
}

/**
 * Egy termék lövésenkénti anyagigénye kg-ban, `shots` lövésre.
 * Hiányzó vagy nem-pozitív fészekszám = 1 (a `producedFrom` szabálya).
 */
export function shotConsumptionKg(
  product: Pick<MaterialProductLike, 'nestCount' | 'weightPerPieceG' | 'spruWeightG'>,
  shots: number,
): number {
  if (!(shots > 0)) return 0
  const nest = typeof product.nestCount === 'number' && product.nestCount > 0 ? product.nestCount : 1
  const weightG = product.weightPerPieceG ?? 0
  const spruG = product.spruWeightG ?? 0
  return (shots * (nest * weightG + spruG)) / 1000
}

export interface ConsumptionOptions {
  /** Csak az ENNÉL KÉSŐBBI (>) dátumú műszakok számítanak (YYYY-MM-DD). */
  afterDate?: string
}

/**
 * Egy alapanyag összes fogyása kg-ban a megadott műszakokból; egy tizedesre
 * kerekítve. A nem párosítható (ismeretlen termékű vagy másik anyagú) műszak
 * egyszerűen kimarad.
 */
export function computeConsumptionKg(
  materialItemName: string,
  shifts: MaterialShiftLike[],
  products: MaterialProductLike[],
  opts: ConsumptionOptions = {},
): number {
  const productById = new Map(products.map((p) => [p.id, p]))
  let totalKg = 0
  for (const shift of shifts) {
    if (opts.afterDate !== undefined && !(shift.date > opts.afterDate)) continue
    const product = productById.get(shift.productId)
    if (!product) continue
    if (!materialNameMatches(materialItemName, product.material)) continue
    const feszek =
      typeof shift.nestCount === 'number' && shift.nestCount > 0 ? shift.nestCount : product.nestCount
    totalKg += shotConsumptionKg({ ...product, nestCount: feszek }, shift.shotsCount)
  }
  return Math.round(totalKg * 10) / 10
}
