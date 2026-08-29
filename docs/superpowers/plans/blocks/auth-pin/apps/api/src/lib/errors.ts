/**
 * Egységes hibaboríték — MINDEN nem-2xx válasz ezen a függvényen megy ki.
 *
 * Alak (kötött):
 *   { error: { code, message, fields?, retryAfterSec?, requestId } }
 *
 * A `requestId` a Fastify saját kérés-azonosítója (`req.id`) — a felhasználó
 * ennek az utolsó 8 karakterét mondja be, a naplósor ez alapján megtalálható.
 * Nyers SQLite- vagy stack-üzenet SOHA nem kerül a `message`-be.
 */
import type { FastifyReply } from 'fastify'

export type ErrorCode =
  | 'VALIDATION'
  | 'AUTH'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PRECONDITION'
  | 'RATE_LIMIT'
  | 'INTEGRITY'
  | 'UNAVAILABLE'
  | 'INTERNAL'

/** Hibakód → HTTP státusz. Egyetlen leképezés, sehol nincs kézzel írt kód. */
const HTTP_STATUS: Record<ErrorCode, number> = {
  VALIDATION: 400,
  AUTH: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PRECONDITION: 412,
  RATE_LIMIT: 429,
  INTEGRITY: 422,
  UNAVAILABLE: 503,
  INTERNAL: 500,
}

export interface ErrorEnvelope {
  error: {
    code: ErrorCode
    message: string
    fields?: Record<string, string>
    /** Csak RATE_LIMIT (429) és UNAVAILABLE (503) esetén — a UI ebből számol vissza. */
    retryAfterSec?: number
    requestId: string
  }
}

export interface SendErrorOptions {
  /** Mezőnkénti üzenetek űrlap-validációhoz: { pin: 'A PIN 4–8 számjegy' } */
  fields?: Record<string, string>
  /** Hátralévő másodpercek — 429/503 esetén kötelező. */
  retryAfterSec?: number
}

/**
 * Hibaválasz kiküldése. A visszatérési érték maga a `reply`, hogy a hívó
 * `return sendError(...)`-t írhasson — a Fastify-életciklus így áll meg.
 */
export function sendError(
  reply: FastifyReply,
  code: ErrorCode,
  message: string,
  options: SendErrorOptions = {},
): FastifyReply {
  const { fields, retryAfterSec } = options

  if (retryAfterSec !== undefined) {
    reply.header('Retry-After', String(Math.max(0, Math.ceil(retryAfterSec))))
  }

  const body: ErrorEnvelope = {
    error: {
      code,
      message,
      ...(fields ? { fields } : {}),
      ...(retryAfterSec !== undefined
        ? { retryAfterSec: Math.max(0, Math.ceil(retryAfterSec)) }
        : {}),
      requestId: String(reply.request.id),
    },
  }

  return reply.code(HTTP_STATUS[code]).send(body)
}

/**
 * Zod-hibából mezőnkénti magyar üzenet-térkép.
 *
 * Szándékosan strukturális típust vár és nem a `ZodError` osztályt: így a modul
 * nem kötődik egy konkrét zod-főverzióhoz (a `path` elemtípusa v3 és v4 között
 * eltér).
 */
export function zodFields(error: {
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>
}): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const issue of error.issues) {
    const key = issue.path.map((p) => String(p)).join('.') || '_'
    // Az első hiba nyer mezőnként — a felhasználónak egy mondat kell, nem lista.
    if (!(key in fields)) fields[key] = issue.message
  }
  return fields
}
