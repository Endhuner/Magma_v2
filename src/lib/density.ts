import { useCallback, useState } from 'react'

/**
 * Sűrűség — Iroda (34 px sor) vagy Üzem (46 px sor).
 *
 * SZABÁLY (spec 6.2): a választás ESZKÖZÖNKÉNT él, nem felhasználónként.
 * Ezért localStorage, és nem a `users` tábla — az üzemi tablet akkor is Üzem
 * marad, ha admin lép be rajta.
 *
 * A tényleges méreteket a `src/styles/density.css` adja; ez a modul csak a
 * <html data-density="…"> attribútumot állítja. Amíg nincs attribútum, a
 * `@media (pointer: coarse)` dönt.
 */
export type Density = 'iroda' | 'uzem'

const STORAGE_KEY = 'pp-density'
const COARSE_QUERY = '(pointer: coarse)'

/** A mentett választás, vagy `null`, ha az eszközön nincs kézi felülbírálás. */
export function storedDensity(): Density | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw === 'iroda' || raw === 'uzem' ? raw : null
  } catch {
    // Privát mód vagy letiltott tárhely — ilyenkor csak a pointer dönt.
    return null
  }
}

/** Amit a hardver diktál: érintőképernyő → Üzem, egér → Iroda. */
export function autoDensity(): Density {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'iroda'
  return window.matchMedia(COARSE_QUERY).matches ? 'uzem' : 'iroda'
}

/** A ténylegesen érvényes sűrűség (kézi választás > pointer). */
export function currentDensity(): Density {
  return storedDensity() ?? autoDensity()
}

/**
 * A mentett választást felteszi a <html>-re. A `main.tsx` még az első render
 * ELŐTT meghívja, hogy ne legyen méret-villanás.
 */
export function applyStoredDensity(): void {
  if (typeof document === 'undefined') return
  const saved = storedDensity()
  if (saved) document.documentElement.setAttribute('data-density', saved)
  else document.documentElement.removeAttribute('data-density')
}

/**
 * A fejléc sűrűség-kapcsolójának hookja.
 *
 * ponytail: nincs context és nincs feliratkozás — a kapcsoló egyetlen helyen
 * (TopBar) létezik, és a hatás CSS-változón megy, tehát az egész felület
 * azonnal követi. Ha egyszer több helyről is állítható lesz, akkor jöhet a
 * context vagy egy `storage` esemény-figyelő.
 */
export function useDensity(): { density: Density; setDensity: (next: Density) => void } {
  const [density, setLocal] = useState<Density>(currentDensity)

  const setDensity = useCallback((next: Density) => {
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Nem tudjuk elmenteni — a munkamenetre így is érvényes marad.
    }
    document.documentElement.setAttribute('data-density', next)
    setLocal(next)
  }, [])

  return { density, setDensity }
}
