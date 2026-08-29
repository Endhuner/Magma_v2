/**
 * Központi konfiguráció — a rendszer EGYETLEN pontja, ahol a `process.env`-hez nyúlunk
 * (a másik a gyökér `vite.config.ts`, a build-időben beégő VITE_* változókért).
 *
 * Vezérelvek (a futtatási terv 1. fejezete):
 *  - EGY Zod-séma validálja a teljes környezetet, a folyamat legelső lépéseként.
 *  - Nem az első hibánál dobunk: ÖSSZEGYŰJTJÜK az összes hibát, egyben kiírjuk, majd exit 1.
 *  - Szigorú logikai érték: kizárólag 'true' / 'false'. A 'True', '1', 'yes' indulási hiba.
 *  - Nincs `parseInt(x) || default` falsy-csapda: minden szám tartomány-ellenőrzött.
 *  - Minden útvonal a DATA_DIR-ból származik; nincs második alapérték sehol.
 *  - A repo-gyökeret a SAJÁT fájlhelyünkből számoljuk (import.meta.url), NEM a cwd-ből,
 *    és a gyökér `.env`-et is onnan töltjük — így mindegy, melyik mappából indítod.
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import { z } from 'zod'

/* ------------------------------------------------------------------ *
 * Útvonal-gyökér: a saját fájlhelyünkből, nem a cwd-ből
 * ------------------------------------------------------------------ */

/**
 * A repo gyökere. Ez a fájl `apps/api/src/config.ts` (fordítva `apps/api/dist/config.js`),
 * mindkét esetben három szinttel a gyökér alatt (apps/api/src, ill. apps/api/dist) —
 * ezért `../../..`.
 */
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

/* ------------------------------------------------------------------ *
 * Típusok
 * ------------------------------------------------------------------ */

export type NodeEnv = 'development' | 'test' | 'production'
export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent'
export type LogFormat = 'pretty' | 'json'
export type PdfEngine = 'auto' | 'chromium' | 'off'

export interface AppConfig {
  /** Futási mód — ezt SEHOL máshol nem olvassuk ki a process.env-ből. */
  readonly env: NodeEnv
  readonly isProduction: boolean
  readonly isTest: boolean

  /** A repo gyökere (a config saját fájlhelyéből számolva). */
  readonly repoRoot: string
  /** MINDEN perzisztens állomány gyökere. Nincs második alapérték sehol. */
  readonly dataDir: string
  readonly databaseFile: string
  /** A Drizzle migrációs mappa — a migrátor, a drift-ellenőrzés és a doctor közös forrása. */
  readonly migrationsDir: string
  readonly backupDir: string
  /** True, ha az adatbázisfájl az indulás pillanatában még nem létezett. */
  readonly databaseIsNew: boolean

  readonly timezone: string
  readonly host: string
  readonly port: number
  readonly corsOrigins: readonly string[]
  /** A lebuildelt SPA mappája, vagy null (nincs statikus kiszolgálás). */
  readonly staticDir: string | null
  readonly maxBodyBytes: number

  readonly jwtSecret: string
  readonly jwtSecretSource: 'env' | 'fájl'
  readonly sessionTtlSeconds: number
  readonly cookieSecure: boolean
  readonly loginMaxFailed: number
  readonly loginLockoutSeconds: number
  readonly devAuthBypass: boolean

  readonly migrateOnStart: boolean
  readonly startupSelftest: boolean
  readonly seedAdminName: string
  /** Production-ben nincs alapérték: null esetén üres users tábla mellett fail-fast a bootstrap. */
  readonly seedAdminPin: string | null
  readonly defaultAuditUser: string

  readonly backupEnabled: boolean
  readonly backupCron: string
  readonly backupRetentionDays: number
  readonly trashRetentionDays: number

  readonly logLevel: LogLevel
  readonly logFormat: LogFormat

  /**
   * A ténylegesen feloldott PDF-mód — MINDIG 'chromium' vagy 'off', SOHA 'auto'.
   * (00-dontesek.md 3. döntés: egy olyan mező, ami feloldatlan 'auto'-t is
   * tarthatna, minden hívóban elágazást kényszerítene.)
   */
  readonly pdfEngine: 'chromium' | 'off'
  /** A nyers env-kérés ('auto' esetén a fentiek egyike lett belőle). */
  readonly pdfEngineRequested: PdfEngine
  readonly pdfChromiumPath: string | null
  readonly pdfArchiveDir: string | null

  /** A napi anyagkönyvelési háttérfolyamat be/ki (22. rés — hiányzott a vázlatból). */
  readonly materialConsolidationEnabled: boolean

  /** Indulási figyelmeztetések — a szerver KIÍRJA őket, nem nyeli el. */
  readonly warnings: readonly string[]
  /** Nem-fatális hiányosságok: a /api/v1/ready ezekből ad 'degraded' állapotot. */
  readonly degraded: Readonly<Record<string, string>>
}

export type ConfigResult =
  | { ok: true; config: AppConfig }
  | { ok: false; errors: string[] }

/* ------------------------------------------------------------------ *
 * Mező-validátorok (mind egyetlen Zod-séma részei)
 * ------------------------------------------------------------------ */

function issue(ctx: z.RefinementCtx, message: string): void {
  ctx.addIssue({ code: 'custom', message })
}

/** Szigorú logikai érték: kizárólag 'true' vagy 'false'. Semmi 'True', '1', 'yes'. */
function boolField(name: string) {
  return z.string().optional().superRefine((value, ctx) => {
    if (value === undefined) return
    if (value !== 'true' && value !== 'false') {
      issue(ctx, `${name} érvénytelen: '${value}' — csak true vagy false`)
    }
  })
}

/** Egész szám kötelező tartománnyal. Nincs `|| default` falsy-csapda: a 0 is valódi érték. */
function intField(name: string, min: number, max: number) {
  return z.string().optional().superRefine((value, ctx) => {
    if (value === undefined) return
    if (!/^-?\d+$/.test(value.trim())) {
      issue(ctx, `${name} nem egész szám: '${value}' — engedett: ${min}..${max}`)
      return
    }
    const parsed = Number(value.trim())
    if (parsed < min || parsed > max) {
      issue(ctx, `${name} tartományon kívül: ${parsed} — engedett: ${min}..${max}`)
    }
  })
}

/** Felsorolás. Az érvénytelen érték indulási hiba, nincs 'ismeretlen = alapérték' csendes ág. */
function enumField<T extends string>(name: string, allowed: readonly T[]) {
  return z.string().optional().superRefine((value, ctx) => {
    if (value === undefined) return
    if (!(allowed as readonly string[]).includes(value)) {
      issue(ctx, `${name} érvénytelen: '${value}' — engedett: ${allowed.join('|')}`)
    }
  })
}

/** Hosszkorlátos, nem üres szöveg. */
function textField(name: string, min: number, max: number) {
  return z.string().optional().superRefine((value, ctx) => {
    if (value === undefined) return
    if (value.length < min || value.length > max) {
      issue(ctx, `${name} hossza ${value.length} — engedett: ${min}..${max} karakter`)
    }
  })
}

/** IANA időzóna-név, Intl-próbával validálva. */
function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('hu-HU', { timeZone: zone }).format(new Date())
    return true
  } catch {
    return false
  }
}

/** Origin: teljes http/https URL, útvonal nélkül. */
function isValidOrigin(candidate: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  return `${parsed.protocol}//${parsed.host}` === candidate.replace(/\/$/, '')
}

/**
 * Öt mezős cron-kifejezés szerkezeti ellenőrzése (perc óra nap hónap hét).
 * ponytail: szándékosan nincs cron-könyvtár a config-ban — a ténylegesen KÖVETKEZŐ
 * futásidőt az ütemező számolja; ide csak annyi kell, hogy az elgépelt kifejezés
 * ne csendben ne-fusson. Hónap-/napnevek (JAN, MON) nem támogatottak.
 */
const CRON_FIELD_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
]

export function isValidCron(expression: string): boolean {
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== 5) return false
  return fields.every((field, index) => {
    const [min, max] = CRON_FIELD_RANGES[index]!
    return field.split(',').every((part) => {
      const [range, step, ...rest] = part.split('/')
      if (rest.length > 0 || range === undefined || range === '') return false
      if (step !== undefined && !/^[1-9]\d*$/.test(step)) return false
      if (range === '*') return true
      const bounds = range.split('-')
      if (bounds.length > 2) return false
      const numbers = bounds.map((b) => (/^\d+$/.test(b) ? Number(b) : Number.NaN))
      if (numbers.some((n) => Number.isNaN(n) || n < min || n > max)) return false
      if (numbers.length === 2 && numbers[0]! > numbers[1]!) return false
      return true
    })
  })
}

/** Tiltólistás JWT-titkok: a dokumentációs minták és a klasszikus placeholderek. */
function isBlocklistedSecret(secret: string): boolean {
  return /^(changeme|change-me|secret|test|password|titok|produktivpro|valtsdmeg)[-_0-9a-z]*$/i.test(
    secret.trim(),
  )
}

/* ------------------------------------------------------------------ *
 * A séma
 * ------------------------------------------------------------------ */

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const

/**
 * A teljes környezet EGYETLEN sémája. A production-függő szigor (kötelező titkok,
 * tiltott dev-bypass) is ide van beépítve — a nyers NODE_ENV-et olvasva —, hogy
 * minden hiba EGY körben gyűljön össze, ne két hullámban.
 */
function buildSchema(rawEnv: Record<string, string | undefined>) {
  const isProd = rawEnv.NODE_ENV === 'production'

  return z.object({
    // --- Futási mód és útvonalak ---
    NODE_ENV: enumField('NODE_ENV', ['development', 'test', 'production'] as const),
    DATA_DIR: z.string().optional().superRefine((value, ctx) => {
      if (value === undefined) {
        if (isProd) {
          issue(ctx, 'DATA_DIR hiányzik — production-ben kötelező explicit érték (a perzisztens adatok gyökere)')
        }
        return
      }
      if (value.trim() === '') issue(ctx, 'DATA_DIR üres — adj meg egy útvonalat, vagy hagyd ki teljesen')
    }),
    DATABASE_FILE: z.string().optional(),
    BACKUP_DIR: z.string().optional(),
    TZ: z.string().optional().superRefine((value, ctx) => {
      if (value === undefined) return
      if (!isValidTimeZone(value)) {
        issue(ctx, `TZ érvénytelen időzóna: '${value}' — IANA zónanév kell, pl. Europe/Budapest`)
      }
    }),

    // --- Hálózat és kiszolgálás ---
    HOST: z.string().optional().superRefine((value, ctx) => {
      if (value !== undefined && value.trim() === '') {
        issue(ctx, 'HOST üres — pl. 127.0.0.1 (csak helyi) vagy 0.0.0.0 (hálózatról is elérhető)')
      }
    }),
    PORT: intField('PORT', 1, 65535),
    CORS_ORIGIN: z.string().optional().superRefine((value, ctx) => {
      if (value === undefined) {
        if (isProd) issue(ctx, 'CORS_ORIGIN hiányzik — production-ben kötelező, sorold fel a konkrét origin-eket')
        return
      }
      const items = value.split(',').map((item) => item.trim()).filter((item) => item !== '')
      if (items.length === 0) {
        issue(ctx, `CORS_ORIGIN üres lista: '${value}' — sorold fel a konkrét origin-eket, pl. http://localhost:5173`)
        return
      }
      for (const item of items) {
        if (item === '*') {
          issue(ctx, "CORS_ORIGIN='*' nem engedhető meg cookie-alapú auth mellett — sorold fel a konkrét origin-eket")
        } else if (!isValidOrigin(item)) {
          issue(ctx, `CORS_ORIGIN érvénytelen elem: '${item}' — teljes origin kell, útvonal nélkül, pl. http://localhost:5173`)
        }
      }
    }),
    STATIC_DIR: z.string().optional(),
    MAX_BODY_BYTES: intField('MAX_BODY_BYTES', 1024, 104857600),

    // --- Biztonság és munkamenet ---
    JWT_SECRET: z.string().optional().superRefine((value, ctx) => {
      if (value === undefined || value === '') {
        if (isProd) {
          issue(ctx, 'JWT_SECRET hiányzik vagy <32 karakter. Generálás: openssl rand -hex 48')
        }
        return
      }
      if (value.length < 32) {
        issue(ctx, `JWT_SECRET hiányzik vagy <32 karakter (most ${value.length}). Generálás: openssl rand -hex 48`)
      }
      if (isBlocklistedSecret(value)) {
        issue(ctx, "JWT_SECRET tiltólistás minta-érték — ne 'changeme'/'secret'/'test' legyen. Generálás: openssl rand -hex 48")
      }
    }),
    SESSION_TTL_SECONDS: intField('SESSION_TTL_SECONDS', 60, 2592000),
    COOKIE_SECURE: boolField('COOKIE_SECURE'),
    LOGIN_MAX_FAILED: intField('LOGIN_MAX_FAILED', 1, 50),
    LOGIN_LOCKOUT_SECONDS: intField('LOGIN_LOCKOUT_SECONDS', 5, 3600),
    DEV_AUTH_BYPASS: boolField('DEV_AUTH_BYPASS').superRefine((value, ctx) => {
      if (isProd && value === 'true') {
        issue(ctx, 'DEV_AUTH_BYPASS production-ben tilos — vedd ki, vagy állítsd false-ra')
      }
    }),

    // --- Indulás, séma, bootstrap ---
    MIGRATE_ON_START: boolField('MIGRATE_ON_START'),
    STARTUP_SELFTEST: boolField('STARTUP_SELFTEST'),
    SEED_ADMIN_NAME: textField('SEED_ADMIN_NAME', 1, 64),
    SEED_ADMIN_PIN: z.string().optional().superRefine((value, ctx) => {
      if (value === undefined) return
      if (!/^[0-9]{4,8}$/.test(value)) {
        issue(ctx, `SEED_ADMIN_PIN érvénytelen: '${value}' — 4-8 számjegy kell`)
      }
    }),
    DEFAULT_AUDIT_USER: textField('DEFAULT_AUDIT_USER', 1, 64),

    // --- Mentés és megőrzés ---
    BACKUP_ENABLED: boolField('BACKUP_ENABLED'),
    BACKUP_CRON: z.string().optional().superRefine((value, ctx) => {
      if (value === undefined) return
      if (!isValidCron(value)) {
        issue(ctx, `BACKUP_CRON érvénytelen cron-kifejezés: '${value}' — öt mező kell, pl. 0 6,18 * * *`)
      }
    }),
    BACKUP_RETENTION_DAYS: intField('BACKUP_RETENTION_DAYS', 1, 3650),
    TRASH_RETENTION_DAYS: intField('TRASH_RETENTION_DAYS', 1, 3650),

    // --- Naplózás ---
    LOG_LEVEL: enumField('LOG_LEVEL', LOG_LEVELS),
    LOG_FORMAT: enumField('LOG_FORMAT', ['pretty', 'json'] as const),

    // --- PDF-motor ---
    PDF_ENGINE: enumField('PDF_ENGINE', ['auto', 'chromium', 'off'] as const),
    PDF_CHROMIUM_PATH: z.string().optional(),
    PDF_ARCHIVE_DIR: z.string().optional(),

    // --- Háttérfolyamat ---
    MATERIAL_CONSOLIDATION_ENABLED: boolField('MATERIAL_CONSOLIDATION_ENABLED'),
  })
}

/**
 * A rendszer által ismert szerveroldali változók teljes listája.
 * A VITE_* előtagúak NEM ide tartoznak: azokat a gyökér `vite.config.ts` validálja.
 */
export const ENV_KEYS = [
  'NODE_ENV',
  'DATA_DIR',
  'DATABASE_FILE',
  'BACKUP_DIR',
  'TZ',
  'HOST',
  'PORT',
  'CORS_ORIGIN',
  'STATIC_DIR',
  'MAX_BODY_BYTES',
  'JWT_SECRET',
  'SESSION_TTL_SECONDS',
  'COOKIE_SECURE',
  'LOGIN_MAX_FAILED',
  'LOGIN_LOCKOUT_SECONDS',
  'DEV_AUTH_BYPASS',
  'MIGRATE_ON_START',
  'STARTUP_SELFTEST',
  'SEED_ADMIN_NAME',
  'SEED_ADMIN_PIN',
  'DEFAULT_AUDIT_USER',
  'BACKUP_ENABLED',
  'BACKUP_CRON',
  'BACKUP_RETENTION_DAYS',
  'TRASH_RETENTION_DAYS',
  'LOG_LEVEL',
  'LOG_FORMAT',
  'PDF_ENGINE',
  'PDF_CHROMIUM_PATH',
  'PDF_ARCHIVE_DIR',
  'MATERIAL_CONSOLIDATION_ENABLED',
] as const

/**
 * A nyers környezetből az ismert kulcsokat MINDIG jelenlévővé tesszük (értékük lehet undefined).
 * Ez azért kell, mert a Zod a hiányzó kulcsú, opcionális mezők ellenőrzéseit átugorja —
 * a hiányzó JWT_SECRET production-ben így némán átcsúszna.
 */
function normalizeEnv(rawEnv: Record<string, string | undefined>): Record<string, string | undefined> {
  const input: Record<string, string | undefined> = {}
  for (const key of ENV_KEYS) input[key] = rawEnv[key]
  return input
}

/* ------------------------------------------------------------------ *
 * Fájlrendszeri előkészítés
 * ------------------------------------------------------------------ */

/** Létrehozza a mappát és tényleges írással ellenőrzi. Hibaüzenetet ad vissza, vagy null-t. */
function ensureWritableDir(label: string, dir: string): string | null {
  try {
    fs.mkdirSync(dir, { recursive: true })
    const probe = path.join(dir, `.iras-teszt-${randomBytes(4).toString('hex')}`)
    fs.writeFileSync(probe, 'ok')
    fs.unlinkSync(probe)
    return null
  } catch (error) {
    return `${label} nem írható: ${dir} — javítsd a jogokat vagy adj meg másikat (${(error as Error).message})`
  }
}

const SQLITE_HEADER = 'SQLite format 3\0' // NUL-lal záruló, valódi 16 bájtos fejléc

/** Meglévő adatbázisfájl fejléc-ellenőrzése (ne nyissunk meg véletlenül nem-SQLite fájlt). */
function checkSqliteHeader(file: string): string | null {
  let handle: number | undefined
  try {
    handle = fs.openSync(file, 'r')
    const buffer = Buffer.alloc(16)
    const read = fs.readSync(handle, buffer, 0, 16, 0)
    if (read === 0) return null // nulla bájtos fájl: a SQLite ilyet érvényes üres DB-nek tekint
    if (buffer.toString('latin1', 0, 16) !== SQLITE_HEADER) {
      return `DATABASE_FILE nem SQLite adatbázis: ${file} — hiányzik a 'SQLite format 3' fejléc`
    }
    return null
  } catch (error) {
    return `DATABASE_FILE nem olvasható: ${file} (${(error as Error).message})`
  } finally {
    if (handle !== undefined) fs.closeSync(handle)
  }
}

/** A Chrome/Chromium keresési sorrendje — semmi Alpine-specifikus beégetett út. */
function detectChromium(): string | null {
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ...puppeteerCacheCandidates(),
    ...pathCandidates(),
  ]
  for (const candidate of candidates) {
    if (isExecutable(candidate)) return candidate
  }
  return null
}

function isExecutable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

/** ~/.cache/puppeteer/chrome/<verzió>/chrome-<platform>/... */
function puppeteerCacheCandidates(): string[] {
  const root = path.join(os.homedir(), '.cache', 'puppeteer', 'chrome')
  let versions: string[]
  try {
    versions = fs.readdirSync(root)
  } catch {
    return []
  }
  const suffixes = [
    ['Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
    ['chrome'],
    ['chrome.exe'],
  ]
  const found: string[] = []
  for (const version of versions) {
    let platforms: string[]
    try {
      platforms = fs.readdirSync(path.join(root, version))
    } catch {
      continue
    }
    for (const platform of platforms) {
      for (const suffix of suffixes) {
        found.push(path.join(root, version, platform, ...suffix))
      }
    }
  }
  return found
}

/** A PATH végigjárása — a `which chromium` megfelelője gyermekfolyamat nélkül. */
function pathCandidates(): string[] {
  const names = ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'chrome']
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter((dir) => dir !== '')
  return dirs.flatMap((dir) => names.map((name) => path.join(dir, name)))
}

/**
 * A JWT-titok feloldása.
 * Production: KIZÁRÓLAG env-ből (a fájl-fallback elfedné a hiányzó titkot).
 * Dev/test: env, különben ${DATA_DIR}/.jwt_secret — betöltve vagy egyszer legenerálva (chmod 600).
 * Így a restart nem jelentkeztet ki senkit, és a dev-viselkedés azonos az élessel.
 */
function resolveJwtSecret(
  envSecret: string | undefined,
  isProd: boolean,
  dataDir: string,
): { secret: string; source: 'env' | 'fájl'; file?: string; error?: string } {
  if (envSecret !== undefined && envSecret !== '') {
    return { secret: envSecret, source: 'env' }
  }
  if (isProd) {
    // A séma már jelentette a hiányzó/rövid JWT_SECRET-et, a megoldással együtt
    // (JWT_SECRET hiányzik vagy <32 karakter. Generálás: openssl rand -hex 48) —
    // ide azért jutunk el, hogy a hívó ne csússzon át a dev-fájl-fallbackre
    // production-ben. Második, megoldás nélküli hibaüzenetet NEM adunk vissza.
    return { secret: '', source: 'env' }
  }
  const file = path.join(dataDir, '.jwt_secret')
  try {
    if (fs.existsSync(file)) {
      const stored = fs.readFileSync(file, 'utf8').trim()
      if (stored.length >= 32) return { secret: stored, source: 'fájl', file }
    }
    const generated = randomBytes(48).toString('hex')
    fs.writeFileSync(file, `${generated}\n`, { mode: 0o600 })
    fs.chmodSync(file, 0o600)
    return { secret: generated, source: 'fájl', file }
  } catch (error) {
    return {
      secret: '',
      source: 'fájl',
      file,
      error: `A JWT-titok fájlja nem kezelhető: ${file} (${(error as Error).message}) — adj meg JWT_SECRET-et`,
    }
  }
}

/* ------------------------------------------------------------------ *
 * A konfiguráció felépítése (tesztelhető, nem lép ki)
 * ------------------------------------------------------------------ */

/** Relatív útvonalak a repo-gyökérhez képest oldódnak fel, NEM a cwd-hez. */
function resolveFrom(root: string, value: string): string {
  return path.isAbsolute(value) ? path.normalize(value) : path.resolve(root, value)
}

/** Numerikus mező feloldása alapértékkel — a séma már ellenőrizte a tartományt. */
function numOr(raw: string | undefined, fallback: number): number {
  return raw === undefined ? fallback : Number(raw.trim())
}

/**
 * Felépíti a konfigurációt a megadott környezetből. Nem lép ki és nem naplóz —
 * a hibákat összegyűjtve adja vissza, hogy tesztelhető legyen.
 */
export function buildConfig(
  rawEnv: Record<string, string | undefined>,
  root: string = repoRoot,
): ConfigResult {
  // A séma- és a fájlrendszeri fázisnak EGY körben kell összegyűlnie — a séma-fázis
  // hibája nem térhet vissza korán, mert akkor a fájlrendszeri ellenőrzések (DATA_DIR
  // írhatóság, DATABASE_FILE fejléc, STATIC_DIR tartalma, PDF-motor stb.) néma
  // maradnának. `env` ezért MINDIG a nyers, normalizált értékekből épül — a Zod
  // superRefine-alapú mezői nem transzformálnak, tehát `env` sikeres parse esetén is
  // pontosan ugyanaz, mint `parsed.data` lenne.
  const env = normalizeEnv(rawEnv)
  const parsed = buildSchema(rawEnv).safeParse(env)

  const errors: string[] = parsed.success ? [] : parsed.error.issues.map((item) => item.message)
  const warnings: string[] = []
  const degraded: Record<string, string> = {}

  const nodeEnv = (env.NODE_ENV ?? 'development') as NodeEnv
  const isProduction = nodeEnv === 'production'

  // --- útvonalak: minden a DATA_DIR-ból ---
  const dataDir = resolveFrom(root, env.DATA_DIR ?? path.join(root, 'data'))
  const dataDirError = ensureWritableDir('DATA_DIR', dataDir)
  if (dataDirError !== null) errors.push(dataDirError)

  const databaseFile = resolveFrom(root, env.DATABASE_FILE ?? path.join(dataDir, 'produktivpro.sqlite'))
  const databaseIsNew = !fs.existsSync(databaseFile)
  if (databaseIsNew) {
    const parentError = ensureWritableDir('DATABASE_FILE szülőmappája', path.dirname(databaseFile))
    if (parentError !== null) errors.push(parentError)
  } else {
    const headerError = checkSqliteHeader(databaseFile)
    if (headerError !== null) errors.push(headerError)
  }

  const backupDir = resolveFrom(root, env.BACKUP_DIR ?? path.join(dataDir, 'backups'))
  const backupDirError = ensureWritableDir('BACKUP_DIR', backupDir)
  if (backupDirError !== null) {
    // A mentés nem indulási feltétel: nem fail-fast, de nem is néma.
    warnings.push(backupDirError)
    // A kulcs neve (00-dontesek.md 7. döntés) egyezzen a /api/v1/ready
    // `checks.backupDir` nevével — ugyanaz a fogalom, ne két néven éljen.
    degraded.backupDir = 'BACKUP_DIR nem írható'
  }

  // --- statikus kiszolgálás ---
  let staticDir: string | null = null
  if (env.STATIC_DIR !== undefined && env.STATIC_DIR.trim() !== '') {
    staticDir = resolveFrom(root, env.STATIC_DIR.trim())
    if (!fs.existsSync(path.join(staticDir, 'index.html'))) {
      errors.push(`STATIC_DIR=${env.STATIC_DIR} nem tartalmaz index.html-t — futtass npm run build-et`)
    }
  }

  // --- PDF-motor ---
  // 3. döntés: a `pdfEngine` mező MINDIG a feloldott érték ('chromium'|'off'); a nyers
  // kérés `pdfEngineRequested` néven él külön. Lásd 00-dontesek.md 3. pont.
  const pdfEngineRequested = (env.PDF_ENGINE ?? 'auto') as PdfEngine
  const explicitChromium =
    env.PDF_CHROMIUM_PATH !== undefined && env.PDF_CHROMIUM_PATH.trim() !== ''
      ? env.PDF_CHROMIUM_PATH.trim()
      : null
  let pdfChromiumPath: string | null = null
  let resolvedPdfEngine: 'chromium' | 'off' = 'off'

  if (pdfEngineRequested !== 'off') {
    if (explicitChromium !== null) {
      if (isExecutable(explicitChromium)) {
        pdfChromiumPath = explicitChromium
        resolvedPdfEngine = 'chromium'
      } else if (pdfEngineRequested === 'chromium') {
        errors.push(`PDF_CHROMIUM_PATH nem futtatható: ${explicitChromium} — kifejezetten PDF_ENGINE=chromium-ot kértél`)
      } else {
        warnings.push(`PDF_CHROMIUM_PATH nem futtatható: ${explicitChromium} — a PDF-motor kikapcsolva (off)`)
        degraded.pdf = 'A megadott Chromium nem futtatható'
      }
    } else {
      const detected = detectChromium()
      if (detected !== null) {
        pdfChromiumPath = detected
        resolvedPdfEngine = 'chromium'
      } else if (pdfEngineRequested === 'chromium') {
        errors.push(
          'PDF_ENGINE=chromium, de nem található Chrome/Chromium — add meg a PDF_CHROMIUM_PATH-t, vagy telepítsd: npx @puppeteer/browsers install chrome@stable',
        )
      } else {
        warnings.push(
          'PDF-motor: nem található Chrome/Chromium, a mód off lett. Telepítés: npx @puppeteer/browsers install chrome@stable',
        )
        degraded.pdf = 'Nem található Chromium (PDF_ENGINE=auto → off)'
      }
    }
  }

  let pdfArchiveDir: string | null = null
  if (env.PDF_ARCHIVE_DIR !== undefined && env.PDF_ARCHIVE_DIR.trim() !== '') {
    pdfArchiveDir = resolveFrom(root, env.PDF_ARCHIVE_DIR.trim())
    const archiveError = ensureWritableDir('PDF_ARCHIVE_DIR', pdfArchiveDir)
    if (archiveError !== null) {
      // Az archiválás nem feltétele a PDF-válasznak — figyelmeztetés, nem indulás-blokkoló.
      warnings.push(archiveError)
      degraded.pdfArchive = 'PDF_ARCHIVE_DIR nem írható'
    }
  }

  // --- JWT-titok ---
  const jwt = resolveJwtSecret(env.JWT_SECRET, isProduction, dataDir)
  if (jwt.error !== undefined) errors.push(jwt.error)
  if (jwt.source === 'fájl' && jwt.file !== undefined && jwt.error === undefined) {
    warnings.push(`[auth] JWT-titok betöltve: ${jwt.file}`)
  }

  // --- bootstrap admin ---
  const seedAdminPin = env.SEED_ADMIN_PIN ?? (isProduction ? null : '1234')
  if (!isProduction && env.SEED_ADMIN_PIN === undefined) {
    warnings.push('[bootstrap] fejlesztői admin PIN=1234 — production-ben ez tiltott')
  }

  // --- cookie ---
  const cookieSecure = env.COOKIE_SECURE === 'true'
  if (isProduction && !cookieSecure) {
    warnings.push('COOKIE_SECURE=false production-ben — HTTPS mögött állítsd true-ra')
    degraded.cookie = 'COOKIE_SECURE=false production-ben'
  }

  const devAuthBypass = env.DEV_AUTH_BYPASS === 'true'
  if (devAuthBypass) {
    warnings.push('DEV_AUTH_BYPASS=true — az auth KI VAN KAPCSOLVA, csak fejlesztéshez')
    degraded.auth = 'DEV_AUTH_BYPASS bekapcsolva'
  }

  // 22. rés: a materialConsolidationEnabled hiányzott az AppConfig-ból a vázlatban.
  const materialConsolidationEnabled =
    env.MATERIAL_CONSOLIDATION_ENABLED !== undefined
      ? env.MATERIAL_CONSOLIDATION_ENABLED === 'true'
      : isProduction
  if (!materialConsolidationEnabled) {
    warnings.push('Az anyagkönyvelési háttérfolyamat KI van kapcsolva (MATERIAL_CONSOLIDATION_ENABLED=false)')
  }

  const migrateOnStart = env.MIGRATE_ON_START === undefined ? true : env.MIGRATE_ON_START === 'true'
  if (!migrateOnStart) {
    warnings.push('[migrate] KIHAGYVA (MIGRATE_ON_START=false) — a séma-drift csak futás közben fog kiderülni')
  }

  if (errors.length > 0) return { ok: false, errors }

  const config: AppConfig = {
    env: nodeEnv,
    isProduction,
    isTest: nodeEnv === 'test',

    repoRoot: root,
    dataDir,
    databaseFile,
    migrationsDir: path.join(root, 'apps', 'api', 'src', 'db', 'migrations'),
    backupDir,
    databaseIsNew,

    timezone: env.TZ ?? 'Europe/Budapest',
    host: env.HOST ?? '127.0.0.1',
    port: numOr(env.PORT, 5050),
    corsOrigins: (env.CORS_ORIGIN ?? 'http://localhost:5173,http://127.0.0.1:5173')
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item !== ''),
    staticDir,
    maxBodyBytes: numOr(env.MAX_BODY_BYTES, 5242880),

    jwtSecret: jwt.secret,
    jwtSecretSource: jwt.source,
    sessionTtlSeconds: numOr(env.SESSION_TTL_SECONDS, 28800),
    cookieSecure,
    loginMaxFailed: numOr(env.LOGIN_MAX_FAILED, 5),
    loginLockoutSeconds: numOr(env.LOGIN_LOCKOUT_SECONDS, 60),
    devAuthBypass,

    migrateOnStart,
    startupSelftest: env.STARTUP_SELFTEST === undefined ? true : env.STARTUP_SELFTEST === 'true',
    seedAdminName: env.SEED_ADMIN_NAME ?? 'Admin',
    seedAdminPin,
    defaultAuditUser: env.DEFAULT_AUDIT_USER ?? 'system',

    backupEnabled: env.BACKUP_ENABLED === 'true',
    backupCron: env.BACKUP_CRON ?? '0 6,18 * * *',
    backupRetentionDays: numOr(env.BACKUP_RETENTION_DAYS, 30),
    trashRetentionDays: numOr(env.TRASH_RETENTION_DAYS, 30),

    logLevel: (env.LOG_LEVEL ?? (isProduction ? 'info' : 'debug')) as LogLevel,
    logFormat: (env.LOG_FORMAT ?? (isProduction ? 'json' : 'pretty')) as LogFormat,

    pdfEngine: resolvedPdfEngine,
    pdfEngineRequested,
    pdfChromiumPath,
    pdfArchiveDir,

    materialConsolidationEnabled,

    warnings,
    degraded,
  }

  return { ok: true, config }
}

/* ------------------------------------------------------------------ *
 * Redaktált összefoglaló (a szerver ezt naplózza induláskor)
 * ------------------------------------------------------------------ */

/** Helyi idő a konfigurált időzónában, 'YYYY-MM-DD HH:mm' alakban (a sv-SE ezt az alakot adja). */
export function localTimeIn(timezone: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(at)
    .slice(0, 16)
}

/**
 * Induláskor naplózott, REDAKTÁLT konfigurációs összefoglaló.
 * A titok soha nem kerül bele, csak a hossza és a forrása.
 */
export function configSummary(source: AppConfig = config): Record<string, string> {
  return {
    NODE_ENV: source.env,
    HOST: source.host,
    PORT: String(source.port),
    DATA_DIR: source.dataDir,
    DATABASE_FILE: `${source.databaseFile}${source.databaseIsNew ? ' (ÚJ, üres adatbázis jön létre)' : ''}`,
    BACKUP_DIR: source.backupDir,
    JWT_SECRET: `set (${source.jwtSecret.length} char, forrás: ${source.jwtSecretSource})`,
    CORS_ORIGIN: source.corsOrigins.join(', '),
    STATIC_DIR: source.staticDir ?? '(nincs statikus kiszolgálás)',
    PDF_ENGINE:
      source.pdfEngineRequested === source.pdfEngine
        ? `${source.pdfEngine}${source.pdfChromiumPath !== null ? ` (${source.pdfChromiumPath})` : ''}`
        : `${source.pdfEngineRequested} → ${source.pdfEngine}${source.pdfChromiumPath !== null ? ` (${source.pdfChromiumPath})` : ''}`,
    LOG: `${source.logLevel} / ${source.logFormat}`,
    BACKUP: source.backupEnabled ? `be, cron: ${source.backupCron}` : 'ki',
    TZ: `${source.timezone}, helyi idő: ${localTimeIn(source.timezone)}`,
    APP: `migrateOnStart=${source.migrateOnStart}, selftest=${source.startupSelftest}, devAuthBypass=${source.devAuthBypass}, materialConsolidation=${source.materialConsolidationEnabled}`,
  }
}

/* ------------------------------------------------------------------ *
 * 42. rés: DEV_AUTH_BYPASS ismétlődő emlékeztető
 * ------------------------------------------------------------------ */

/** A szövege a configé (ő a figyelmeztetés-üzenetek tulajdonosa), az IDŐZÍTÉST a szerver indítja. */
export const DEV_AUTH_BYPASS_WARNING =
  '[auth] FIGYELEM: DEV_AUTH_BYPASS bekapcsolva — minden kérés adminként fut'

/**
 * Elindítja a 30 másodpercenkénti DEV_AUTH_BYPASS-emlékeztetőt.
 * ponytail: ez a config nem tud pino-loggerről, és nem indíthat setIntervalt
 * import-mellékhatásként (ezt a fájlt a config.test.ts is közvetlenül importálja) —
 * ezért egy paraméterezhető, leállítható segédfüggvény, amit a szerver indulása
 * (buildApp / index.ts, később készül) hív meg a saját pino-loggerével, ha
 * config.devAuthBypass igaz. A visszaadott függvény leállítja az időzítőt (teszthez is jó).
 */
export function startDevAuthBypassWarnings(warn: (message: string) => void, intervalMs = 30_000): () => void {
  const timer = setInterval(() => warn(DEV_AUTH_BYPASS_WARNING), intervalMs)
  timer.unref?.()
  return () => clearInterval(timer)
}

/* ------------------------------------------------------------------ *
 * Betöltés a folyamat legelső lépéseként — fail-fast
 * ------------------------------------------------------------------ */

/** A gyökér `.env` betöltése a SAJÁT fájlhelyünkből (nem a cwd-ből). A valódi env erősebb. */
function loadRootEnvFile(): void {
  const envFile = path.join(repoRoot, '.env')
  if (!fs.existsSync(envFile)) return
  // A dotenv alapból NEM írja felül a már beállított process.env-értékeket —
  // pont ez kell: a valódi env (pl. Docker -e kapcsoló) mindig erősebb, mint a fájl.
  dotenv.config({ path: envFile })
}

function failFast(errors: string[]): never {
  const lines = [
    '',
    '[config] A környezeti beállítások érvénytelenek — a szerver NEM indul el.',
    '',
    ...errors.map((message, index) => `  ${index + 1}. ${message}`),
    '',
    `  Javítsd a repo gyökerében lévő .env fájlt (minta: ${path.join(repoRoot, '.env.example')}).`,
    '',
  ]
  process.stderr.write(`${lines.join('\n')}\n`)
  process.exit(1)
}

function initConfig(): AppConfig {
  loadRootEnvFile()
  const result = buildConfig(process.env)
  if (!result.ok) failFast(result.errors)
  // Az időzóna a folyamat egészére érvényes: a jelenléti dátumok és a cron is helyi idő szerintiek.
  process.env.TZ = result.config.timezone
  return result.config
}

// ponytail: a config.test.ts ezt a fájlt KÖZVETLENÜL, mock nélkül importálja (buildConfig +
// isValidCron miatt) — minden más tesztfájl a tervben vi.mock('../config.js', ...)-kal
// helyettesíti. Vitest alatt (process.env.VITEST) a modul-szintű inicializálás ezért
// kimarad: különben minden tesztfuttatás valódi data/ mappát és .jwt_secret fájlt hozna
// létre a valódi repo gyökerében — pont azt sértené, amit a feladat kifejezetten tilt
// ("a valódi repo adatait nem érinti"). Éles/dev indításkor (tsx, node) a VITEST
// környezeti változó nincs jelen, ott a normál fail-fast lefut.
export const config: AppConfig = process.env.VITEST ? (null as unknown as AppConfig) : initConfig()
