import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pino from 'pino'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const log = pino({ level: 'silent' })
let root: string

/**
 * A config-mag által exportált objektum — a bootstrap CSAK ezeket olvassa.
 *
 * ELTÉRÉS a feladatfájl szó szerinti tesztjétől — ld. a fájl végi jegyzetet:
 *  - a mezőnév `env`, nem `nodeEnv` (00-dontesek.md 3. döntés)
 *  - nincs `jwtSecret` mező, és nincs `ensureJwtSecret` teszt-blokk sem
 *    (00-dontesek.md 4. döntés: a JWT-titkot a config oldja fel, nem a bootstrap)
 */
const configMock = {
  env: 'test' as 'development' | 'test' | 'production',
  dataDir: '',
  databaseFile: '',
  backupDir: '',
  migrateOnStart: true,
  startupSelftest: true,
  seedAdminName: 'Admin',
  seedAdminPin: null as string | null,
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
