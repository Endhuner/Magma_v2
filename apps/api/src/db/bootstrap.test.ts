import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pino from 'pino'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const log = pino({ level: 'silent' })
let root: string

/** A valódi migrációs mappa — az integrációs tesztek EZT futtatják, nem fabrikáltat. */
const REAL_MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations')

/**
 * A config-mag által exportált objektum — a bootstrap CSAK ezeket olvassa.
 *
 * ELTÉRÉS a feladatfájl szó szerinti tesztjétől — ld. a fájl végi jegyzetet:
 *  - a mezőnév `env`, nem `nodeEnv` (00-dontesek.md 3. döntés)
 *  - nincs `jwtSecret` mező, és nincs `ensureJwtSecret` teszt-blokk sem
 *    (00-dontesek.md 4. döntés: a JWT-titkot a config oldja fel, nem a bootstrap)
 *
 * A `migrationsDir` mezőt az integrációs blokk tölti ki (a `seedAdmin`-teszteknek
 * nincs rá szükségük, azok saját kézzel írt `users` táblát használnak).
 */
const configMock = {
  env: 'test' as 'development' | 'test' | 'production',
  dataDir: '',
  databaseFile: '',
  backupDir: '',
  migrationsDir: '',
  migrateOnStart: true,
  startupSelftest: true,
  seedAdminName: 'Admin',
  seedAdminPin: null as string | null,
  devAuthBypass: false,
}

vi.mock('../config.js', () => ({ config: configMock }))

/** Megnyitja a temp DB-t, és felveszi a users táblát (a többit a migrációk hozzák). */
async function openTestDb(): Promise<void> {
  const { openDatabase, getSqlite } = await import('./connection.js')
  openDatabase(configMock.databaseFile, log)
  getSqlite().exec(
    "CREATE TABLE users (" +
      'id TEXT PRIMARY KEY, ' +
      'name TEXT NOT NULL, ' +
      "email TEXT NOT NULL DEFAULT '', " +
      "role TEXT NOT NULL DEFAULT 'operator', " +
      "notes TEXT NOT NULL DEFAULT '', " +
      'pin_hash TEXT, ' +
      'active INTEGER NOT NULL DEFAULT 1, ' +
      'last_login_at TEXT, ' +
      'session_epoch TEXT, ' +
      // 0013 — a drizzle insertje beleírja; e nélkül „no column named appearance".
      "appearance TEXT NOT NULL DEFAULT 'v4', " +
      "created_at TEXT NOT NULL DEFAULT '', " +
      "updated_at TEXT NOT NULL DEFAULT '')"
  )
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'pp-boot-'))
  configMock.env = 'test'
  configMock.dataDir = root
  configMock.databaseFile = path.join(root, 'produktivpro.sqlite')
  configMock.backupDir = path.join(root, 'backups')
  configMock.seedAdminPin = null
  configMock.devAuthBypass = false
})

afterEach(async () => {
  const { closeDatabase } = await import('./connection.js')
  closeDatabase()
  rmSync(root, { recursive: true, force: true })
})

describe('seedAdmin', () => {
  it('üres users táblánál létrehozza az első admint a megadott PIN-nel', async () => {
    configMock.seedAdminPin = '4321'
    await openTestDb()
    const { seedAdmin } = await import('./bootstrap.js')
    const { getSqlite } = await import('./connection.js')

    const result = seedAdmin(log, (pin) => `hash:${pin}`)

    expect(result.created).toBe(true)
    const row = getSqlite().prepare('SELECT role, pin_hash FROM users').get() as {
      role: string
      pin_hash: string
    }
    expect(row.role).toBe('admin')
    expect(row.pin_hash).toBe('hash:4321')
  })

  it('nem seedel, ha már van felhasználó', async () => {
    await openTestDb()
    const { getSqlite } = await import('./connection.js')
    getSqlite().prepare("INSERT INTO users (id, name, role) VALUES ('u1', 'Béla', 'operator')").run()
    const { seedAdmin } = await import('./bootstrap.js')

    expect(seedAdmin(log, () => 'hash').created).toBe(false)
  })

  it('érvénytelen PIN-formátumnál fail-fast, nem használhatatlan app', async () => {
    configMock.seedAdminPin = '12'
    await openTestDb()
    const { seedAdmin, StartupError } = await import('./bootstrap.js')

    expect(() => seedAdmin(log, () => 'hash')).toThrow(StartupError)
  })

  it('production-ben SEED_ADMIN_PIN nélkül fail-fast', async () => {
    configMock.env = 'production'
    await openTestDb()
    const { seedAdmin } = await import('./bootstrap.js')

    expect(() => seedAdmin(log, () => 'hash')).toThrow(/SEED_ADMIN_PIN/)
  })
})

describe('seedDevBypassUser', () => {
  it("valódi 'dev-admin' sort hoz létre, pin_hash NÉLKÜL (nem login-azonosító)", async () => {
    await openTestDb()
    const { seedDevBypassUser } = await import('./bootstrap.js')
    const { getSqlite } = await import('./connection.js')

    seedDevBypassUser(log)

    const row = getSqlite()
      .prepare("SELECT role, pin_hash AS pinHash FROM users WHERE id = 'dev-admin'")
      .get() as { role: string; pinHash: string | null } | undefined
    expect(row?.role).toBe('admin')
    expect(row?.pinHash).toBeNull()
  })

  it('idempotens: kétszer hívva sem duplikál', async () => {
    await openTestDb()
    const { seedDevBypassUser } = await import('./bootstrap.js')
    const { getSqlite } = await import('./connection.js')

    seedDevBypassUser(log)
    seedDevBypassUser(log)

    const count = getSqlite().prepare("SELECT count(*) AS n FROM users WHERE id = 'dev-admin'").get() as {
      n: number
    }
    expect(count.n).toBe(1)
  })
})

/**
 * A `bootstrap()` teljes hétlépéses sorrendét vizsgálja, VALÓDI ideiglenes
 * mappával és VALÓDI SQLite-tal — egyetlen lépés sincs mockolva, csak a
 * `config.js` modul (a fenti `configMock`-on keresztül, ugyanúgy, mint a
 * `seedAdmin`-teszteknél). A migráció a repó VALÓDI `migrations/` mappáját
 * futtatja, hogy a hét tábla ténylegesen létrejöjjön.
 */
describe('bootstrap() — integráció (valódi mappa, valódi SQLite)', () => {
  const sigCountBefore: Partial<Record<'SIGTERM' | 'SIGINT', number>> = {}

  beforeEach(() => {
    configMock.migrationsDir = REAL_MIGRATIONS_DIR
    configMock.seedAdminPin = '1234'
    // Sikeres bootstrap() a végén regisztrál egy SIGTERM/SIGINT kezelőt
    // (registerGracefulShutdown) — ezt a bootstrap() szándékosan nem adja
    // vissza (production-ben a folyamat életének végéig kell élnie, ezt a
    // teszt-kényelemért nem éri meg kitenni a nyilvános felületre). Itt
    // ezért közvetlenül a process-en számoljuk/takarítjuk, nehogy a
    // listenerek felhalmozódjanak a vizsgálatok között.
    sigCountBefore.SIGTERM = process.listenerCount('SIGTERM')
    sigCountBefore.SIGINT = process.listenerCount('SIGINT')
  })

  afterEach(() => {
    for (const sig of ['SIGTERM', 'SIGINT'] as const) {
      const before = sigCountBefore[sig] ?? 0
      for (const listener of process.listeners(sig).slice(before)) {
        process.removeListener(sig, listener as NodeJS.SignalsListener)
      }
    }
  })

  it('boldog út: friss adatmappán végigfut, migrál (mind a harminc tábla), pontosan egy admint seedel, az önteszt a valósággal egyezik', async () => {
    const { bootstrap } = await import('./bootstrap.js')
    const { getSqlite } = await import('./connection.js')

    const result = await bootstrap({ log, hashPin: (pin) => `hash:${pin}` })

    expect(result.migrations.ok).toBe(true)
    expect(result.migrations.applied).toEqual([
      '0000_vaz',
      '0001_torzsadat_termeles_sablonok',
      '0002_sablon_verziok',
      '0003_rendeles_allapotok',
      '0004_rendeles_datum_nyelvjaras',
      '0005_rendeles_db_doboz',
      '0006_jegy_vevo_pillanatkep',
      '0007_bizonylat_zar',
      '0008_bizonylat_felado',
      '0009_muszak_egyediseg',
      '0010_arlista_duplikatumok',
      '0011_muszak_feszek_es_munkamenet',
      '0012_rendeles_cimke_pillanatkep',
      '0013_megjelenes',
    ])
    expect(result.degraded).toEqual([])

    const sqlite = getSqlite()
    const tables = sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations'"
      )
      .all()
      .map((r) => (r as { name: string }).name)
      .sort()
    expect(tables).toEqual(
      [
        'app_settings',
        'attendance_punches',
        'audit_log',
        'customers',
        'delivery_notes',
        'document_sequences',
        'document_template_versions',
        'document_templates',
        'filled_forms',
        'inventory_items',
        'inventory_transactions',
        'leave_requests',
        'machine_maintenance',
        'machine_planning_assignments',
        'machine_planning_log',
        'machines',
        'materials',
        'messages',
        'orders',
        'price_lists',
        'product_datasheets',
        'production_defects',
        'production_logs',
        'production_shifts',
        'products',
        'quotes',
        'template_bindings',
        'tools',
        'trash',
        'users',
      ].sort()
    )

    // Az önteszt PONTOSAN azt mondja, amit az adatbázis ténylegesen mutat.
    expect(result.checks.db.ok).toBe(true)
    expect(result.checks.migrations.ok).toBe(true)
    expect(result.checks.admin.ok).toBe(true)
    expect(result.checks.admin.count).toBe(1)

    const admin = sqlite.prepare('SELECT role, pin_hash FROM users').get() as {
      role: string
      pin_hash: string
    }
    expect(admin.role).toBe('admin')
    expect(admin.pin_hash).toBe('hash:1234')

    // Friss, most létrejött adatbázisnál nincs mit menteni — még nem készült mentés.
    expect(readdirSync(configMock.backupDir).filter((f) => f.endsWith('.sqlite'))).toEqual([])
  })

  it('kétszer futtatva idempotens: a második hívás nem hoz létre második admint, és nem bukik el', async () => {
    const { bootstrap } = await import('./bootstrap.js')
    const { getSqlite } = await import('./connection.js')

    const first = await bootstrap({ log, hashPin: (pin) => `hash:${pin}` })
    const second = await bootstrap({ log, hashPin: (pin) => `hash:${pin}` })

    expect(first.checks.admin.count).toBe(1)
    expect(second.checks.admin.count).toBe(1)
    expect(second.migrations.pending).toEqual([])

    const count = getSqlite().prepare('SELECT count(*) AS n FROM users').get() as { n: number }
    expect(count.n).toBe(1)
  })

  it('nem írható adatmappa → beszédes StartupError, a bootstrap nem fut tovább', async () => {
    // A dataDir szülője egy LÉTEZŐ FÁJL, nem mappa — az mkdirSync ilyenkor
    // mindig elbukik, jogosultság-modelltől (pl. root alatt futó CI) függetlenül.
    const blocker = path.join(root, 'blokkolo-fajl')
    writeFileSync(blocker, 'nem mappa')
    configMock.dataDir = path.join(blocker, 'adatok')

    const { bootstrap, StartupError } = await import('./bootstrap.js')

    let caught: unknown
    try {
      await bootstrap({ log, hashPin: () => 'hash' })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(StartupError)
    expect((caught as Error).message).toMatch(/DATA_DIR/)
  })

  it('production-ben üres users tábla + hiányzó SEED_ADMIN_PIN → fail-fast a TELJES bootstrap()-on keresztül', async () => {
    configMock.env = 'production'
    configMock.seedAdminPin = null

    const { bootstrap, StartupError } = await import('./bootstrap.js')
    const { getSqlite } = await import('./connection.js')

    let caught: unknown
    try {
      await bootstrap({ log, hashPin: () => 'hash' })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(StartupError)
    expect((caught as Error).message).toMatch(/SEED_ADMIN_PIN/)

    // A migráció eddig lefutott (a sorrendben a seedAdmin csak utána bukik) —
    // ez pont a v3.5.1 hibája: a rendszer elindulna migrálva, de senki nem
    // tudna belépni. Itt a bootstrap() a teljes indulást megállítja.
    const count = getSqlite().prepare('SELECT count(*) AS n FROM users').get() as { n: number }
    expect(count.n).toBe(0)
  })

  it('a mentés a migráció ELŐTTI állapotot őrzi — a bizonyíték a mentés TARTALMÁBÓL jön, nem a hívási sorrendből', async () => {
    const { bootstrap } = await import('./bootstrap.js')
    const { getSqlite } = await import('./connection.js')

    // 1. "Élesben már fut" állapot: az EGYETLEN valódi migrációval egyszer
    // lefuttatjuk a bootstrapet — ez hozza létre a hét táblát és az admint.
    await bootstrap({ log, hashPin: (pin) => `hash:${pin}` })

    // 2. "Új verzió érkezik": egy MÁSODIK migrációs mappa, ami az elsőt
    // (a valódi 0000_vaz-t) változatlanul tartalmazza, plusz egy új, még
    // alkalmazatlan migrációt (oszlop hozzáadása a users táblához).
    const upgradeDir = path.join(root, 'migrations-v2')
    mkdirSync(path.join(upgradeDir, 'meta'), { recursive: true })
    writeFileSync(
      path.join(upgradeDir, '0000_vaz.sql'),
      readFileSync(path.join(REAL_MIGRATIONS_DIR, '0000_vaz.sql'), 'utf-8')
    )
    writeFileSync(path.join(upgradeDir, '0001_teszt_oszlop.sql'), 'ALTER TABLE `users` ADD `proba` text;')
    writeFileSync(
      path.join(upgradeDir, 'meta', '_journal.json'),
      JSON.stringify({
        version: '7',
        dialect: 'sqlite',
        entries: [
          { idx: 0, version: '6', when: 1_700_000_000_000, tag: '0000_vaz', breakpoints: true },
          { idx: 1, version: '6', when: 1_700_000_000_001, tag: '0001_teszt_oszlop', breakpoints: true },
        ],
      })
    )
    configMock.migrationsDir = upgradeDir

    const result = await bootstrap({ log, hashPin: (pin) => `hash:${pin}` })

    expect(result.migrations.applied).toEqual([
      '0000_vaz',
      '0001_torzsadat_termeles_sablonok',
      '0002_sablon_verziok',
      '0003_rendeles_allapotok',
      '0004_rendeles_datum_nyelvjaras',
      '0005_rendeles_db_doboz',
      '0006_jegy_vevo_pillanatkep',
      '0007_bizonylat_zar',
      '0008_bizonylat_felado',
      '0009_muszak_egyediseg',
      '0010_arlista_duplikatumok',
      '0011_muszak_feszek_es_munkamenet',
      '0012_rendeles_cimke_pillanatkep',
      '0013_megjelenes',
      '0001_teszt_oszlop',
    ])

    // Pontosan egy mentés készült — a MÁSODIK bootstrap-hívás pending
    // migrációja előtt (az elsőnél még nem volt mit menteni).
    const backups = readdirSync(configMock.backupDir).filter((f) => f.endsWith('.sqlite'))
    expect(backups).toHaveLength(1)

    const backupFile = path.join(configMock.backupDir, backups[0]!)
    const backupDb = new Database(backupFile, { readonly: true })
    try {
      const backupColumns = backupDb.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>
      expect(backupColumns.map((c) => c.name)).not.toContain('proba')

      const backupAdmin = backupDb.prepare("SELECT count(*) AS n FROM users WHERE role = 'admin'").get() as {
        n: number
      }
      expect(backupAdmin.n).toBe(1)
    } finally {
      backupDb.close()
    }

    // Az ÉLŐ adatbázis viszont MÁR a migráció UTÁNI állapotot mutatja.
    const liveColumns = getSqlite().prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>
    expect(liveColumns.map((c) => c.name)).toContain('proba')
  })

  it('nem menthető BACKUP_DIR + függő migráció → az indulás MEGÁLL, a séma érintetlen marad', async () => {
    const { bootstrap } = await import('./bootstrap.js')
    const { getSqlite } = await import('./connection.js')

    await bootstrap({ log, hashPin: (pin) => `hash:${pin}` })

    // Ugyanaz a "új verzió érkezik" helyzet, mint fent — csak a mentési mappa
    // helyén FÁJL áll, tehát a mentés biztosan elszáll.
    const upgradeDir = path.join(root, 'migrations-v2')
    mkdirSync(path.join(upgradeDir, 'meta'), { recursive: true })
    writeFileSync(
      path.join(upgradeDir, '0000_vaz.sql'),
      readFileSync(path.join(REAL_MIGRATIONS_DIR, '0000_vaz.sql'), 'utf-8')
    )
    writeFileSync(path.join(upgradeDir, '0001_teszt_oszlop.sql'), 'ALTER TABLE `users` ADD `proba` text;')
    writeFileSync(
      path.join(upgradeDir, 'meta', '_journal.json'),
      JSON.stringify({
        version: '7',
        dialect: 'sqlite',
        entries: [
          { idx: 0, version: '6', when: 1_700_000_000_000, tag: '0000_vaz', breakpoints: true },
          { idx: 1, version: '6', when: 1_700_000_000_001, tag: '0001_teszt_oszlop', breakpoints: true },
        ],
      })
    )
    configMock.migrationsDir = upgradeDir
    const mentesHelyettFajl = path.join(root, 'mentesek-fajl')
    writeFileSync(mentesHelyettFajl, 'ez nem mappa', 'utf-8')
    configMock.backupDir = mentesHelyettFajl

    // Az üzenet mondja meg az üzemeltetőnek, mit tegyen — ez megy a stderr-re.
    await expect(bootstrap({ log, hashPin: (pin) => `hash:${pin}` })).rejects.toThrow(
      /a migráció ELŐTTI mentés nem sikerült/
    )

    const columns = getSqlite().prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>
    expect(columns.map((c) => c.name)).not.toContain('proba')
  })
})

/**
 * DEV_AUTH_BYPASS a teljes `bootstrap()`-on át — a SORREND a lényeg: a
 * `seedDevBypassUser`-nek a `seedAdmin` UTÁN kell futnia. Ha felcserélődne,
 * a `users` tábla már nem volna üres a `seedAdmin` hívásakor, az NÉMÁN
 * kihagyná az első, PIN-nel belépni tudó admin létrehozását — a lenti első
 * teszt `realAdmin` kereséssel pont ezt buktatná le.
 */
describe('bootstrap() — DEV_AUTH_BYPASS integráció', () => {
  beforeEach(() => {
    configMock.migrationsDir = REAL_MIGRATIONS_DIR
    configMock.seedAdminPin = '1234'
    configMock.devAuthBypass = true
  })

  it('VALÓDI admin (pin_hash-sel) ÉS a dev-admin sor is létrejön — ebben a sorrendben', async () => {
    const { bootstrap } = await import('./bootstrap.js')
    const { getSqlite } = await import('./connection.js')

    await bootstrap({ log, hashPin: (pin) => `hash:${pin}` })

    const rows = getSqlite()
      .prepare('SELECT id, role, pin_hash AS pinHash FROM users')
      .all() as Array<{ id: string; role: string; pinHash: string | null }>

    // KÉT sor: a valódi (PIN-nel belépni tudó) admin ÉS a dev-bypass fantomja.
    expect(rows).toHaveLength(2)

    const realAdmin = rows.find((r) => r.pinHash !== null)
    expect(realAdmin).toBeDefined()
    expect(realAdmin?.role).toBe('admin')
    expect(realAdmin?.pinHash).toBe('hash:1234')

    const devUser = rows.find((r) => r.id === 'dev-admin')
    expect(devUser).toBeDefined()
    expect(devUser?.role).toBe('admin')
    expect(devUser?.pinHash).toBeNull()
  })

  it('DEV_AUTH_BYPASS=false mellett NEM jön létre dev-admin sor', async () => {
    configMock.devAuthBypass = false
    const { bootstrap } = await import('./bootstrap.js')
    const { getSqlite } = await import('./connection.js')

    await bootstrap({ log, hashPin: (pin) => `hash:${pin}` })

    const devUser = getSqlite().prepare("SELECT id FROM users WHERE id = 'dev-admin'").get()
    expect(devUser).toBeUndefined()
  })

  it('kétszer futtatva idempotens: nem hoz létre második dev-admin sort', async () => {
    const { bootstrap } = await import('./bootstrap.js')
    const { getSqlite } = await import('./connection.js')

    await bootstrap({ log, hashPin: (pin) => `hash:${pin}` })
    await bootstrap({ log, hashPin: (pin) => `hash:${pin}` })

    const count = getSqlite().prepare("SELECT count(*) AS n FROM users WHERE id = 'dev-admin'").get() as {
      n: number
    }
    expect(count.n).toBe(1)
  })
})

/**
 * A feladatfájl (task-10.md) szó szerinti tesztje tartalmazott egy
 * `describe('ensureJwtSecret', ...)` blokkot is, ami a bootstrap.ts saját,
 * fájlba mentő JWT-titok-feloldását várta el (config.jwtSecret = null-lal
 * indítva). Ez a `docs/superpowers/plans/blocks/db-migracio/apps/api/src/db/
 * bootstrap.ts` referencia egy KORÁBBI tervezési körből származik, amit a
 * 00-dontesek.md 4. döntése azóta felülbírált: a JWT-titkot a config oldja
 * fel (apps/api/src/config.ts `resolveJwtSecret`, már megvalósítva és
 * tesztelve), a bootstrap csak a kész `config.jwtSecret`-et használná — ha
 * egyáltalán használná, de a mostani bootstrap.ts-nek nincs is rá szüksége.
 * A blocks/ alatti kód szándékosan referencia, nem forrás (ld. 00-dontesek.md
 * bevezetője: "a blocks/ referencia-kódot ezekkel [döntésekkel] kell
 * összeegyeztetni, mielőtt bármelyik fájl a repóba kerül") — ezért itt NEM
 * másoltam be az `ensureJwtSecret`-et és a hozzá tartozó tesztet: az a
 * config-mag felelőssége, amit a config.test.ts már lefed.
 */
