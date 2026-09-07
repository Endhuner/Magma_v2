/**
 * Hátralék-mag (10. terv 3. feladat, 59. döntés) — a v3 `partialShipment.ts`
 * 12–32. sorának hű portja, tiszta függvényként: a szerver (kiállítás,
 * shipped-summary) és a kliens (Rendelések hátralék-oszlopa) UGYANEZT a
 * képletet futtatja.
 *
 * Szabályok:
 *  - csak a `type === 'delivery'` jegy számít — a CMR KIMARAD, mert minden
 *    CMR-hez kísérő szállítólevél születik, és az viszi a mennyiséget
 *    (különben duplázna);
 *  - örökölt jegy (`shippedQuantities` nélkül) = TELJES szállítás — a 30
 *    migrált jegy mind ilyen (v3-kompatibilitás) —, de rendelésenként CSAK
 *    EGYSZER (ld. lent);
 *  - a MENNYISÉGGEL kiállított jegyek összege NEM plafonozódik: a valós
 *    túlszállítás látható marad, a hátralékot a `max(0, …)` védi.
 *
 * ILLESZTÉSI JAVÍTÁS (lánc-1). Az „örökölt jegy = teljes szállítás" szabály
 * önmagában helyes volt, de EGY rendelés TÖBB örökölt jegyen is rajta lehet —
 * és az összeg ilyenkor MEGSZOROZTA a rendelt mennyiséget. Az éles adat 18
 * párosított rendeléséből 11-en látszott így kitalált túlszállítás (pl.
 * 250 000 db rendelt → 750 000 db „szállított" három mennyiség nélküli
 * jegyről), a hátralék pedig 0-ra esett: a Kezdőlap „Figyelmet igényel"
 * kártyája nem mutatta őket, az új jegy előtöltése 0 db-ot kínált. A
 * mennyiség nélküli jegy nem ADAT, hanem becslés — rendelésenként EGY számít
 * teljes szállításnak, a többi 0-nak.
 */

/** A számításhoz elég jegy-szelet (a teljes jegy-sor is jó). */
export interface ShipmentNoteLike {
  type: string
  orderIds: readonly string[]
  shippedQuantities: Record<string, { qtyPc?: number | null } | undefined> | null | undefined
}

/** A rendelésre EDDIG szállított darab a jegyekből, kumulatívan. */
export function shippedForOrder(
  notes: readonly ShipmentNoteLike[],
  orderId: string,
  amountPc: number,
): number {
  let osszeg = 0
  let voltOrokolt = false
  for (const note of notes) {
    if (note.type !== 'delivery' || !note.orderIds.includes(orderId)) continue
    const qty = note.shippedQuantities?.[orderId]?.qtyPc
    // Jegyenkénti érték: a tárolt qtyPc…
    if (typeof qty === 'number') {
      osszeg += qty
      continue
    }
    // …vagy — örökölt/hiányzó bejegyzésnél — a rendelés teljes mennyisége
    // (régi jegy = teljes szállítás), de rendelésenként EGYSZER: a becslés
    // nem szorozható a papírok számával.
    if (voltOrokolt) continue
    voltOrokolt = true
    osszeg += amountPc
  }
  return osszeg
}

/** Hátralék = rendelt − szállított, sosem negatív. */
export function backlogForOrder(
  notes: readonly ShipmentNoteLike[],
  orderId: string,
  amountPc: number,
): number {
  return Math.max(0, amountPc - shippedForOrder(notes, orderId, amountPc))
}

/* ------------------------------------------------------------------ *
 * Részszállítás csomagolása (illesztési javítás — lánc-2 / FGY-01)
 * ------------------------------------------------------------------ */

/** A rendelés csomagolás-oszlopai — a TELJES rendelésre szólnak. */
export interface PackagingSource {
  amountPc: number
  boxesCount: number | null | undefined
  palletsCount: number | null | undefined
  grossWeightKg: number | null | undefined
  /** A rendelésre BEFAGYASZTOTT db/doboz (0005). 0/null = ismeretlen. */
  piecesPerBox: number | null | undefined
}

export interface PackagingResult {
  boxes: number
  pallets: number
  grossWeightKg: number
}

/**
 * A MOST szállított darabszámhoz tartozó doboz-, raklap- és bruttósúly-érték.
 *
 * A rendelés doboz/raklap/súly oszlopai a TELJES rendelésre vannak
 * befagyasztva, a szállítás viszont részmennyiséget enged — a papíron a kettő
 * találkozott, és a szállítólevél 200 db-ot küldött ki „10 dobozban, 2
 * raklapon, 230 kg-mal" (a teljes 1000 db-os rendelés csomagolásával),
 * FIGYELMEZTETÉS NÉLKÜL. A dobozszám a befagyasztott db/dobozból jön, ha
 * ismert (ez a pontos szám), különben — és a raklapnál/súlynál mindig —
 * arányosítunk.
 *
 * Teljes (vagy annál nagyobb) szállításnál az eredmény BÁJTRA a rendelés
 * értéke: a régi jegyek és a teljes kiszállítások viselkedése változatlan.
 */
export function packagingForShipment(src: PackagingSource, qtyPc: number): PackagingResult {
  const amount = Number(src.amountPc) || 0
  const boxesCount = Number(src.boxesCount) || 0
  const palletsCount = Number(src.palletsCount) || 0
  const gross = Number(src.grossWeightKg) || 0
  const dbDoboz = Number(src.piecesPerBox) || 0
  const resz = amount > 0 && qtyPc > 0 && qtyPc < amount
  if (!resz) return { boxes: boxesCount, pallets: palletsCount, grossWeightKg: gross }
  const arany = qtyPc / amount
  return {
    boxes: dbDoboz > 0 ? Math.ceil(qtyPc / dbDoboz) : Math.ceil(boxesCount * arany),
    pallets: Math.ceil(palletsCount * arany),
    grossWeightKg: Math.round(gross * arany * 100) / 100,
  }
}
