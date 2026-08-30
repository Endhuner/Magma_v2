/**
 * A rendszer EGYETLEN `EventSource`-a.
 *
 * Miért egy: a böngésző HTTP/1.1 felett hostonként 6 párhuzamos kapcsolatot
 * enged. A v3.5.1 kilenc `useServerCrud` hookja külön-külön EventSource-t
 * nyitott volna, ami 6 fölé tolta a limitet — a 7–9. kapcsolat sorba állt,
 * és onnantól sem SSE-frissítés nem érkezett, sem a kijelentkező POST nem
 * futott le. A megosztott kapcsolat ezt zárja ki.
 *
 * Miért nincs `addEventListener` típusonként: a v3 megosztott kliense a
 * feliratkozott típusokra tett named-listenereket, ezért MINDEN új típusnál
 * el kellett dobnia és újranyitnia a kapcsolatot. Itt a szerver az
 * alapértelmezett eseményben küld (`sseBroadcaster.formatSseFrame`), a
 * resource neve a hasznos teher `type` mezőjében van, és egyetlen
 * `onmessage` kezelő invalidálja a hozzá tartozó query-kulcsot. Új resource
 * a kliens módosítása nélkül működik.
 *
 * A modul React-fán KÍVÜL él, mert a `queryClient` is modul-szintű
 * (`@/lib/queryClient`) — így nem tud két példány szétcsúszni.
 */
import { useSyncExternalStore } from 'react'
import { apiUrl } from '@/lib/config'
import { queryClient } from '@/lib/queryClient'

export type SseStatus = 'connected' | 'reconnecting' | 'failed'

/** Az `sseBroadcaster.ts` hasznos terhe. */
export interface SseEvent {
  type: string
  action: 'create' | 'update' | 'delete' | 'restore'
  id: string
  ts: string
}

/**
 * Újracsatlakozási várakozások. Az utolsó értéknél megállunk és ismételjük:
 * a műhelyi tablet wifije percekre is eltűnhet, de fel akarunk épülni magától.
 */
const RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000]

/** Ennyi sikertelen próbálkozás után mondjuk ki, hogy a kapcsolat halott. */
const FAILED_AFTER_ATTEMPTS = RECONNECT_DELAYS_MS.length

let source: EventSource | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let attempts = 0
let refCount = 0
let hadDrop = false

let status: SseStatus = 'reconnecting'
const statusListeners = new Set<() => void>()

function setStatus(next: SseStatus): void {
  if (status === next) return
  status = next
  for (const listener of statusListeners) listener()
}

/** A pillanatnyi kapcsolat-állapot. A fejléc-jelző ezt mutatja. */
export function getSseStatus(): SseStatus {
  return status
}

function subscribeStatus(listener: () => void): () => void {
  statusListeners.add(listener)
  return () => {
    statusListeners.delete(listener)
  }
}

function teardown(): void {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (source !== null) {
    source.close()
    source = null
  }
}

function scheduleReconnect(): void {
  const delay = RECONNECT_DELAYS_MS[Math.min(attempts, RECONNECT_DELAYS_MS.length - 1)] as number
  attempts += 1
  setStatus(attempts > FAILED_AFTER_ATTEMPTS ? 'failed' : 'reconnecting')
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, delay)
}

function handleMessage(raw: MessageEvent<string>): void {
  let event: SseEvent
  try {
    event = JSON.parse(raw.data) as SseEvent
  } catch {
    // Csonka keret (a kapcsolat épp szakadt). A következő ping/esemény pótolja.
    return
  }
  if (typeof event.type !== 'string' || event.type === '') return
  // A query-kulcs ELSŐ eleme a resource neve, tehát ez az egy hívás minden
  // hozzá tartozó listát és egyedi rekordot elavulttá tesz.
  void queryClient.invalidateQueries({ queryKey: [event.type] })
}

function connect(): void {
  teardown()
  source = new EventSource(apiUrl('/events'), { withCredentials: true })

  source.onopen = () => {
    attempts = 0
    setStatus('connected')
    if (hadDrop) {
      hadDrop = false
      // A szakadás alatt kimaradt eseményeket nem tudjuk pótolni, ezért
      // egyszer mindent elavulttá teszünk. Csak SIKERES újracsatlakozás
      // után: a v3 minden hibánál újratöltött, ami szakadozó hálón
      // 5 másodpercenkénti teljes lekérdezés-vihart jelentett.
      void queryClient.invalidateQueries()
    }
  }

  source.onmessage = handleMessage

  source.onerror = () => {
    hadDrop = true
    teardown()
    scheduleReconnect()
  }
}

/**
 * A megosztott kapcsolat elindítása. Idempotens és számlálós: a React
 * StrictMode kétszeri csatolása nem nyit két kapcsolatot, és az utolsó
 * fogyasztó leválásakor zárjuk a folyamot.
 *
 * Bekötése tudatosan halasztott (18. döntés): a 4. terv
 * jelenlét-összeszerelése fogja hívni, hitelesítés UTÁN — a
 * `/api/v1/events` `requireAuth` mögött van, session nélkül csak hibázna.
 */
export function startSse(): () => void {
  refCount += 1
  if (source === null && reconnectTimer === null) {
    attempts = 0
    hadDrop = false
    connect()
  }
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    refCount -= 1
    if (refCount <= 0) {
      refCount = 0
      teardown()
      setStatus('reconnecting')
    }
  }
}

/**
 * A kapcsolat-állapot React-hookja. Csak OLVAS — az indítás a
 * `startSse()` dolga (a 4. terv jelenlét-összeszerelése köti majd be,
 * hitelesítés után).
 */
export function useSseStatus(): SseStatus {
  return useSyncExternalStore(subscribeStatus, getSseStatus, () => 'reconnecting' as const)
}
