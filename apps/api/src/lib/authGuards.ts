/**
 * Auth-guardok a Fastify route-okhoz.
 *
 *   app.get('/titok', { preHandler: requireAuth }, handler)
 *   app.delete('/rendelesek/:id', { preHandler: requireRole('admin') }, handler)
 *   app.post('/barmi', { preHandler: tryAuth }, handler)   // audit-userId-hez
 *
 * SZABÁLY: MINDEN guard `return reply`-jal áll meg. A v3.5.1-ben a
 * `requireAuth` return NÉLKÜL küldte a 401-et, a `requireRole` return-nel —
 * két különböző Fastify-életciklus ugyanabban a rétegben. A return nélküli ág
 * után a hook befejeződik és a handler is lefuthat.
 */
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify'
import { config } from '../config.js'
import { sendError } from './errors.js'
import type { CurrentUser, UserRole } from './authPlugin.js'

/**
 * Fejlesztői megkerülés: fake admin, hogy az audit-napló ne legyen üres.
 * Exportált, hogy a `bootstrap.ts` a VALÓDI `users`-sort ugyanezzel az
 * id-vel/névvel hozza létre (`seedDevBypassUser`) — egy hely a névért,
 * nem két, egymástól függetlenül karbantartott literál.
 */
export const DEV_USER: CurrentUser = { id: 'dev-admin', name: 'Fejlesztői admin', role: 'admin' }

function applyDevBypass(req: FastifyRequest): void {
  // A `formatUser` alakját utánozzuk: { id, name, role } — NEM { sub, ... }.
  ;(req as unknown as { user: CurrentUser }).user = DEV_USER
}

/**
 * Munkamenet ellenőrzése. Visszatérés: `null`, ha rendben; egyébként a már
 * kiküldött hibaválasz, amit a hívónak vissza kell adnia.
 */
async function ensureSession(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | null> {
  if (config.devAuthBypass) {
    applyDevBypass(req)
    return null
  }
  try {
    await req.jwtVerify()
    return null
  } catch {
    req.log.warn({ url: req.url, ip: req.ip }, 'auth: hiányzó vagy lejárt munkamenet')
    return sendError(reply, 'AUTH', 'A munkamenet lejárt, jelentkezz be újra')
  }
}

/** Érvényes munkamenetet követel. 401 → a kliens a PIN-belépőre vált. */
export const requireAuth: preHandlerAsyncHookHandler = async (req, reply) => {
  const denied = await ensureSession(req, reply)
  if (denied) return denied
}

/** Érvényes munkamenetet ÉS szerep-egyezést követel. 401 vagy 403. */
export function requireRole(...allowed: UserRole[]): preHandlerAsyncHookHandler {
  return async (req, reply) => {
    const denied = await ensureSession(req, reply)
    if (denied) return denied

    const role = req.user?.role
    if (!role || !allowed.includes(role)) {
      req.log.warn({ url: req.url, userId: req.user?.id, role, allowed }, 'auth: jogosultság megtagadva')
      return sendError(reply, 'FORBIDDEN', 'Ehhez nincs jogosultságod')
    }
  }
}

/**
 * Puha auth: ha van érvényes süti, beolvassa a `req.user`-t, ha nincs, csendben
 * továbbenged. Csak olyan végponton használható, ahol a hiányzó felhasználó
 * nem jelent jogosultsági kockázatot (pl. audit-userId kitöltése).
 */
export const tryAuth: preHandlerAsyncHookHandler = async (req, _reply) => {
  if (config.devAuthBypass) {
    applyDevBypass(req)
    return
  }
  try {
    await req.jwtVerify()
  } catch {
    // ponytail: szándékos — a `req.user` marad undefined, a hívó ezt kezeli.
    req.log.debug({ url: req.url }, 'auth: nincs érvényes munkamenet (tryAuth), névtelenül folytatva')
  }
}
