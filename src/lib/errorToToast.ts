/**
 * Hibaboríték → látható visszajelzés.
 *
 * Ez a fájl zárja be a v3.5.1 legsúlyosabb körét: ott 298 `toast.*` hívás volt,
 * de a `<Toaster />` sehol nem volt kirenderelve, és a hívások fele a
 * `body.error` OBJEKTUMOT adta üzenetnek. A v4-ben egy leképezés van:
 *
 *   `message`   → a toast szövege
 *   `requestId` → „hivatkozás: 3f9a1c02" a toast leírásában
 *   `fields`    → űrlapmező-hibák (react-hook-form `setError`)
 *
 * SZABÁLY: hibaágban NINCS néma `catch`. Vagy ez a függvény fut le, vagy a
 * hívó tudatosan mást mutat (pl. beépített hibasáv) — de valami MINDIG látszik.
 */
import { toast } from 'sonner'
import { isApiError } from '@/lib/apiFetch'

/**
 * A react-hook-form `setError`-jének minimális alakja. Szándékosan nem
 * importáljuk a könyvtár típusát: így a leképezés akkor is használható, ha egy
 * űrlap nem react-hook-formot használ, és a modulnak nincs függősége.
 */
export type MezoHibaBeallito = (mezo: string, hiba: { type: string; message: string }) => void

/** „hivatkozás: 3f9a1c02" — a szerver-napló requestId-jének utolsó 8 karaktere. */
export function hivatkozas(requestId: string | undefined): string | undefined {
  if (!requestId) return undefined
  return `hivatkozás: ${requestId.slice(-8)}`
}

export interface ErrorToToastOptions {
  /** Ha megadod, a `fields` térkép ide kerül ki űrlapmező-hibaként. */
  setError?: MezoHibaBeallito
  /** Nem `ApiError` esetén ez a szöveg megy ki. */
  fallback?: string
}

/**
 * Egy elkapott hiba megjelenítése.
 *
 * @returns a hivatkozási azonosító, ha volt — így a hívó a saját felületére
 *          (pl. beágyazott hibasáv) is ki tudja írni.
 */
export function errorToToast(err: unknown, opts: ErrorToToastOptions = {}): string {
  const { setError, fallback = 'Váratlan hiba történt.' } = opts
  const api = isApiError(err) ? err : null

  // 1. Mezőhibák: az űrlap ettől lesz piros a megfelelő helyen.
  if (api?.fields && setError) {
    for (const [mezo, szoveg] of Object.entries(api.fields)) {
      setError(mezo, { type: 'server', message: szoveg })
    }
  }

  // 2. Toast. Nyers technikai szöveg soha nem kerül ki: vagy a szerver magyar
  //    üzenete megy, vagy a hívó tartalék-szövege.
  const uzenet = api ? api.message : err instanceof Error && err.message ? err.message : fallback
  toast.error(uzenet, {
    description: hivatkozas(api?.requestId),
    // A hálózati hiba hosszabban látszik: ilyenkor a felhasználó általában épp
    // máshova néz (a wifi esett ki), és később keresi az okot.
    duration: api?.code === 'NETWORK' ? 8000 : 6000,
  })

  return api?.requestId ?? ''
}
