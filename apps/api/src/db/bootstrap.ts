/**
 * Indulási sorrend EGY helyen.
 *
 * Ez váltja ki a v3 `deploy/unraid/startup.sh`-ját: ott a volume-ellenőrzés,
 * a mentés és a migráció shell-szkriptben élt, ezért az `apps/api/src/index.ts`
 * NEM futtatott migrációt — lokálisan a szerver elindult, de minden lekérdezés
 * hiányzó táblára futott. Mostantól dev-ben és éles kiszolgálón UGYANEZ a kód fut.
 *
 * Sorrend: adatmappa-ellenőrzés → mentés → migráció → első admin → önteszt.
 *
 * MEGJEGYZÉS a JWT-titokról (00-dontesek.md 4. döntés): azt NEM itt oldjuk
 * fel — a config.ts dolga (`resolveJwtSecret`, a config importjának
 * mellékhatásaként fut le). A bootstrap ezért `config.jwtSecret`-et sem
 * olvassa: a titkot közvetlenül az auth-plugin veszi a configból.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import type { Logger } from 'pino'
import { config } from '../config.js'
import { withBusyRetry } from '../lib/errors.js'
import { DEV_USER } from '../lib/authGuards.js'
import { getDb, getSqlite, openDatabase, quickCheck, registerGracefulShutdown } from './connection.js'
import { inspectMigrations, runMigrations, type MigrationStatus } from './migrate.js'
import { users } from './schema.js'

/** Indulást blokkoló hiba — a hívó kiírja az üzenetet és `exit 1`-gyel kilép. */
export class StartupError extends Error {
  readonly code = 'PRECONDITION' as const
  constructor(message: string) {
    super(message)
    this.name = 'StartupError'
  }
}

export interface SelfTestChecks {
  db: { ok: boolean; file: string; quickCheck: string }
  migrations: {
    ok: boolean
    applied: number
    pending: string[]
    orphanFiles: string[]
    missingFiles: string[]
  }
  admin: { ok: boolean; count: number }
  dataDir: { ok: boolean; path: string; writable: boolean }
  backupDir: { ok: boolean; path: string; writable: boolean; reason?: string }
}

export interface BootstrapOptions {
  log: Logger
  /**
   * PIN-hashelés (bcrypt) — az auth-mag adja, hogy a seedelt admin PIN-je
   * ugyanazzal az algoritmussal készüljön, amivel a belépés ellenőriz.
   * SZÁNDÉKOS: a bootstrap NEM importálja a `passwords.ts`-t, mert az
   * `auth-pin` mag semmilyen db-modult nem importál — a paraméterátadás
   * kerüli el a kört.
   */
  hashPin: (pin: string) => string
  /** Leállításkor lefutó teendő, pl. `() => app?.close()`. */
  onShutdown?: () => void | Promise<void>
}

export interface BootstrapResult {
  migrations: MigrationStatus
  checks: SelfTestChecks
  /** Nem blokkoló hiányosságok — ezektől a `/api/v1/ready` 'degraded'. */
  degraded: string[]
}

/** Létrehozza a mappát, és tényleges írással ellenőrzi, hogy írható-e. */
function testWritable(dir: string): { writable: boolean; reason?: string } {
  try {
    mkdirSync(dir, { recursive: true })
    const probe = path.join(dir, `.write_test_${randomBytes(4).toString('hex')}`)
    writeFileSync(probe, 'ok')
    rmSync(probe, { force: true })
    return { writable: true }
  } catch (err) {
    return { writable: false, reason: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Első admin létrehozása — KIZÁRÓLAG üres `users` tábla mellett.
 * A v3-ban friss adatbázison senki nem tudott belépni, és ez csak WARN volt.
 */
export function seedAdmin(
  log: Logger,
  hashPin: (pin: string) => string
): { created: boolean; count: number } {
  const db = getDb()
  const [row] = db.select({ n: sql<number>`count(*)` }).from(users).all()
  const count = Number(row?.n ?? 0)
  if (count > 0) return { created: false, count }

  const isProd = config.env === 'production'
  // A config.seedAdminPin már véglegesen feloldott (config.ts:675, `string | null`,
  // sosem `undefined`) — a korábbi `?? (isProd ? null : '1234')` ugyanazt a tényt
  // ismételte meg egy második helyen, itt egyszerűen átvesszük.
  const pin = config.seedAdminPin
  if (!pin) {
    throw new StartupError(
      '[bootstrap] üres adatbázis és nincs SEED_ADMIN_PIN. ' +
        'Adj meg egy 4-8 jegyű PIN-t az első belépéshez.'
    )
  }
  // ponytail: a valódi indulási úton (config.ts Zod-sémája) ez már kizárt eset —
  // SZÁNDÉKOSAN megtartva védőhálónak, mert a seedAdmin() önmagában is exportált,
  // hívható a config.js Zod-validációja NÉLKÜL (lásd bootstrap.test.ts, ami
  // közvetlenül konfig-mockkal hívja) — ott ez az egyetlen dolog, ami elkapja.
  if (!/^[0-9]{4,8}$/.test(pin)) {
    throw new StartupError(
      `[bootstrap] a SEED_ADMIN_PIN érvénytelen (${pin.length} karakter) — 4-8 számjegy szükséges`
    )
  }
  if (!isProd && pin === '1234') {
    log.warn('[bootstrap] FIGYELEM: fejlesztői admin PIN=1234 — production-ben ez tiltott')
  }

  const now = new Date().toISOString()
  withBusyRetry(() =>
    db
      .insert(users)
      .values({
        id: randomUUID(),
        name: config.seedAdminName,
        email: '',
        role: 'admin',
        notes: 'Bootstrap admin — az első belépés után cseréld a PIN-t!',
        pinHash: hashPin(pin),
        active: true,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .run(),
  )

  log.info(`[bootstrap] első admin létrehozva: ${config.seedAdminName}`)
  return { created: true, count: 1 }
}

/**
 * DEV_AUTH_BYPASS: az `authGuards.ts` `dev-admin` felhasználója valódi sorra
 * mutasson a `users` táblában — különben az első mutáló írás az `audit_log`
 * (és a lomtár `trash.deleted_by`) idegenkulcs-ellenőrzésén bukik, mert
 * `foreign_keys = ON` mellett a hivatkozott szülősor nem létezik.
 *
 * SORREND: ez a hívó (`bootstrap()`) MINDIG a `seedAdmin()` UTÁN hívja. Ha
 * fordítva történne, a `users` tábla már nem volna üres, amikor a
 * `seedAdmin` lefut — az NÉMÁN kihagyná az első, PIN-nel belépni tudó admin
 * létrehozását. A rendszer elindulna, a dev-bypass működne, de PIN-es
 * belépés soha nem lenne lehetséges egy friss adatmappán.
 *
 * `pinHash: null` — ez a sor NEM login-azonosító, kizárólag az idegenkulcs
 * célpontja. Idempotens (`onConflictDoNothing`): újraindításkor, meglévő
 * adatbázison sem hoz létre második sort.
 */
export function seedDevBypassUser(log: Logger): void {
  const now = new Date().toISOString()
  const result = getDb()
    .insert(users)
    .values({
      id: DEV_USER.id,
      name: DEV_USER.name,
      role: DEV_USER.role,
      notes: 'DEV_AUTH_BYPASS automatikus felhasználója — csak az audit-napló idegenkulcsához kell, PIN-nel nem lehet vele belépni.',
      pinHash: null,
      active: true,
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .run()
  if (result.changes > 0) {
    log.warn(`[bootstrap] DEV_AUTH_BYPASS felhasználó létrehozva: '${DEV_USER.id}' — csak fejlesztéshez!`)
  }
}

/**
 * Induláskori önteszt. Ugyanezt hívja a `GET /api/v1/ready` és a
 * `npm run doctor` is — így semmi nem marad csak az indulási logban.
 */
export function runSelfTest(): SelfTestChecks {
  const sqlite = getSqlite()
  const db = getDb()

  const integrity = quickCheck(sqlite)
  const migrations = inspectMigrations(sqlite)
  const [adminRow] = db
    .select({ n: sql<number>`count(*)` })
    .from(users)
    .where(sql`${users.role} = 'admin' AND ${users.active} = 1`)
    .all()
  const adminCount = Number(adminRow?.n ?? 0)
  const dataDir = testWritable(config.dataDir)
  const backupDir = testWritable(config.backupDir)

  return {
    db: { ok: integrity === 'ok', file: sqlite.name, quickCheck: integrity },
    migrations: {
      ok: migrations.ok,
      applied: migrations.applied.length,
      pending: migrations.pending,
      orphanFiles: migrations.orphanFiles,
      missingFiles: migrations.missingFiles,
    },
    admin: { ok: adminCount > 0, count: adminCount },
    dataDir: { ok: dataDir.writable, path: config.dataDir, writable: dataDir.writable },
    backupDir: {
      ok: backupDir.writable,
      path: config.backupDir,
      writable: backupDir.writable,
      reason: backupDir.reason,
    },
  }
}

/** A teljes indulási sorrend. Bukásnál `StartupError` — a hívó `exit 1`-gyel áll le. */
export async function bootstrap(opts: BootstrapOptions): Promise<BootstrapResult> {
  const { log, hashPin } = opts
  const degraded: string[] = []

  // 1. Adatmappa — fail-fast, mert enélkül semmi nem perzisztál.
  const dataDir = testWritable(config.dataDir)
  if (!dataDir.writable) {
    throw new StartupError(
      `[config] DATA_DIR nem írható: ${config.dataDir} (${dataDir.reason}) — javítsd a jogokat vagy adj meg másikat`
    )
  }
  log.info(`[config] DATA_DIR=${config.dataDir} (írható)`)

  // A mentési mappa hiánya önmagában NEM indulási feltétel (üres adatbázison
  // nincs mit menteni) — de ha van FÜGGŐ migráció, a runMigrations megállítja
  // az indulást, mert a 0003 óta a migrációk tábla-újraépítést is végeznek.
  const backupDir = testWritable(config.backupDir)
  if (!backupDir.writable) {
    degraded.push(`BACKUP_DIR nem írható: ${config.backupDir}`)
    log.warn(`[backup] a mentési mappa nem írható: ${config.backupDir} (${backupDir.reason})`)
  }

  // 2. Adatbázis megnyitása (fejléc-ellenőrzés + pragmák).
  log.info(`[config] DB=${config.databaseFile}`)
  openDatabase(config.databaseFile, log)
  const sqlite = getSqlite()

  // 3. Integritás a migráció ELŐTT.
  const integrity = quickCheck(sqlite)
  if (integrity !== 'ok') {
    throw new StartupError(
      `[db] a PRAGMA quick_check hibát jelez: ${integrity} — állíts vissza egy mentést a ${config.backupDir} mappából`
    )
  }

  // 4. Mentés + migráció (a mentés a runMigrations belsejében fut, a
  // pending migrációk futtatása ELŐTT — lásd migrate.ts).
  //
  // A mentési mappát AKKOR IS átadjuk, ha az írhatósági próba elbukott: a
  // döntést egyedül a runMigrations hozza meg, ott van együtt a két tény
  // (van-e mit menteni, van-e mit migrálni). A korábbi `undefined` némán
  // kihagyta a mentést, és a migráció mentés nélkül futott le.
  let migrations: MigrationStatus
  if (config.migrateOnStart) {
    migrations = await runMigrations({
      sqlite,
      log,
      backupDir: config.backupDir,
    })
  } else {
    migrations = inspectMigrations(sqlite)
    if (migrations.orphanFiles.length > 0 || migrations.missingFiles.length > 0) {
      throw new StartupError(
        `[migrate] séma-drift (árva: ${migrations.orphanFiles.join(', ') || '—'}, ` +
          `hiányzó: ${migrations.missingFiles.join(', ') || '—'}) — ezt a MIGRATE_ON_START=false sem hidalja át`
      )
    }
    if (migrations.pending.length > 0) {
      degraded.push(`${migrations.pending.length} alkalmazatlan migráció`)
      log.warn(
        `[migrate] KIHAGYVA (MIGRATE_ON_START=false) — ${migrations.pending.length} alkalmazatlan migráció van: ${migrations.pending.join(', ')}`
      )
    }
  }

  // 5. Első admin.
  const admin = seedAdmin(log, hashPin)
  if (!admin.created && admin.count > 0) {
    log.debug(`[bootstrap] ${admin.count} felhasználó van, admin-seedelés kihagyva`)
  }

  // 5b. DEV_AUTH_BYPASS fantom-felhasználója — KIZÁRÓLAG a valódi admin UTÁN
  // (ld. `seedDevBypassUser` fejléce: a sorrend felcserélése néma
  // admin-kihagyást okozna). Production-ben `config.devAuthBypass` már a
  // config.ts Zod-sémája miatt sem lehet igaz, ide tehát nem juthat el.
  if (config.devAuthBypass) seedDevBypassUser(log)

  // 6. Önteszt.
  const checks = runSelfTest()
  if (config.startupSelftest) {
    if (!checks.db.ok) {
      throw new StartupError(`[selftest] az adatbázis quick_check hibát ad: ${checks.db.quickCheck}`)
    }
    if (!checks.migrations.ok && config.migrateOnStart) {
      throw new StartupError(
        `[selftest] migrációs drift az indulás után: pending=${checks.migrations.pending.join(', ') || '—'}, ` +
          `árva=${checks.migrations.orphanFiles.join(', ') || '—'}, hiányzó=${checks.migrations.missingFiles.join(', ') || '—'}`
      )
    }
    if (!checks.admin.ok) {
      degraded.push('nincs aktív admin felhasználó')
      log.warn('[selftest] nincs aktív admin felhasználó — a rendszerbe senki nem tud belépni')
    }
  } else {
    log.warn('[selftest] KIHAGYVA (STARTUP_SELFTEST=false)')
  }

  // 7. Szabályos leállás — SIGTERM/SIGINT-re WAL-checkpoint + zárás.
  registerGracefulShutdown(log, opts.onShutdown)

  return { migrations, checks, degraded }
}
