/**
 * MEGJELENÉS — v4 (alapértelmezett) vagy v3 (a v3.5.1 alap-témája). 0013.
 *
 * A tulajdonos kérése: „legyen az alap a v3-ból és a másik az alapértelmezett
 * ami a v4-ben van", felhasználónként, hogy mindenki azt használhassa, ami
 * jobban tetszik neki.
 *
 * MIBEN MÁS EZ A SŰRŰSÉGNÉL (`density.ts`) — a kettő szándékosan NEM egyforma:
 *
 *   - A SŰRŰSÉG igazsága a localStorage, ESZKÖZÖNKÉNT. Az üzemi tablet akkor is
 *     Üzem marad, ha admin lép be rajta.
 *   - A MEGJELENÉS igazsága a SZERVER (`users.appearance`), FELHASZNÁLÓNKÉNT.
 *     Aki a v3-at választotta, azt kapja bármelyik gépen bejelentkezve.
 *
 * Itt a localStorage CSAK GYORSÍTÓTÁR, nem igazság. Egyetlen dolgot szolgál: az
 * első render ELŐTT fel tudjuk tenni az attribútumot, hogy a v3-as kolléga ne
 * lássa fél másodpercig a v4 krém-terrakotta színeit, mielőtt átvált. Amint az
 * `/auth/me` megjött, a SZERVER értéke dönt, és felülírja a gyorsítótárat.
 *
 * A tényleges színeket a `src/styles/tokens.css` adja
 * (`:root[data-appearance='v3']` és `:root[data-appearance='v3'].dark`); ez a
 * modul csak az attribútumot állítja.
 *
 * MIÉRT NINCS KIÍRVA A 'v4': az a `:root` alapértelmezése, és nincs hozzá
 * CSS-blokk. Egy `data-appearance="v4"` attribútum semmit nem jelentene, csak
 * azt a látszatot adná, hogy valamit kapcsol.
 */

/**
 * A két érték. SZÁNDÉKOSAN itt is ki van írva, nem a séma-generátorból jön:
 * ezt a modult a `main.tsx` az első render előtt hívja, és nem akarunk a
 * betöltési útra egy egész szerződés-csomagot behúzni egy kétértékű listáért.
 * A típus-egyezést a `megjelenes.test.ts` MÉRI a generált séma ellen — ha a
 * `schema.ts`-ben egy harmadik érték születik, ott bukik.
 */
export const MEGJELENESEK = ['v4', 'v3'] as const
export type Megjelenes = (typeof MEGJELENESEK)[number]

/** Emberi feliratok — a beállító képernyő ebből épül. */
export const MEGJELENES_FELIRAT: Record<Megjelenes, string> = {
  v4: 'Mostani (v4)',
  v3: 'Régi (v3)',
}

const STORAGE_KEY = 'pp-megjelenes'
const ATTR = 'data-appearance'

function megjelenesE(ertek: unknown): ertek is Megjelenes {
  return ertek === 'v4' || ertek === 'v3'
}

/** A gyorsítótárazott érték, vagy `null` ha nincs / nem olvasható. */
export function cachedMegjelenes(): Megjelenes | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return megjelenesE(raw) ? raw : null
  } catch {
    // Privát mód vagy letiltott tárhely: ilyenkor egy villanás az ár, nem hiba.
    return null
  }
}

/** A szerverről jött értéket elteszi a KÖVETKEZŐ betöltés villanás-mentességéhez. */
export function cacheMegjelenes(megjelenes: Megjelenes): void {
  try {
    localStorage.setItem(STORAGE_KEY, megjelenes)
  } catch {
    // Nem tudjuk elmenteni — a munkamenetre így is érvényes marad.
  }
}

/** Kilépéskor: a következő belépő ne a távozó kolléga kinézetével kezdjen. */
export function clearCachedMegjelenes(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ld. fent
  }
}

/** Az attribútum felírása (vagy törlése 'v4'-nél). */
export function applyMegjelenes(megjelenes: Megjelenes | null): void {
  if (typeof document === 'undefined') return
  const gyoker = document.documentElement
  if (megjelenes === null || megjelenes === 'v4') gyoker.removeAttribute(ATTR)
  else gyoker.setAttribute(ATTR, megjelenes)
}

/**
 * A GYORSÍTÓTÁRAZOTT megjelenés felírása. A `main.tsx` még az első render ELŐTT
 * hívja — ugyanúgy, ahogy a sűrűséget (`applyStoredDensity`), és ugyanazért:
 * hogy ne legyen szín-villanás. A szerver értéke néhány száz ms-mal később
 * felülírja, ha mást mond.
 */
export function applyCachedMegjelenes(): void {
  applyMegjelenes(cachedMegjelenes())
}
