/**
 * Az EGYETLEN HTTP-hívó a kliensen.
 *
 * Amit megold (mind a négy a v3.5.1 megerősített hibája volt):
 *   1. `credentials: 'include'` — enélkül a `pp_session` süti nem megy el,
 *      és minden hívás 401-et kap, ok nélkül.
 *   2. A `{ error: { code, message, fields?, requestId, retryAfterSec?, current? } }`
 *      boríték kicsomagolása. A v3 a `body.error`-t olvasta ÜZENETNEK, ami
 *      objektum volt → a képernyőn `[object Object]` vagy semmi látszott.
 *   3. Tipizált `ApiError`, amiből a toast és az űrlap egyaránt tud dolgozni.
 *   4. A hálózati hiba is `ApiError` — a hívónak nem kell kétféle hibát kezelnie.
 *
 * A `fetch`-et NEM burkolja 401-figyelővel: azt a `sessionWatch.ts` végzi
 * globálisan, hogy a nem ezen a kliensen átmenő hívások (SSE-fallback,
 * hibajelentés) se maradjanak ki.
 */
import { apiUrl } from '@/lib/config'

/**
 * A hibakód. Szándékosan `string` és nem szűk union: a kódkészlet EGYETLEN
 * forrása az `apps/api/src/lib/errors.ts`, és azt a frontend nem importálhatja
 * (backend→frontend importszivárgás). Egy ide másolt union azonnal második
 * igazságforrás lenne — pontosan az a hiba, amit a v4 mindenhol kerül.
 *
 * A hálózati hibára használt `'NETWORK'` az egyetlen kliens-oldali kód: a
 * szerver soha nem küldi, mert ilyenkor válasz sincs.
 */
export type ApiErrorCode = string

export class ApiError extends Error {
  /** A boríték `code` mezője, vagy `'NETWORK'`, ha el sem jutottunk a szerverig. */
  readonly code: ApiErrorCode
  /** A HTTP-státusz. Hálózati hibánál 0. */
  readonly status: number
  /** Mezőnév → magyar hibaszöveg. Az űrlap ebből festi pirosra a mezőket. */
  readonly fields?: Record<string, string>
  /** 429 / 503 esetén: hány másodperc múlva érdemes újrapróbálni. */
  readonly retryAfterSec?: number
  /**
   * 409-nél a szerveren MOST álló rekord (25. és 32. döntés) — az
   * ütközés-dialógus ebből mutatja meg a két verzió különbségét.
   */
  readonly current?: unknown
  /** A szerver-napló hivatkozási azonosítója. Üres, ha a szerver nem adott. */
  readonly requestId: string

  constructor(
    code: ApiErrorCode,
    message: string,
    init: {
      status: number
      requestId?: string
      fields?: Record<string, string>
      retryAfterSec?: number
      current?: unknown
      cause?: unknown
    },
  ) {
    super(message, init.cause !== undefined ? { cause: init.cause } : undefined)
    this.name = 'ApiError'
    this.code = code
    this.status = init.status
    this.requestId = init.requestId ?? ''
    if (init.fields && Object.keys(init.fields).length > 0) this.fields = init.fields
    if (typeof init.retryAfterSec === 'number') this.retryAfterSec = init.retryAfterSec
    if (init.current !== undefined) this.current = init.current
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError
}

export interface ApiFetchOptions extends Omit<RequestInit, 'body'> {
  /**
   * A kérés törzse. Sima objektum → JSON (a fejléc is automatikus).
   * `FormData` / `Blob` / string → változatlanul megy, fejléc nélkül.
   */
  body?: unknown
}

/** A boríték alakjának felismerése — duck-typing, séma-import nélkül. */
function boritekbolHiba(test: unknown, status: number, fallbackRequestId: string): ApiError | null {
  const e = (test as { error?: unknown } | null)?.error
  if (e === null || typeof e !== 'object') return null
  const { code, message, fields, requestId, retryAfterSec, current } = e as Record<string, unknown>
  if (typeof code !== 'string' || typeof message !== 'string') return null
  return new ApiError(code, message, {
    status,
    requestId: typeof requestId === 'string' ? requestId : fallbackRequestId,
    fields: fields && typeof fields === 'object' ? (fields as Record<string, string>) : undefined,
    retryAfterSec: typeof retryAfterSec === 'number' ? retryAfterSec : undefined,
    current,
  })
}

/** Emberi üzenet arra az esetre, ha a válasz NEM a mi borítékunk (proxy, nginx, HTML). */
function statuszUzenet(status: number): string {
  if (status === 401) return 'A munkamenet lejárt, jelentkezz be újra.'
  if (status === 403) return 'Ehhez nincs jogosultságod.'
  if (status === 404) return 'A keresett elem nem található.'
  if (status === 413) return 'A beküldött adat túl nagy.'
  if (status === 429) return 'Túl sok kérés — várj egy kicsit.'
  if (status >= 500) return 'A szerver hibát jelzett. Próbáld újra kicsit később.'
  return 'A kérés nem teljesíthető.'
}

async function testetOlvas(res: Response): Promise<unknown> {
  const text = await res.text()
  if (text === '') return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    // ponytail: szándékos — nem JSON (HTML hibalap, proxy-üzenet). A nyers
    // szöveget NEM adjuk a felhasználónak, csak jelezzük, hogy nem boríték.
    return { __nemJson: text.slice(0, 200) }
  }
}

/**
 * A kérés maga: süti, fejlécek, törzs-alak és a HIBA-szerződés egy helyen.
 * Csak a sikeres (2xx) `Response`-szal tér vissza — a törzset a hívó olvassa,
 * mert az lehet JSON (`apiFetch`) vagy bináris letöltés (`apiFetchBlob`).
 */
async function kerest(path: string, opts: ApiFetchOptions): Promise<Response> {
  const { body, headers, ...rest } = opts

  const fejlecek = new Headers(headers)
  let torzs: BodyInit | undefined

  if (body === undefined || body === null) {
    torzs = undefined
  } else if (
    typeof body === 'string' ||
    body instanceof FormData ||
    body instanceof Blob ||
    body instanceof URLSearchParams ||
    body instanceof ArrayBuffer
  ) {
    torzs = body as BodyInit
  } else {
    torzs = JSON.stringify(body)
    if (!fejlecek.has('content-type')) fejlecek.set('content-type', 'application/json')
  }

  let res: Response
  try {
    res = await fetch(apiUrl(path), {
      ...rest,
      // A süti-alapú munkamenet enélkül nem működik. Ez a sor a fájl létoka —
      // ezért a spread UTÁN áll: hívó nem írhatja felül.
      credentials: 'include',
      headers: fejlecek,
      body: torzs,
    })
  } catch (cause) {
    throw new ApiError('NETWORK', 'Nem érhető el a szerver — ellenőrizd a hálózati kapcsolatot.', {
      status: 0,
      cause,
    })
  }

  const requestId = res.headers.get('x-request-id') ?? ''

  if (!res.ok) {
    const test = await testetOlvas(res)
    const hiba = boritekbolHiba(test, res.status, requestId)
    if (hiba) throw hiba
    // Nem a mi borítékunk: a nyers tartalom SOHA nem megy a felhasználó elé.
    throw new ApiError('INTERNAL', statuszUzenet(res.status), { status: res.status, requestId })
  }
  return res
}

/**
 * Hívás az API-ra.
 *
 * @param path a `/api/v1` prefix NÉLKÜL, perjellel kezdve — pl. `/auth/login`.
 * @throws ApiError minden nem 2xx válaszra és minden hálózati hibára.
 */
export async function apiFetch<T = unknown>(path: string, opts: ApiFetchOptions = {}): Promise<T> {
  const res = await kerest(path, opts)
  const requestId = res.headers.get('x-request-id') ?? ''

  if (res.status === 204) return undefined as T
  const test = await testetOlvas(res)
  // 2xx, de nem JSON (SPA-fallback index.html, proxy-hibalap): ez NEM adat.
  // A v3-ban ez sikerként ment át, ezért a health-ping egy HTML-lappal
  // beszélgetve is ONLINE-t jelentett.
  if (typeof test === 'object' && test !== null && '__nemJson' in test) {
    throw new ApiError('INTERNAL', 'A szerver nem várt formátumú választ adott.', {
      status: res.status,
      requestId,
    })
  }
  return test as T
}

/**
 * Bináris válasz letöltése — UGYANAZZAL a hiba-szerződéssel, mint az
 * `apiFetch` (403/400 boríték, hálózati hiba). A fájlnév a szerver
 * `content-disposition` fejlécéből jön: a nyomtatvány nevét a kitöltő végpont
 * mondja meg, nem a képernyő.
 */
export async function apiFetchBlob(
  path: string,
  opts: ApiFetchOptions = {},
): Promise<{ blob: Blob; fileName: string }> {
  const res = await kerest(path, opts)
  const fejlec = res.headers.get('content-disposition') ?? ''
  const talalat = /filename="([^"]+)"/.exec(fejlec)
  return { blob: await res.blob(), fileName: talalat?.[1] ?? 'letoltes' }
}
