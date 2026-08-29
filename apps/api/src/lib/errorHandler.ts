/**
 * Az EGYETLEN `app.setErrorHandler` a rendszerben.
 *
 * A v3.5.1-ben egyetlen hibakezelő sem volt, ezért a Fastify alapértelmezett
 * `{statusCode, error:'Internal Server Error', message}` alakja ment vissza,
 * a kliens `apiFetch` viszont a `body.error`-t olvasta üzenetnek — így a valódi
 * hibaüzenet MINDIG elveszett. Itt minden nem-2xx válasz ugyanaz a boríték.
 *
 * SZABÁLY: 5xx esetén a kliens generikus magyar üzenetet kap; a nyers SQLite-
 * üzenet, a stack és a belső kontextus kizárólag a pino-logba megy, reqId-vel.
 */
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  AppError,
  AuthError,
  ConflictError,
  ForbiddenError,
  IntegrityError,
  InternalError,
  NotFoundError,
  PreconditionRequiredError,
  RateLimitError,
  UnavailableError,
  ValidationError,
  classifySqliteError,
  isAppError,
  isZodLike,
  toEnvelope,
  zodIssuesToFields,
} from './errors.js'
import { getRequestId } from './requestContext.js'

/** A Fastify sémavalidátorának (AJV) hibáiból `fields` térképet építünk. */
interface AjvIssue {
  instancePath?: string
  message?: string
  keyword?: string
  params?: { missingProperty?: string }
}

function ajvIssuesToFields(issues: AjvIssue[]): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const issue of issues) {
    const missing = issue.params?.missingProperty
    const path = (issue.instancePath ?? '').replace(/^\//, '').replace(/\//g, '.')
    const key = missing ?? (path.length > 0 ? path : '_')
    if (fields[key] === undefined) {
      fields[key] = missing ? 'Kötelező mező' : (issue.message ?? 'Érvénytelen érték')
    }
  }
  return fields
}

/**
 * HTTP státusz → a hozzá tartozó tipizált hiba, magyar alapüzenettel.
 *
 * A státusz a `STATUS_BY_CODE` táblából jön (00-dontesek.md 1. döntés), nem
 * egy külön `statusCode` felülírásból — kivéve, ahol a 11 hibakódunk egyike
 * sem fedi a ténylegesen kapott HTTP-státuszt (lásd az `errors.ts` ponytail-
 * megjegyzését). Ismeretlen 4xx ezért a legközelebbi illő kódra képződik.
 */
function fromStatusCode(status: number, message: string): AppError {
  switch (status) {
    case 400:
      return new ValidationError(message)
    case 401:
      return new AuthError(message)
    case 403:
      return new ForbiddenError(message)
    case 404:
      return new NotFoundError(message)
    case 409:
      return new ConflictError(message)
    case 422:
      return new IntegrityError(message)
    case 428:
      return new PreconditionRequiredError(message)
    case 429:
      return new RateLimitError(message)
    case 503:
      return new UnavailableError(message)
    default:
      if (status >= 400 && status < 500) return new ValidationError(message)
      return new InternalError('Váratlan hiba történt.', { context: { originalMessage: message } })
  }
}

/**
 * Bármilyen dobott érték → AppError.
 *
 * Sorrend számít: a saját hibáink, a Zod, a Fastify-séma, a SQLite, végül a
 * státuszkóddal érkező hibák; minden más 500-as generikus hiba.
 */
export function normalizeError(err: unknown): AppError {
  if (isAppError(err)) return err

  if (isZodLike(err)) {
    return new ValidationError('Érvénytelen kérés.', {
      fields: zodIssuesToFields(err.issues),
      cause: err,
    })
  }

  const fastifyErr = err as FastifyError & { validation?: AjvIssue[] }

  if (Array.isArray(fastifyErr?.validation) && fastifyErr.validation.length > 0) {
    return new ValidationError('Érvénytelen kérés.', {
      fields: ajvIssuesToFields(fastifyErr.validation),
      cause: err,
    })
  }

  const fastifyCode = typeof fastifyErr?.code === 'string' ? fastifyErr.code : ''

  if (fastifyCode === 'FST_ERR_CTP_INVALID_JSON_BODY' || fastifyCode === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
    return new ValidationError('Érvénytelen JSON a kérés törzsében.', { cause: err })
  }
  if (fastifyCode === 'FST_ERR_CTP_BODY_TOO_LARGE') {
    // ponytail: a 11 hibakódunk egyike sem jelent 413-at — ez az EGYETLEN hely,
    // ahol a `statusCode` opció felülírja a táblát (lásd errors.ts). Ha még egy
    // ilyen eset felmerül, oldd meg máshogy: ne szaporodjon az override.
    return new ValidationError('A kérés törzse túl nagy.', { statusCode: 413, cause: err })
  }

  const sqliteError = classifySqliteError(err)
  if (sqliteError) return sqliteError

  const status = typeof fastifyErr?.statusCode === 'number' ? fastifyErr.statusCode : 0
  if (status >= 400) {
    // 4xx-nél a saját route-jaink magyar üzenete értékes információ, megtartjuk.
    // 5xx-nél viszont semmilyen belső szöveg nem mehet ki.
    const message =
      status < 500 && typeof fastifyErr.message === 'string' && fastifyErr.message.length > 0
        ? fastifyErr.message
        : 'Váratlan hiba történt.'
    return fromStatusCode(status, message)
  }

  return new InternalError('Váratlan hiba történt.', { cause: err })
}

/** Naplószint: 5xx = incidens, 401/403/429 = gyanús, a többi = információ. */
function logLevelFor(status: number): 'error' | 'warn' | 'info' {
  if (status >= 500) return 'error'
  if (status === 401 || status === 403 || status === 429) return 'warn'
  return 'info'
}

function sendEnvelope(req: FastifyRequest, reply: FastifyReply, appErr: AppError, original: unknown): void {
  const requestId = getRequestId(req)

  const level = logLevelFor(appErr.statusCode)
  req.log[level](
    {
      err: original,
      code: appErr.code,
      statusCode: appErr.statusCode,
      method: req.method,
      url: req.url,
      ctx: appErr.context,
    },
    'kéréshiba',
  )

  if (typeof appErr.retryAfterSec === 'number') {
    reply.header('retry-after', String(appErr.retryAfterSec))
  }

  void reply
    .status(appErr.statusCode)
    .type('application/json; charset=utf-8')
    .send(toEnvelope(appErr, requestId))
}

/**
 * A rendszer egyetlen hibakezelője. A `buildApp`-ban EGYSZER hívjuk meg,
 * a route-ok regisztrálása előtt.
 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err, req, reply) => {
    sendEnvelope(req, reply, normalizeError(err), err)
  })
}

/**
 * 404-es boríték az ismeretlen API-végpontokra.
 *
 * Külön exportált kezelő, mert a `setNotFoundHandler`-t az SPA-kiszolgáló
 * modul regisztrálja (az nem-API útvonalakon az index.html-t adja vissza) —
 * a `/api/` kezdetű kérésekre onnan EZT kell hívni, hogy a boríték egységes
 * maradjon.
 */
export function apiNotFoundHandler(req: FastifyRequest, reply: FastifyReply): void {
  sendEnvelope(
    req,
    reply,
    new NotFoundError('A kért végpont nem található.'),
    new Error(`404 ${req.method} ${req.url}`),
  )
}
