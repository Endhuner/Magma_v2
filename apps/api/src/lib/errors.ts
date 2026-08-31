/**
 * Hiba-taxonómia — tipizált hibaosztályok és az EGYSÉGES hibaboríték.
 *
 * A v3.5.1-ben nem volt sem hibaosztály, sem `setErrorHandler`, ezért minden
 * kezeletlen kivétel a Fastify alapértelmezett `{statusCode, error, message}`
 * alakjában ment vissza — a kliens viszont a `body.error`-t olvasta üzenetnek,
 * így a VALÓDI hibaüzenet mindig elveszett. Itt egyetlen boríték van:
 *
 *   { error: { code, message, fields?, requestId, retryAfterSec?, current? } }
 *
 * SZABÁLY: a nyers SQLite-üzenet, a stack és bármilyen belső részlet SOHA nem
 * kerül a borítékba — kizárólag a pino-logba, a kérés reqId-jével együtt.
 *
 * Az alapértelmezett út a DOBÁS: `throw new AppError(...)` (vagy egy
 * leszármazott), amit a központi `setErrorHandler` normalizál borítékká.
 * A `sendError` csak preHandler-guardokban használható, ahol az
 * életciklus megállításához `return reply...` kötelező — nem második
 * borítékforrás, a `toEnvelope`-ra épül.
 */
import type { FastifyReply } from 'fastify'

/** A tizenegy megengedett hibakód. Ezen kívül semmi nem mehet ki a kliensnek. */
export const ERROR_CODES = [
  'VALIDATION',
  'AUTH',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'PRECONDITION',
  'PRECONDITION_REQUIRED',
  'RATE_LIMIT',
  'INTEGRITY',
  'UNAVAILABLE',
  'INTERNAL',
] as const

export type ErrorCode = (typeof ERROR_CODES)[number]

/** Kód → alapértelmezett HTTP státusz. Egy fogalom, egy státusz. */
export const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION: 400,
  AUTH: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  /** Üzleti előfeltétel nem teljesül (pl. punch-végpont óra-elcsúszása). */
  PRECONDITION: 412,
  /** Hiányzó vagy érvénytelen verziófejléc — programozói hiba. */
  PRECONDITION_REQUIRED: 428,
  RATE_LIMIT: 429,
  INTEGRITY: 422,
  UNAVAILABLE: 503,
  INTERNAL: 500,
}

/** A kliensnek kimenő hibatest. Más alak nem létezik a rendszerben. */
export interface ErrorEnvelope {
  error: {
    code: ErrorCode
    message: string
    /** Mezőnév → magyar hibaszöveg. Az űrlap ebből festi pirosra a mezőket. */
    fields?: Record<string, string>
    requestId: string
    /** Csak 429 és 503 esetén: hány másodperc múlva érdemes újrapróbálni. */
    retryAfterSec?: number
    /** Csak 409 esetén: a szerver aktuális rekordja, az ütközés-dialógushoz. */
    current?: unknown
  }
}

export interface AppErrorOptions {
  /** Mezőnév → magyar hibaszöveg (a kliens űrlapja ezt használja). */
  fields?: Record<string, string>
  /** 429 / 503 esetén a várakozási javaslat másodpercben. */
  retryAfterSec?: number
  /** 409 esetén a szerver aktuális rekordja — a kliens ütközés-dialógusa ezt jeleníti meg. */
  current?: unknown
  /** CSAK a naplóba kerül — a borítékba soha (pl. nyers SQLite-üzenet). */
  context?: Record<string, unknown>
  // ponytail: a 00-dontesek.md 1. döntése szerint a státusz a STATUS_BY_CODE
  // táblából jön, nem egy külön opcióból — jelenleg mégis kell EGY hívónak:
  // az errorHandler.ts a túl nagy kérés-törzsre (413) VALIDATION kóddal akar
  // válaszolni, és a 11 hibakód egyike sem fedi a 413-at. Ha egy második hívó
  // is felbukkanna, ne szaporítsd az override-ot — inkább vegyél fel egy
  // valódi kódot a táblába.
  statusCode?: number
  /** Eredeti hiba, a lánc megőrzéséhez. */
  cause?: unknown
}

/**
 * Minden szándékosan képzett hiba őse. A route-ok ezt dobják; a
 * `setErrorHandler` innen építi a borítékot.
 */
export class AppError extends Error {
  readonly code: ErrorCode
  readonly statusCode: number
  readonly fields?: Record<string, string>
  readonly retryAfterSec?: number
  readonly current?: unknown
  readonly context?: Record<string, unknown>

  constructor(code: ErrorCode, message: string, opts: AppErrorOptions = {}) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined)
    this.name = new.target.name
    this.code = code
    this.statusCode = opts.statusCode ?? STATUS_BY_CODE[code]
    if (opts.fields && Object.keys(opts.fields).length > 0) this.fields = opts.fields
    if (typeof opts.retryAfterSec === 'number') this.retryAfterSec = opts.retryAfterSec
    if (opts.current !== undefined) this.current = opts.current
    if (opts.context) this.context = opts.context
  }
}

/** 400 — a kérés nem felel meg a sémának. */
export class ValidationError extends AppError {
  constructor(message = 'Érvénytelen kérés.', opts: AppErrorOptions = {}) {
    super('VALIDATION', message, opts)
  }
}

/** 401 — nincs vagy lejárt a munkamenet. */
export class AuthError extends AppError {
  constructor(message = 'A munkamenet lejárt, jelentkezz be újra.', opts: AppErrorOptions = {}) {
    super('AUTH', message, opts)
  }
}

/** 403 — van munkamenet, de a szerep nem elég. */
export class ForbiddenError extends AppError {
  constructor(message = 'Ehhez nincs jogosultságod.', opts: AppErrorOptions = {}) {
    super('FORBIDDEN', message, opts)
  }
}

/** 404 — nincs ilyen rekord vagy végpont. */
export class NotFoundError extends AppError {
  constructor(message = 'A keresett elem nem található.', opts: AppErrorOptions = {}) {
    super('NOT_FOUND', message, opts)
  }
}

/** 409 — ütközés: egyediség, hivatkozás, vagy időközbeni módosítás. */
export class ConflictError extends AppError {
  constructor(message = 'Ütközés: valaki más időközben módosította.', opts: AppErrorOptions = {}) {
    super('CONFLICT', message, opts)
  }
}

/** 412 — üzleti előfeltétel nem teljesül (pl. punch-végpont óra-elcsúszása). */
export class PreconditionError extends AppError {
  constructor(message = 'Az előfeltétel nem teljesül.', opts: AppErrorOptions = {}) {
    super('PRECONDITION', message, opts)
  }
}

/** 428 — hiányzó vagy érvénytelen verzió-fejléc módosításnál (programozói hiba). */
export class PreconditionRequiredError extends AppError {
  constructor(
    message = 'Hiányzik vagy érvénytelen a verzió-fejléc — a módosítás előfeltétele.',
    opts: AppErrorOptions = {},
  ) {
    super('PRECONDITION_REQUIRED', message, opts)
  }
}

/** 429 — túl sok kérés. A `retryAfterSec`-ből a UI visszaszámol. */
export class RateLimitError extends AppError {
  constructor(message = 'Túl sok kérés — várj egy kicsit.', opts: AppErrorOptions = {}) {
    super('RATE_LIMIT', message, { retryAfterSec: 60, ...opts })
  }
}

/** 422 — a tárolt vagy beküldött érték sérült / nem értelmezhető. */
export class IntegrityError extends AppError {
  constructor(message = 'Sérült vagy értelmezhetetlen adat.', opts: AppErrorOptions = {}) {
    super('INTEGRITY', message, opts)
  }
}

/** 503 — külső eszköz vagy erőforrás átmenetileg nem elérhető. */
export class UnavailableError extends AppError {
  constructor(message = 'A szolgáltatás átmenetileg nem elérhető.', opts: AppErrorOptions = {}) {
    super('UNAVAILABLE', message, opts)
  }
}

/** 500 — programozói hiba. A kliens SOHA nem lát belőle részletet. */
export class InternalError extends AppError {
  constructor(message = 'Váratlan hiba történt.', opts: AppErrorOptions = {}) {
    super('INTERNAL', message, opts)
  }
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError
}

/** A boríték felépítése. A `context` és a nyers SQLite-üzenet SOHA nem kerül bele. */
export function toEnvelope(err: AppError, requestId: string): ErrorEnvelope {
  const body: ErrorEnvelope['error'] = {
    code: err.code,
    message: err.message,
    requestId,
  }
  if (err.fields) body.fields = err.fields
  if (typeof err.retryAfterSec === 'number') body.retryAfterSec = err.retryAfterSec
  if (err.current !== undefined) body.current = err.current
  return { error: body }
}

/**
 * Hibaválasz kiküldése preHandler-guardból. Öt soros burkoló a `toEnvelope`
 * fölött — NEM második borítékforrás. Kizárólag ott használható, ahol a
 * hívónak `return sendError(...)`-t kell írnia a Fastify-életciklus
 * megállításához; egyébként a dobás-alapú út (`throw new AppError(...)`)
 * az alapértelmezett, azt a központi `setErrorHandler` normalizálja.
 */
export function sendError(
  reply: FastifyReply,
  code: ErrorCode,
  message: string,
  opts: AppErrorOptions = {},
): FastifyReply {
  const err = new AppError(code, message, opts)
  return reply.code(err.statusCode).send(toEnvelope(err, String(reply.request.id)))
}

// ── Zod ────────────────────────────────────────────────────────────────────

export interface ZodLikeIssue {
  path: Array<string | number>
  message: string
  code?: string
  expected?: unknown
  received?: unknown
}

/**
 * Duck-typing, nem `instanceof`: így mindegy, hogy a Zod melyik példánya
 * (v3 vagy v4, esetleg két példányban telepítve) dobta a hibát.
 */
export function isZodLike(e: unknown): e is { issues: ZodLikeIssue[] } {
  const issues = (e as { issues?: unknown } | null)?.issues
  return Array.isArray(issues) && issues.every((i) => i !== null && typeof i === 'object')
}

/** Egy Zod-issue magyar szövege. Ismeretlen kódnál marad a Zod üzenete. */
function hungarianIssueMessage(issue: ZodLikeIssue): string {
  switch (issue.code) {
    case 'invalid_type':
      if (issue.received === 'undefined' || issue.received === 'null') return 'Kötelező mező'
      return `Nem megfelelő típus (várt: ${String(issue.expected ?? 'más típus')})`
    case 'too_small':
      return 'Túl kicsi vagy túl rövid érték'
    case 'too_big':
      return 'Túl nagy vagy túl hosszú érték'
    case 'invalid_string':
    case 'invalid_format':
      return 'Érvénytelen formátum'
    case 'invalid_enum_value':
    case 'invalid_value':
    case 'invalid_literal':
      return 'Nem engedélyezett érték'
    case 'unrecognized_keys':
      return 'Ismeretlen mező'
    case 'invalid_date':
      return 'Érvénytelen dátum'
    default:
      return issue.message || 'Érvénytelen érték'
  }
}

/** Zod-issue lista → `fields` térkép. Az első hiba nyer mezőnként. */
export function zodIssuesToFields(issues: ZodLikeIssue[]): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const issue of issues) {
    const key = Array.isArray(issue.path) && issue.path.length > 0 ? issue.path.join('.') : '_'
    if (fields[key] === undefined) fields[key] = hungarianIssueMessage(issue)
  }
  return fields
}

// ── SQLite ─────────────────────────────────────────────────────────────────

/** `gross_weight_kg` → `grossWeightKg`, hogy a UI mezőneveivel egyezzen. */
function toCamelCase(column: string): string {
  return column.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase())
}

/**
 * A SQLite constraint-üzenetből kiszedi az érintett oszlopneveket.
 * Példa: 'UNIQUE constraint failed: products.drawing_no' → ['drawingNo'].
 * A nyers üzenet NEM megy tovább, csak a belőle kinyert mezőnév.
 */
// ponytail: a mezőnevek kinyerése a driver kimenet-formátumára támaszkodik.
// A better-sqlite3 UNIQUE/NOTNULL/FOREIGNKEY esetén mindig `tábla.oszlop` alakot ad
// (kódból jövő azonosítók, sosem felhasználói adat), CHECK esetén a sémában elnevezett
// constraint nevét. Ha valaha dinamikusan generált CHECK-kifejezés kerül a sémába,
// ez a regex szabad szöveget is mezőnévként venne be — akkor kell ide whitelist.
function constraintColumns(rawMessage: string): string[] {
  const m = /constraint failed:\s*(.+)$/i.exec(rawMessage)
  if (!m || !m[1]) return []
  return m[1]
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => toCamelCase(part.includes('.') ? (part.split('.').pop() as string) : part))
}

function fieldsFor(columns: string[], message: string): Record<string, string> | undefined {
  if (columns.length === 0) return undefined
  const fields: Record<string, string> = {}
  for (const c of columns) fields[c] = message
  return fields
}

/**
 * SQLite-hiba → tipizált AppError. Ha nem SQLite-hiba, `null`-t ad vissza.
 *
 * A nyers üzenet kizárólag a `context`-be kerül (napló), a kliens felé menő
 * `message` mindig a mi magyar szövegünk.
 */
export function classifySqliteError(err: unknown): AppError | null {
  const e = err as { code?: unknown; message?: unknown } | null
  const code = typeof e?.code === 'string' ? e.code : ''
  if (!code.startsWith('SQLITE_')) return null

  const raw = typeof e?.message === 'string' ? e.message : ''
  const context = { sqliteCode: code, sqliteMessage: raw }

  if (code === 'SQLITE_BUSY' || code === 'SQLITE_BUSY_SNAPSHOT' || code === 'SQLITE_LOCKED') {
    return new UnavailableError(
      'Az adatbázis pillanatnyilag foglalt. Kérlek próbáld újra néhány másodperc múlva.',
      { retryAfterSec: 1, context, cause: err },
    )
  }

  if (code.startsWith('SQLITE_CONSTRAINT')) {
    const columns = constraintColumns(raw)
    if (code === 'SQLITE_CONSTRAINT_NOTNULL') {
      return new ValidationError('Hiányzik egy kötelező mező.', {
        fields: fieldsFor(columns, 'Kötelező mező'),
        context,
        cause: err,
      })
    }
    if (code === 'SQLITE_CONSTRAINT_CHECK') {
      return new ValidationError('Az érték nem felel meg az adatbázis szabályának.', {
        fields: fieldsFor(columns, 'Nem engedélyezett érték'),
        context,
        cause: err,
      })
    }
    if (code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
      return new ConflictError(
        'A hivatkozott rekord nem létezik, vagy még használatban van.',
        { context, cause: err },
      )
    }
    // Domén-üzenet ott, ahol a generikus mondat félrevezetne. A SQLite a
    // megsértett INDEX nevét nem adja vissza, csak a `tábla.oszlop` párost —
    // az `attendance_punches.employee_id`-n viszont EGYETLEN egyediségi
    // szabály van: a részleges „egy nyitott sáv dolgozónként" index.
    if (/\battendance_punches\.employee_id\b/.test(raw)) {
      return new ConflictError('Ehhez a dolgozóhoz már tartozik nyitott munkaidő-sáv.', {
        context,
        cause: err,
      })
    }

    // UNIQUE, PRIMARYKEY és a többi egyediségi ütközés.
    return new ConflictError('Ez az érték már létezik.', {
      fields: fieldsFor(columns, 'Ez az érték már foglalt'),
      context,
      cause: err,
    })
  }

  if (
    code === 'SQLITE_CORRUPT' ||
    code === 'SQLITE_NOTADB' ||
    code === 'SQLITE_READONLY' ||
    code === 'SQLITE_CANTOPEN' ||
    code === 'SQLITE_IOERR' ||
    code === 'SQLITE_FULL'
  ) {
    return new UnavailableError(
      'Az adatbázis nem írható vagy nem elérhető. Szólj a rendszergazdának.',
      { context, cause: err },
    )
  }

  // Ismeretlen SQLite-hiba: generikus 500, a részlet csak a naplóba megy.
  return new InternalError('Váratlan adatbázishiba történt.', { context, cause: err })
}

// ── SQLITE_BUSY újrapróbálkozás ────────────────────────────────────────────

// ponytail: Atomics.wait a szinkron alvásra — a better-sqlite3 szinkron,
// tehát nincs mit await-elni. Nincs szükség külön szálra vagy csomagra.
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4))
function sleepSync(ms: number): void {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms)
}

/**
 * SQLITE_BUSY esetén 3 újrapróbálkozás exponenciális várakozással
 * (50 / 150 / 400 ms), utána a hiba továbbmegy — a `setErrorHandler`
 * onnan 503-at képez `retryAfterSec`-kel.
 *
 * A mutáló adatréteg (create/update/delete/tranzakció) MINDEN ága ezt hívja.
 */
export function withBusyRetry<T>(fn: () => T, delaysMs: number[] = [50, 150, 400]): T {
  for (let attempt = 0; ; attempt++) {
    try {
      return fn()
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code
      const busy = code === 'SQLITE_BUSY' || code === 'SQLITE_BUSY_SNAPSHOT' || code === 'SQLITE_LOCKED'
      const delay = delaysMs[attempt]
      if (busy && delay !== undefined) {
        sleepSync(delay)
        continue
      }
      throw e
    }
  }
}
