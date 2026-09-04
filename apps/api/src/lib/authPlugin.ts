/**
 * @fastify/jwt + @fastify/cookie regisztráció.
 *
 * A JWT httpOnly + SameSite=Lax sütiben él (`pp_session`), így JavaScriptből
 * nem olvasható. A kliens `credentials: 'include'`-dal küldi.
 *
 * Token:
 *  - payload: { sub: userId, name, role }
 *  - exp: now + config.sessionTtlSeconds
 *
 * A `formatUser` a payloadból csinálja a `request.user`-t — FIGYELEM: a
 * `request.user`-en NINCS `sub` mező, az azonosító a `id`. A v3.5.1-ben a
 * `/auth/me` a nem létező `.sub`-ot olvasta, ezért érvényes munkamenet mellett
 * is 401-et adott, és minden oldal-újratöltés kiléptetett.
 *
 * A cookie-pluginet is EZ a modul regisztrálja (nem a `buildApp` külön) — a
 * `@fastify/jwt` süti-kinyerése (`cookie: { cookieName, signed }`) csak akkor
 * működik, ha a `@fastify/cookie` már regisztrálva van; egy második, külön
 * `app.register(cookie)` a `buildApp`-ban duplikált regisztráció lenne.
 */
import type { FastifyInstance } from 'fastify'
import jwt from '@fastify/jwt'
import cookie from '@fastify/cookie'
import { config } from '../config.js'
import { USER_ROLES } from '../db/schema.js'

/** A munkamenet-süti neve. Egyetlen forrás — sehol nincs beírt string. */
export const COOKIE_NAME = 'pp_session'

/**
 * A rendszer szerepei. 39. döntés: a séma a forrás (`db/schema.ts`
 * `USER_ROLES`), NEM kézzel írt union — ez itt legfeljebb típus-alias.
 */
export type UserRole = (typeof USER_ROLES)[number]

/** A bejelentkezett felhasználó a kérésen (`request.user`). */
export interface CurrentUser {
  id: string
  name: string
  role: UserRole
  /**
   * A token KIADÁSA (JWT `iat`, másodperc). A `refreshSessionUser` ezt veti
   * össze a felhasználó munkamenet-korszakával (`users.session_epoch`), hogy a
   * kilépés a már kiadott tokent is visszavonja (munkamenet F1).
   */
  issuedAt?: number
}

/** A JWT payload alakja. */
export interface SessionPayload {
  sub: string
  name: string
  role: UserRole
  /** A `@fastify/jwt` írja alá kiadáskor (másodperc). */
  iat?: number
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: SessionPayload
    user: CurrentUser
  }
}

/**
 * A `pp_session` süti beállításai. A belépés és a kilépés is EZT használja —
 * ha a `path` vagy a `sameSite` eltérne, a kilépés nem törölné a sütit.
 *
 * 15. döntés: KIZÁRÓLAG `config.cookieSecure`-ból és `config.sessionTtlSeconds`-ből
 * számol, beírt literál nélkül — egyedül a `sameSite: 'lax'` marad literál.
 */
export function sessionCookieOptions(): {
  httpOnly: true
  secure: boolean
  sameSite: 'lax'
  path: string
  maxAge: number
} {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: config.sessionTtlSeconds,
  }
}

export async function registerAuthPlugins(app: FastifyInstance): Promise<void> {
  // Aláírt sütit nem használunk (maga a JWT hordozza az aláírást), ezért a
  // cookie-plugin titok nélkül regisztrálódik.
  await app.register(cookie)

  await app.register(jwt, {
    secret: config.jwtSecret,
    cookie: {
      cookieName: COOKIE_NAME,
      signed: false,
    },
    sign: { expiresIn: config.sessionTtlSeconds },
    formatUser: (payload): CurrentUser => ({
      id: payload.sub,
      name: payload.name,
      role: payload.role,
      issuedAt: payload.iat,
    }),
  })
}
