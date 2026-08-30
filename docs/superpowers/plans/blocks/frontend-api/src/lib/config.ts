/// <reference types="vite/client" />
/**
 * A kliens EGYETLEN pontja, ahol build-időben beégetett `VITE_*` értéket
 * olvasunk. A `process.env` a `vite.config.ts`-é és az
 * `apps/api/src/config.ts`-é; a böngészőben csak ez a fájl nyúl az
 * `import.meta.env`-hez (kivétel: a `version.ts`, ami a saját, validált
 * verzió-olvasását már az 1. feladatban megkapta).
 *
 * A v3.5.1-ben a `VITE_API_BASE_URL` NYOLC copy-paste helyen volt beolvasva,
 * mindegyik saját alapértékkel — ezért a „miért nem megy át a süti" kérdésre
 * nyolc helyen kellett válaszolni. Itt egy helyen van, és a hibás beállítás
 * hangosan szól.
 *
 * SZABÁLY: az API-t MINDIG az `apiUrl()` állítja elő. Kézzel összefűzött
 * `'/api/v1/' + valami` sztring nincs — különben a bázis-URL megint elveszik.
 */

/** Igaz a Vite dev-szerverén (nem a `dist` kiszolgálásakor). */
export const IS_DEV: boolean = import.meta.env.DEV === true

/**
 * Az API abszolút bázisa. ÜRES = azonos origin: dev-ben a Vite-proxy, élesben
 * ugyanaz a Node-folyamat szolgálja ki a felületet és az API-t. A záró perjel
 * levágva, hogy a `//api/v1` alak ne fordulhasson elő.
 */
export const API_BASE_URL: string = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')

/** A frontend-oldali auth-megkerülés (fejlesztéshez). Élesben tiltott. */
export const DEV_AUTH_BYPASS: boolean = import.meta.env.VITE_DEV_AUTH_BYPASS === 'true'

/** Minden REST-végpont közös előtagja. */
export const API_PREFIX = '/api/v1'

/**
 * Teljes URL egy API-útból.
 *
 * @param path a prefix NÉLKÜLI út, perjellel kezdve — pl. `/auth/login`.
 */
export function apiUrl(path: string): string {
  const p = path.startsWith('/') ? path : `/${path}`
  return `${API_BASE_URL}${API_PREFIX}${p}`
}

/**
 * Dev-ben a nem üres bázis-URL megkerüli a proxyt, így a `pp_session` süti nem
 * megy át, és a belépés némán „nem működik". Ez a legdrágább fajta hiba: a
 * tünet (mindig visszadob a belépőre) nagyon messze van az októl, ezért itt
 * konzol-ERROR-t adunk, nem figyelmeztetést.
 */
if (IS_DEV && API_BASE_URL !== '') {
  console.error(
    'VITE_API_BASE_URL be van állítva — a cookie-alapú belépés dev-ben így nem működik, hagyd üresen',
    { VITE_API_BASE_URL: API_BASE_URL },
  )
}
