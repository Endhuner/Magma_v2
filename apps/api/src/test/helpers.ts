/**
 * Teszt-segédek a CRUD-gyár HTTP-szintű teszteihez.
 *
 * SZABÁLY: valódi Fastify-instance, valódi (eldobható tmp) SQLite-tal, a
 * TÉNYLEGES migrációkkal — semelyik szolgáltatásréteg (audit, lomtár,
 * konkurencia, SSE) nincs mockolva, mert épp ezek összekötését méri a teszt.
 *
 * A `config` singleton Vitest alatt `null` (ld. `config.ts` záró megjegyzése:
 * a modul-szintű inicializálás VITEST alatt kimarad, hogy a tesztfutás ne
 * érintse a valódi repo `data/` mappáját). Amit ez a teszt-út ténylegesen
 * használ a configból — `authGuards.ts` (`devAuthBypass`), `auditService.ts`
 * (`defaultAuditUser`), valamint a pdf-út (`pdfEngine`, `pdfChromiumPath`,
 * `pdfArchiveDir`, `degraded`) —, azt itt mockoljuk; minden más hívó
 * (authPlugin, lockout, staticSpa, bootstrap) ezen az úton nem fut le.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyInstance } from 'fastify'
import pino from 'pino'
import { vi } from 'vitest'

vi.mock('../config.js', () => ({
  config: {
    // Nincs valódi bejelentkezés a teszt-úton — a gyár minden hívása admin
    // munkamenettel fut, hogy a szerep-védett végpontok (audit-log, trash) is
    // elérhetők legyenek JWT nélkül.
    devAuthBypass: true,
    defaultAuditUser: 'rendszer',
    // A pdf-route-hoz (pdfEntity.test.ts): a motor „elérhető", de a
    // puppeteer-core-t az érintett tesztfájl mockolja — valódi Chromium nem fut.
    pdfEngine: 'chromium',
    pdfChromiumPath: '/hamis/chromium',
    pdfArchiveDir: null,
    degraded: {},
  },
}))

const { closeDatabase, openDatabase } = await import('../db/connection.js')
const { runMigrations } = await import('../db/migrate.js')
const { seedDevBypassUser } = await import('../db/bootstrap.js')
const { registerErrorHandler, apiNotFoundHandler } = await import('../lib/errorHandler.js')
const { genReqId, registerRequestContext } = await import('../lib/requestContext.js')
const { customersRoutes } = await import('../routes/customers.js')
const { productsRoutes } = await import('../routes/products.js')
const { ordersRoutes } = await import('../routes/orders.js')
const { templatesRoutes } = await import('../routes/templates.js')
const { auditLogRoutes } = await import('../routes/auditLog.js')
const { trashRoutes } = await import('../routes/trash.js')
const { pdfRoutes } = await import('../routes/pdf.js')
const { attendanceRoutes } = await import('../routes/attendance.js')
const { attendancePunchRoutes } = await import('../routes/attendancePunch.js')
const { attendanceExportRoutes } = await import('../routes/attendanceExport.js')
const { leaveRoutes } = await import('../routes/leave.js')
const { settingsRoutes } = await import('../routes/settings.js')
const { usersRoutes } = await import('../routes/users.js')

const here = path.dirname(fileURLToPath(import.meta.url))
/** A valódi migrációs mappa — nem `config.migrationsDir` (ld. a fejléc-megjegyzést). */
const migrationsDir = path.resolve(here, '../db/migrations')

/** Néma logger: a tesztfutás kimenete ne teljen meg induláskori naplósorokkal. */
const silentLog = pino({ level: 'silent' })

/**
 * Friss, eldobható Fastify-instance, saját tmp SQLite-fájllal, lefuttatott
 * migrációkkal és a CRUD-gyár három hívójával regisztrálva.
 *
 * A `connection.ts` folyamat-szintű egyetlen kapcsolatot tart — ezért minden
 * hívás előbb lezárja az előző teszt adatbázisát, mielőtt megnyitná a sajátját.
 */
export async function buildTestApp(): Promise<FastifyInstance> {
  closeDatabase()
  const dir = mkdtempSync(path.join(tmpdir(), 'pp-crud-teszt-'))
  const { sqlite } = openDatabase(path.join(dir, 'teszt.sqlite'), silentLog)
  await runMigrations({ sqlite, log: silentLog, dir: migrationsDir })

  // A `bootstrap.ts` `seedDevBypassUser`-je hozza létre a `authGuards.ts`
  // DEV_USER-jének (`id: 'dev-admin'`) megfelelő VALÓDI sort — ugyanazt a
  // függvényt, amit egy éles DEV_AUTH_BYPASS-szal indított szerver a
  // `bootstrap()`-ban hívna. Enélkül az `audit_log.user_id` és a
  // `trash.deleted_by` idegenkulcsa (`foreign_keys = ON`) az első
  // mutációnál elbukna. Közvetlen hívás kell, mert ez a teszt-út nem fut
  // végig a teljes `bootstrap()`-on (ld. a fájl fejlécét).
  seedDevBypassUser(silentLog)

  const app = Fastify({ genReqId, logger: false })
  registerErrorHandler(app)
  app.setNotFoundHandler(apiNotFoundHandler)
  registerRequestContext(app)

  await app.register(
    async (api) => {
      await api.register(customersRoutes)
      await api.register(productsRoutes)
      await api.register(ordersRoutes)
      await api.register(templatesRoutes)
      await api.register(auditLogRoutes)
      await api.register(trashRoutes)
      await api.register(pdfRoutes)
      await api.register(attendanceRoutes)
      await api.register(attendancePunchRoutes)
      await api.register(attendanceExportRoutes)
      await api.register(leaveRoutes)
      await api.register(settingsRoutes)
      await api.register(usersRoutes)
    },
    { prefix: '/api/v1' },
  )

  await app.ready()
  return app
}

/** Egy vevő létrehozása a HTTP-végponton keresztül — a válasz tartalmazza az `id`-t és a verziót. */
export async function seedCustomer(
  app: FastifyInstance,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; name: string; updatedAt: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/customers',
    payload: { name: 'Teszt Kft.', ...overrides },
  })
  return res.json() as { id: string; name: string; updatedAt: string }
}
