/**
 * Kliens-oldali hibajelentés.
 *
 * A `window.onerror` és az `unhandledrejection` a szerver naplójába kerül
 * (`POST /api/v1/client-error`), így egy műhelyi tableten történt hiba is
 * visszakereshető. Minden jelentés kap egy hivatkozási azonosítót, amit a
 * felhasználó a hibakártyáról fel tud olvasni.
 *
 * Szándékosan NYERS `fetch`-csel küld, nem `apiFetch`-csel: a jelentés
 * hibája nem dobhat újabb (jelentendő) hibát, és a `keepalive` miatt a
 * lap bezárása közben is elmegy.
 */
import { apiUrl } from '@/lib/config'
import { APP_VERSION } from '@/version'

/** Munkamenetenként ennyi jelentést küldünk — hurok esetén se árasszuk el. */
const MAX_REPORTS = 10

let sentCount = 0
let installed = false
const seen = new Set<string>()

/** Hivatkozási azonosító. A `crypto.randomUUID` régi böngészőkön hiányozhat. */
export function newRequestId(): string {
  const c = globalThis.crypto as Crypto | undefined
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `c-${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`
}

export interface ClientErrorInput {
  error: unknown
  source: 'window.onerror' | 'unhandledrejection' | 'react-error-boundary'
  /** Ha a hívó már generált azonosítót (pl. a hibakártya), azt használjuk. */
  requestId?: string
}

function describe(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message || error.name, stack: error.stack }
  }
  if (typeof error === 'string') return { message: error }
  try {
    return { message: JSON.stringify(error) }
  } catch {
    // ponytail: szándékos — a körkörös objektum leírása nem hibaok,
    // a jelentés fontosabb, mint a pontos szerializálás.
    return { message: String(error) }
  }
}

/**
 * Egy hiba elküldése a szervernek. A hivatkozási azonosítót adja vissza,
 * hogy a hívó (pl. a hibakártya) meg tudja jeleníteni.
 */
export function reportClientError(input: ClientErrorInput): string {
  const requestId = input.requestId ?? newRequestId()
  const { message, stack } = describe(input.error)

  // Ugyanaz a hiba egy munkamenetben egyszer megy el (a React StrictMode
  // kétszer rendereli a hibakártyát, a hurokba került hiba pedig százszor).
  const key = `${input.source}|${message}|${(stack ?? '').slice(0, 200)}`
  if (seen.has(key) || sentCount >= MAX_REPORTS) return requestId
  seen.add(key)
  sentCount += 1

  const payload = {
    message,
    stack,
    source: input.source,
    url: window.location.href,
    userAgent: navigator.userAgent,
    appVersion: APP_VERSION,
    requestId,
  }

  void fetch(apiUrl('/client-error'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {
    // ponytail: szándékos — ha a jelentés küldése is hibázik, nem jelentjük
    // újra (végtelen hurok lenne). A hiba a hibakártyán így is látszik.
  })

  return requestId
}

/**
 * A globális figyelők felszerelése. A `main.tsx`-ben, a React felcsatolása
 * ELŐTT kell meghívni, hogy a betöltés közbeni hibák is bekerüljenek.
 */
export function installErrorReporting(): void {
  if (installed) return
  installed = true

  window.addEventListener('error', (event: ErrorEvent) => {
    reportClientError({
      error: event.error ?? `${event.message} (${event.filename}:${event.lineno}:${event.colno})`,
      source: 'window.onerror',
    })
  })

  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    reportClientError({ error: event.reason, source: 'unhandledrejection' })
  })
}
