/**
 * SSE-kiadó — a szerver oldali „valami megváltozott" jelzés.
 *
 * SZABÁLY (terv 2.2.4): **minden resource a SAJÁT esemény-típusát adja ki, és a
 * típusnév = a resource neve.** A v3.5.1-ben a `delivery-notes`, a
 * `saved-templates` és a `label-templates` mind az `'order'` eseményre
 * iratkozott fel, a `production-logs` pedig a `'shift'`-re — ezért minden
 * rendelés-mentés újratöltötte a sablonlistákat, egy másik gépen kiállított
 * szállítólevél viszont nem feltétlenül frissült.
 *
 * A hibát az okozta, hogy a kiadó az AUDIT-entitás nevét küldte
 * (`broadcast({ type: auditEntity, ... })`), a kliens viszont a resource
 * nevére iratkozott fel — két különböző névtér. Itt csak EGY név van: a
 * `resource`, ami egyben az URL-szegmens, az SSE-típus és a kliens
 * query-kulcsa is.
 *
 * A dróton NINCS `event:` sor: minden esemény az alapértelmezett
 * (`message`) típusban megy ki, a resource neve a hasznos teher `type`
 * mezőjében. Így a kliensnek EGY `onmessage` kezelője van, nem kell előre
 * ismernie a resource-ok listáját, és nem kell újracsatlakoznia, amikor egy
 * új nézet új típusra iratkozik fel (a v3.5.1 `sseClient`-je pontosan ezt
 * csinálta, és minden feliratkozásnál eldobta a kapcsolatot).
 */
import { EventEmitter } from 'node:events'

/** A kiadható műveletek. A `restore` a lomtárból visszaállításé. */
export const SSE_ACTIONS = ['create', 'update', 'delete', 'restore'] as const
export type SseAction = (typeof SSE_ACTIONS)[number]

export interface SseEvent {
  /** A resource neve (URL-szegmens), pl. `orders`, `delivery-notes`. */
  type: string
  action: SseAction
  /** Az érintett rekord azonosítója — a kliens ebből célzottan is frissíthet. */
  id: string
  /** ISO-8601 UTC, ms. */
  ts: string
}

/** A resource-nevek alakja: kisbetűs, kötőjeles URL-szegmens. */
const RESOURCE_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

const emitter = new EventEmitter()
// Egyszerre több böngészőablak is nyithat SSE-kapcsolatot; a Node
// alapértelmezett 10-es listener-limitje ilyenkor hamis szivárgás-figyelmeztetést ad.
emitter.setMaxListeners(0)

/**
 * Esemény kiadása minden nyitott SSE-kapcsolatnak.
 *
 * A visszaadott esemény a tesztek és a hívó naplózása kedvéért van; a
 * kiadás mellékhatás, nem a visszatérési érték.
 */
export function broadcast(type: string, action: SseAction, id: string): SseEvent {
  if (!RESOURCE_NAME.test(type)) {
    // Nem `AppError`: ez nem a felhasználó hibája, hanem programozói — a
    // kiadás nem dönthet el egy amúgy sikeres mutációt, ezért csak jelezzük.
    throw new TypeError(
      `Az SSE-esemény típusa a resource neve kell legyen (kisbetűs, kötőjeles), kapott: '${type}'`,
    )
  }
  const event: SseEvent = { type, action, id, ts: new Date().toISOString() }
  emitter.emit('sse', event)
  return event
}

/** Feliratkozás. A visszaadott függvény leiratkoztat. */
export function subscribe(listener: (event: SseEvent) => void): () => void {
  emitter.on('sse', listener)
  return () => {
    emitter.off('sse', listener)
  }
}

/** Egy esemény drótformátuma. Az `event:` sor szándékosan hiányzik (ld. fent). */
export function formatSseFrame(event: SseEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`
}

/** Nyitott kapcsolatok száma — az indulási és a diagnosztikai naplóhoz. */
export function subscriberCount(): number {
  return emitter.listenerCount('sse')
}
