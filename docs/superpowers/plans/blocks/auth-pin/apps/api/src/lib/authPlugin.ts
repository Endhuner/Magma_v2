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
 */
import type { FastifyInstance } from 'fastify'
import jwt from '@fastify/jwt'
import cookie from '@fastify/cookie'
import { config } from '../config.js'

/** A munkamenet-süti neve. Egyetlen forrás — sehol nincs beírt string. */
export const COOKIE_NAME = 'pp_session'

/** A rendszer szerepei. A `users.role` oszlop ugyanezt az enumot használja. */
export type UserRole = 'admin' | 'operator' | 'viewer'

/** A bejelentkezett felhasználó a kérésen (`request.user`). */
export interface CurrentUser {
  id: string
  name: string
  role: UserRole
}

/** A JWT payload alakja. */
export interface SessionPayload {
  sub: string
  name: string
  role: UserRole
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
    }),
  })
}
