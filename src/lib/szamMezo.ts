/**
 * Nullázható szám-mezők ↔ űrlap-szöveg — üres ≠ nulla.
 *
 * A törzsadat-táblák (`products`, `orders`) nullázható szám-oszlopai a valós
 * adatban jórészt kitöltetlenek. A `||` itt hazudna: a valódi `0`-t üresként,
 * az üreset `0`-ként mutatná. A két függvény ezt a párost tartja együtt, hogy
 * a Termékek és a Rendelések képernyő ne csússzon el egymástól.
 *
 * A `formatDate.ts` precedense szerint az ilyen, több oldal által használt
 * megjelenítési segéd a `src/lib/`-be tartozik, nem az egyik hívó oldal
 * moduljába (onnan a másik lapnak a TELJES chunkját kellene importálnia).
 */

/** `null`/`undefined` → üres mező (NEM `'0'`). */
export function szamMezobe(ertek: number | null | undefined): string {
  return ertek === null || ertek === undefined ? '' : String(ertek)
}

/** Üres/csak-szóköz mező → `null` (NEM `0`). */
export function szamMezobol(szoveg: string): number | null {
  const trimmed = szoveg.trim()
  return trimmed === '' ? null : Number(trimmed)
}
