/**
 * Kérés-kontextus — requestId és a napló gazdagítása.
 *
 * A `genReqId`-t a Fastify gyár kapja meg (`Fastify({ genReqId })`), így a
 * pino MINDEN sorába bekerül a `reqId`, és ugyanaz az azonosító megy vissza
 * a hibaborítékban és az `x-request-id` fejlécben. A felhasználó a hibakártyán
 * látott 8 karakterrel megtalálható a naplósor.
 */
import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'

/** A Fastify gyárnak átadandó azonosító-generátor. */
export function genReqId(): string {
  return randomUUID()
}

/** A kérés azonosítója stringként — a hibaboríték `requestId` mezője. */
export function getRequestId(req: FastifyRequest): string {
  return String(req.id)
}

/**
 * A kontextus-hookok regisztrálása:
 *  - minden válasz megkapja az `x-request-id` fejlécet (a kliens ezt naplózza),
 *  - a hitelesítés után a kérés naplózója megkapja a userId-t és a szerepet.
 *
 * PIN vagy jelszó SOHA nem kerül a naplóba — csak azonosító és szerep.
 */
export function registerRequestContext(app: FastifyInstance): void {
  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', getRequestId(req))
  })

  app.addHook('preHandler', async (req) => {
    const user = (req as FastifyRequest & { user?: { id?: string; role?: string } }).user
    if (user?.id) {
      req.log = req.log.child({ userId: user.id, role: user.role })
    }
  })
}
