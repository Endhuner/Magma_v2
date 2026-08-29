/**
 * A lebuildelt SPA kiszolgálása (`STATIC_DIR`) + SPA-fallback.
 *
 * A `@fastify/static` a valódi fájlokat (JS/CSS/kép) szolgálja ki a
 * `STATIC_DIR` gyökeréből; ami nem létező fájlútra fut (pl. `/rendelesek/42`,
 * egy kliens-oldali route), az `index.html`-t kapja vissza — ez a
 * kliens-oldali router dolga innentől.
 *
 * FONTOS (10. rés): a fallback NEM nyelheti el a `/api/`-t. Egy Fastify-
 * példányon csak EGY `setNotFoundHandler` élhet, ezért ez a modul veszi át a
 * `buildApp` 3. lépésében beállított `apiNotFoundHandler`-t — de csak a
 * nem-API kéréseknél tér el tőle: a `/api/` alattiak TOVÁBBRA IS a
 * hibaborítékos `404`-et kapják. A v3.5.1-ben a Vite dev-proxy SPA-fallbackje
 * MINDENRE (a hibázó API-hívásokra is) `200`-at adott, ezért a kliens
 * kapcsolat-figyelője dev-ben soha nem látott offline állapotot.
 *
 * Ezért a `buildApp`-ban ennek a regisztrációnak MINDIG UTOLSÓNAK kell
 * lennie — csak akkor, ha a `STATIC_DIR` be van állítva.
 */
import type { FastifyInstance } from 'fastify'
import fastifyStatic from '@fastify/static'
import { config } from '../config.js'
import { apiNotFoundHandler } from './errorHandler.js'

export async function registerStaticSpa(app: FastifyInstance): Promise<void> {
  const root = config.staticDir
  if (!root) return

  await app.register(fastifyStatic, { root })

  app.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && !req.url.startsWith('/api/')) {
      return reply.sendFile('index.html')
    }
    return apiNotFoundHandler(req, reply)
  })
}
