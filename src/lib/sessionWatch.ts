/**
 * Globális 401-figyelő.
 *
 * A `fetch`-et EGYSZER burkoljuk, és nem az `apiFetch`-be tesszük a logikát:
 * így a TanStack Query, a hibajelentő és minden későbbi közvetlen hívás is
 * bele van foglalva. Ez a v3.5.1 egyetlen ténylegesen működő hibaútja volt,
 * ezért megtartjuk — de fegyelmezetten, egy helyen.
 *
 * Feltételek (mind a három kell):
 *   1. az URL az `/api/v1/` alatt van (idegen originre nem szólunk bele),
 *   2. nem a KIVETT végpontok egyike,
 *   3. a válasz 401.
 *
 * Ekkor `auth:session-expired` esemény megy a `window`-ra; a válasz maga
 * VÁLTOZATLANUL megy tovább a hívónak, aki továbbra is a saját hibáját kapja.
 */
import { API_PREFIX } from '@/lib/config'

export const SESSION_EXPIRED_EVENT = 'auth:session-expired'

/**
 * Ezek a végpontok 401-et adnak NORMÁL működés közben is, ezért nem jelentenek
 * lejárt munkamenetet:
 *   - `/auth/login`: hibás PIN. Már a belépőképernyőn vagyunk.
 *   - `/auth/users-public`: hitelesítés nélkül hívható, de proxy-hiba esetén
 *     kaphat 401-et; ettől még nincs mit lejáratni.
 *   - `/attendance/punch`: a kioszk hibás PIN-je. A tablet NEM nyit munkamenetet,
 *     tehát itt kidobni valakit a belépőre értelmetlen — és pont a műszakkezdést
 *     akasztaná meg.
 */
const KIVETT_VEGPONTOK = ['/auth/login', '/auth/users-public', '/attendance/punch']

/** Két esemény között ennyi ms telik el legalább — párhuzamos 401-ek ne szórjanak. */
const ISMETLES_TILTAS_MS = 3000

let eredetiFetch: typeof fetch | null = null
let utolsoJelzes = 0

function apiUt(url: string): string | null {
  // Relatív és abszolút URL is jöhet; a bázist a jelenlegi origin adja.
  let path: string
  try {
    path = new URL(url, window.location.origin).pathname
  } catch {
    // ponytail: szándékos — értelmezhetetlen URL-re nem figyelünk, ez nem a mi
    // hívásunk. A hiba maga a hívónál úgyis megjelenik.
    return null
  }
  const i = path.indexOf(`${API_PREFIX}/`)
  return i === -1 ? null : path.slice(i + API_PREFIX.length)
}

function urlBol(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

/** A munkamenet-lejárat kihirdetése. Az `auth.tsx` és a UI erre iratkozik fel. */
export function jelezLejartMunkamenet(): void {
  const most = Date.now()
  if (most - utolsoJelzes < ISMETLES_TILTAS_MS) return
  utolsoJelzes = most
  window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT))
}

/**
 * A figyelő felszerelése. A `main.tsx`-ben, a React felcsatolása ELŐTT hívjuk.
 *
 * @returns leszerelő függvény (a tesztek és a hot-reload használja).
 */
export function installSessionWatch(): () => void {
  if (eredetiFetch) return leszerel
  eredetiFetch = window.fetch.bind(window)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const res = await (eredetiFetch as typeof fetch)(input, init)
    if (res.status === 401) {
      const ut = apiUt(urlBol(input))
      if (ut !== null && !KIVETT_VEGPONTOK.some((k) => ut === k || ut.startsWith(`${k}/`))) {
        jelezLejartMunkamenet()
      }
    }
    return res
  }

  return leszerel
}

function leszerel(): void {
  if (!eredetiFetch) return
  window.fetch = eredetiFetch
  eredetiFetch = null
  utolsoJelzes = 0
}

/** Feliratkozás a lejáratra. A visszatérési érték leiratkoztat. */
export function onSessionExpired(listener: () => void): () => void {
  window.addEventListener(SESSION_EXPIRED_EVENT, listener)
  return () => window.removeEventListener(SESSION_EXPIRED_EVENT, listener)
}
