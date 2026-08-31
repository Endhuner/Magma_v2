/**
 * `GET /api/v1/events` — a rendszer EGYETLEN SSE-folyama.
 *
 * A kliens oldalon egy megosztott `EventSource` van (`src/lib/sse.ts`), ezért
 * böngészőablakonként EGY kapcsolat nyílik ide. Minden mutáció után a mutáló
 * adatréteg (`crudFactory.ts`) kiad egy eseményt, a kliens pedig a benne lévő
 * `type` (= a resource neve) alapján invalidálja a TanStack Query gyorsítótárát.
 *
 * SZABÁLY: a folyam hitelesítést igényel (`requireAuth`). Az esemény ugyan csak
 * típust, műveletet és azonosítót hordoz, de ebből is kiolvasható a rendszer
 * terhelése és ütemezése — kifelé nem megy.
 *
 * SZABÁLY (biztonsági vizsgálat, F3): a folyam FELIRATKOZÓNKÉNT szűr. Az
 * azonosító nem ártalmatlan metaadat: a rendszerben az az egyetlen kulcs,
 * amivel egy rekord megszólítható (a UUID-t kitalálni nem lehet). Aki a
 * rendelés-listától 403-at kap, annak a `orders/update/<uuid>` keretet sem
 * küldjük ki — a szűrés a hívó HATÁLYOS szintjeire megy
 * (`canSeeSseType`), keretenként újraolvasva, hogy a menet közben állított
 * mátrix azonnal hasson.
 *
 * SZABÁLY (v4.1.0): a VISSZAVONÁS a nyitott folyamra is hat. A süti 8 óráig
 * él, egy nyitott SSE-kapcsolat pedig akár addig is — ugyanaz az ígéret, mint
 * a többi végponton (`refreshSessionUser`): a törölt vagy tiltott felhasználó
 * folyama lezárul (a következő keretnél, csendben pedig legfeljebb egy
 * keep-alive ciklus késéssel), és a szerep-váltás is azonnal hat.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { refreshSessionUser, requireAuth } from '../lib/authGuards.js'
import { canSeeSseType } from '../lib/permissions.js'
import { formatSseFrame, subscribe, subscriberCount, type SseEvent } from '../lib/sseBroadcaster.js'

/**
 * Keep-alive komment-sor. Proxyk és a böngésző is eldobják a csendes
 * kapcsolatot; 25 mp minden ismert alapértelmezett időkorlát (30–60 mp) alatt van.
 */
const KEEPALIVE_MS = 25_000

export async function eventsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/events', { preHandler: requireAuth }, (req: FastifyRequest, reply: FastifyReply) => {
    // A választ mi magunk írjuk a nyers socketre, ezért kivesszük a Fastify
    // életciklusából — enélkül a Fastify 5 lezárná a választ a handler végén.
    reply.hijack()

    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // Proxy-pufferelés kikapcsolása: enélkül az események csak akkor mennek
      // ki, ha a puffer megtelt vagy a kapcsolat lezárult.
      'x-accel-buffering': 'no',
      'x-request-id': String(req.id),
    })

    const write = (chunk: string): void => {
      if (reply.raw.writableEnded || reply.raw.destroyed) return
      reply.raw.write(chunk)
    }

    // Üdvözlő komment: a kliens `onopen`-je innen tudja, hogy a folyam él.
    write(`: kapcsolódva ${new Date().toISOString()}\n\n`)

    /**
     * Él-e még a munkamenet? A nyitott folyam ÓRÁKIG túlélné a felhasználó
     * tiltását, pedig ez ugyanaz a visszavonási ígéret, mint a többi végponton
     * (`refreshSessionUser`). A `true` visszatérés után a folyam már zárva van.
     * A frissítés a SZEREPET is naprakészen tartja, tehát a `canSeeSseType`
     * alatta a hatályos szerepet látja.
     */
    const visszavonva = (): boolean => {
      if (refreshSessionUser(req)) return false
      req.log.warn(
        { userId: req.user?.id },
        'sse: a munkamenet felhasználója törölt vagy inaktív — a folyam lezárul',
      )
      cleanup()
      reply.raw.end()
      return true
    }

    const send = (event: SseEvent): void => {
      if (visszavonva()) return
      if (!canSeeSseType(req.user?.role, event.type, req.log)) return
      write(formatSseFrame(event))
    }
    const unsubscribe = subscribe(send)

    const keepalive = setInterval(() => {
      // Csendes folyamnál is legfeljebb egy ping-ciklus a visszavonás késése.
      if (visszavonva()) return
      write(`: ping ${Date.now()}\n\n`)
    }, KEEPALIVE_MS)
    // A nyitott SSE-kapcsolat időzítője ne tartsa életben a folyamatot leálláskor.
    keepalive.unref()

    let closed = false
    const cleanup = (): void => {
      if (closed) return
      closed = true
      clearInterval(keepalive)
      unsubscribe()
      req.log.info({ subscribers: subscriberCount() }, 'sse: kapcsolat lezárva')
    }

    req.raw.on('close', cleanup)
    req.raw.on('error', cleanup)
    reply.raw.on('error', (err) => {
      req.log.warn({ err }, 'sse: írási hiba, a kapcsolatot lezárjuk')
      cleanup()
    })

    req.log.info({ subscribers: subscriberCount() }, 'sse: kapcsolat megnyitva')
  })
}
