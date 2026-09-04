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
 *
 * SZABÁLY (v4.1.0): a TOKEN csak AZONOSÍT — a szerepet, a nevet és a
 * jogosultságot az ADATBÁZIS adja (`refreshSessionUser`). A v4.0.0-ban a
 * `req.user` teljes egészében a JWT payloadjából épült, ezért a tiltás és a
 * szerep-váltás csak a süti lejáratakor (`config.sessionTtlSeconds`, 8 óra)
 * hatott. Egyetlen szűk keresztmetszet van: az `ensureSession` — mögötte a
 * `requireAuth`, a `requireRole` és (a `req.user.role`-on át) a
 * `requirePermission` is a friss szerepet látja.
 */
import { eq } from 'drizzle-orm'
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify'
import { config } from '../config.js'
import { getDb } from '../db/connection.js'
import { users } from '../db/schema.js'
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
 * A munkamenet FRISSÍTÉSE az adatbázisból — a token csak AZONOSÍT.
 *
 * A süti `config.sessionTtlSeconds`-ig (jelenleg 8 óra) él, a tiltásnak és a
 * szerep-váltásnak viszont AZONNAL hatnia kell: enélkül egy épp kirúgott
 * dolgozó a saját, még érvényes sütijével fél műszakon át bent maradna, és a
 * tokenbe sütött (esetleg már elvett) admin-szereppel dolgozna.
 *
 * Visszatérés: `false`, ha a munkamenetnek vége — nincs sor, vagy a sor
 * inaktív. A név is a DB-ből jön: az kerül az audit-sorba, és egy elavult név
 * a nyomkövetésben valódi hiba.
 *
 * ponytail: NINCS gyorsítótár. Egy elsődleges-kulcsos SQLite pont-olvasás
 * kérésenként (mikroszekundum) — a gyorsítótár pont azt a késleltetést hozná
 * vissza, amit ez a kód megszüntet. Ugyanaz az elv, mint a `permissions.ts`
 * `getRolePermissions`-jénél.
 */
export function refreshSessionUser(req: FastifyRequest): boolean {
  // A fejlesztői megkerülés felhasználójának nem minden környezetben van sora.
  if (config.devAuthBypass) return true

  const user = (req as unknown as { user?: CurrentUser }).user
  if (!user) return false

  let row:
    | { name: string; role: UserRole; active: boolean; sessionEpoch: string | null }
    | undefined
  try {
    row = getDb()
      .select({
        name: users.name,
        role: users.role,
        active: users.active,
        sessionEpoch: users.sessionEpoch,
      })
      .from(users)
      .where(eq(users.id, user.id))
      .get()
  } catch (err) {
    // ZÁRVA BUKÁS: ha nem tudjuk megmondani, ki a hívó, nem is engedjük tovább.
    req.log.error({ err, url: req.url }, 'auth: a felhasználó sora nem olvasható — a munkamenet elutasítva')
    return false
  }
  if (!row || !row.active) return false

  // MUNKAMENET-KORSZAK (munkamenet F1): a kilépés a felhasználó sorába írja a
  // mostot, és az ANNÁL régebbi kiadású token elévül. Enélkül a kilépés csak a
  // kliens sütijét törölte — egy kimásolt token a lejáratáig (alapból 8 óra)
  // tovább dolgozott a kilépett dolgozó szerepével. A belépés null-ra állítja
  // vissza a korszakot, tehát a friss token akkor is él, ha a kilépés és az új
  // belépés ugyanabba a másodpercbe esik.
  // ponytail: nincs token-tiltólista (jti + tábla + takarítás). A korszak
  // ugyanezt adja a MÁR meglévő, kérésenkénti sor-olvasásból, egyetlen
  // oszloppal; ha valaha eszközönkénti kiléptetés kell, ott jön a jti-lista.
  if (row.sessionEpoch !== null) {
    const kiadva = (user.issuedAt ?? 0) * 1000
    if (kiadva < Date.parse(row.sessionEpoch)) {
      req.log.warn({ url: req.url, userId: user.id }, 'auth: a token a kilépéssel visszavonva')
      return false
    }
  }

  // A DB az erősebb: a token szerepe és neve felülíródik, MIELŐTT bármelyik őr
  // (`requireRole`, `requirePermission`) olvasná.
  user.name = row.name
  user.role = row.role
  return true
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
  } catch {
    req.log.warn({ url: req.url, ip: req.ip }, 'auth: hiányzó vagy lejárt munkamenet')
    return sendError(reply, 'AUTH', 'A munkamenet lejárt, jelentkezz be újra')
  }
  if (!refreshSessionUser(req)) {
    req.log.warn(
      { url: req.url, ip: req.ip, userId: req.user?.id },
      'auth: a munkamenet felhasználója törölt vagy inaktív',
    )
    // UGYANAZ a boríték és üzenet, mint a lejárt munkamenetnél — a válaszból
    // ne lehessen kiolvasni, hogy az azonosító létezik-e.
    return sendError(reply, 'AUTH', 'A munkamenet lejárt, jelentkezz be újra')
  }
  return null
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
    return
  }
  if (!refreshSessionUser(req)) {
    // A puha út is a DB-t hiszi el — de csendben: FÉLIG kitöltött `req.user`
    // sosem marad, inkább nincs (az audit visszaesik az alapértelmezett
    // felhasználóra, ahogy süti nélkül is tenné).
    ;(req as unknown as { user?: CurrentUser }).user = undefined
    req.log.debug(
      { url: req.url },
      'auth: a munkamenet felhasználója törölt vagy inaktív (tryAuth), névtelenül folytatva',
    )
  }
}
