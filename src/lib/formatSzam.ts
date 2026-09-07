/**
 * Szám-formázás — közös segéd, ugyanazzal az indoklással, mint a `formatDate`:
 * az ilyen, több oldal által használt megjelenítési segéd a `src/lib`-be
 * tartozik, nem oldalanként másolva.
 *
 * ILLESZTÉSI VIZSGÁLAT (FEL-02). Fele az oldalaknak tagolt („30 000"), fele
 * nyers („30000") darabszámot írt UGYANARRA a rendelésre; ugyanaz a
 * statisztika-csempe az Előzményeken „830 167", a Kezdőlapon „10000" volt. Egy
 * hatjegyű darabszám ezresvágás nélkül a műhelyben félreolvasható.
 *
 * ponytail: nincs könyvtár — a `toLocaleString('hu-HU')` natívan tudja.
 */

/** Egész szám magyar tagolással (`101 250`). Érvénytelen bemenetre `—`. */
export function formatHuSzam(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  return n.toLocaleString('hu-HU')
}
