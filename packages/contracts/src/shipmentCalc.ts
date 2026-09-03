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
 *    migrált jegy mind ilyen (v3-kompatibilitás);
 *  - az összeg NEM plafonozódik: a túlszállítás látható marad, a hátralékot
 *    a `max(0, …)` védi.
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
  for (const note of notes) {
    if (note.type !== 'delivery' || !note.orderIds.includes(orderId)) continue
    // Jegyenkénti érték: a tárolt qtyPc, vagy — örökölt/hiányzó bejegyzésnél —
    // a rendelés teljes mennyisége (régi jegy = teljes szállítás).
    osszeg += note.shippedQuantities?.[orderId]?.qtyPc ?? amountPc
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
