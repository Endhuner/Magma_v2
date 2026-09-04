/**
 * A `main()` valóban elindítja-e a két háttérfolyamatot.
 *
 * Ez a rendszerben a negyedik olyan eset volt, amikor egy megírt és tesztelt
 * funkció (`startBackupScheduler`, `startTrashCleanup`) SENKI által nincs
 * meghívva — a `backupScheduler.test.ts` és a `trashService.test.ts` a
 * FÜGGVÉNYEKET teszteli, nem azt, hogy a belépőpont ténylegesen hívja őket.
 * Enélkül a teszt a bekötés nélkül is zöld maradna.
 *
 * A `config.js`-t és a `db/bootstrap.js`-t mockoljuk (valódi DB nélkül fut
 * a teszt — ld. `health.test.ts`/`bootstrap.test.ts` ugyanezt a mintát), a
 * `lib/backupScheduler.js` viszont VALÓDI: a `nextBackupRunAt()` tényleges
 * jövőbeli időpontja bizonyítja, hogy az ütemező ténylegesen elindult, nem
 * csak egy mock hívást regisztráltunk.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'

const configMock = {
  env: 'test' as const,
  isProduction: false,
  isTest: true,
  repoRoot: '/tmp',
  dataDir: '/tmp/pp-index-test',
  databaseFile: '/tmp/pp-index-test/produktivpro.sqlite',
  migrationsDir: '/tmp/pp-index-test/migrations',
  backupDir: '/tmp/pp-index-test/backups',
  databaseIsNew: false,
  timezone: 'Europe/Budapest',
  host: '127.0.0.1',
  port: 0, // 0 = az OS ad egy szabad portot — nincs ütközés párhuzamos tesztfutásnál.
  corsOrigins: [] as readonly string[],
  staticDir: null as string | null,
  maxBodyBytes: 1_048_576,
  jwtSecret: 'a'.repeat(64),
  jwtSecretSource: 'env' as const,
  sessionTtlSeconds: 3600,
  cookieSecure: false,
  loginMaxFailed: 5,
  loginLockoutSeconds: 60,
  devAuthBypass: false,
  migrateOnStart: false,
  startupSelftest: false,
  seedAdminName: 'Admin',
  seedAdminPin: null as string | null,
  defaultAuditUser: 'system',
  backupEnabled: true,
  backupCron: '0 6,18 * * *',
  backupRetentionDays: 30,
  trashRetentionDays: 30,
  logLevel: 'silent' as const,
  logFormat: 'json' as const,
  pdfEngine: 'off' as const,
  pdfEngineRequested: 'off' as const,
  pdfChromiumPath: null as string | null,
  pdfArchiveDir: null as string | null,
  materialConsolidationEnabled: false,
  warnings: [] as readonly string[],
  degraded: {} as Readonly<Record<string, string>>,
}

vi.mock('./config.js', () => ({
  config: configMock,
  startDevAuthBypassWarnings: vi.fn(),
  localTimeIn: (_zone: string, at: Date) => at.toISOString().slice(0, 16),
}))

// A bootstrap (adatmappa, migráció, önteszt) valódi DB-t igényelne — ez a
// teszt kizárólag azt vizsgálja, hogy a `main()` a bootstrap UTÁN elindítja-e
// a két háttérfolyamatot, ezért a bootstrap maga néma no-op.
vi.mock('./db/bootstrap.js', () => ({
  bootstrap: vi.fn(async () => ({
    migrations: { ok: true, applied: [], pending: [], orphanFiles: [], missingFiles: [] },
    checks: {
      db: { ok: true, file: '', quickCheck: 'ok' },
      migrations: { ok: true, applied: 0, pending: [], orphanFiles: [], missingFiles: [] },
      admin: { ok: true, count: 1 },
      dataDir: { ok: true, path: '', writable: true },
      backupDir: { ok: true, path: '', writable: true },
    },
    degraded: [],
  })),
  runSelfTest: vi.fn(),
}))

const trashCleanupCalls: unknown[] = []
const fakeTrashTimers: NodeJS.Timeout[] = []

// Csak a `startTrashCleanup`-ot cseréljük mockra (a `getSqlite()` valódi DB
// nélkül dobna) — a többi export (`registerTrashable` stb.) a crudFactory-nak
// kell a route-regisztráció közben, azoknak elég egy no-op.
vi.mock('./lib/trashService.js', () => ({
  registerTrashable: vi.fn(),
  registerTrashHooks: vi.fn(),
  moveToTrash: vi.fn(),
  listTrash: vi.fn(),
  restoreFromTrash: vi.fn(),
  purgeTrashItem: vi.fn(),
  startTrashCleanup: vi.fn((...args: unknown[]) => {
    trashCleanupCalls.push(args)
    const t = setInterval(() => {}, 24 * 60 * 60 * 1000)
    t.unref()
    fakeTrashTimers.push(t)
    return t
  }),
}))

const { nextBackupRunAt, stopBackupScheduler } = await import('./lib/backupScheduler.js')
const { main } = await import('./index.js')

let app: FastifyInstance | undefined

afterEach(async () => {
  stopBackupScheduler()
  for (const t of fakeTrashTimers.splice(0)) clearInterval(t)
  trashCleanupCalls.length = 0
  await app?.close()
  app = undefined
})

describe('main()', () => {
  it('a bootstrap és a buildApp után ténylegesen elindítja a mentés-ütemezőt és a lomtár-takarítót', async () => {
    app = await main()

    // Mentés-ütemező: VALÓDI modul — a következő futás tényleg ki van számolva.
    const next = nextBackupRunAt()
    expect(next).not.toBeNull()
    expect(next!.getTime()).toBeGreaterThan(Date.now())

    // Lomtár-takarító: a mock hívva lett — a bekötés nélkül ez 0 maradna.
    expect(trashCleanupCalls.length).toBe(1)
  })
})
