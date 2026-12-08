/**
 * A folyamat belépőpontja: `bootstrap()` (adatmappa, mentés, migráció, első
 * admin, önteszt), majd `buildApp()` (route-ok, pluginek), a háttérfolyamatok
 * (mentés-ütemező, lomtár-takarító) és `listen()`.
 *
 * SORREND (kötött, ld. 00-dontesek.md és a terv 11. feladata):
 *   1. installProcessGuards()                — MINDEN más előtt
 *   2. Fastify({ genReqId, logger, bodyLimit })
 *   3. setErrorHandler + setNotFoundHandler   — a route-ok ELŐTT
 *   4. pluginek (cookie+jwt, cors)
 *   5. route-ok a /api/v1 prefix alatt
 *   6. statikus SPA — CSAK ha config.staticDir, és MINDIG UTOLSÓ
 *
 * A `main()` a `buildApp()` UTÁN, a `listen()` ELŐTT indítja a mentés-
 * ütemezőt (`startBackupScheduler`) és a lomtár-takarítót (`startTrashCleanup`)
 * — mindkettő megírva és tesztelve volt, de korábban SENKI nem hívta őket
 * innen: a mentés-ütemező sosem futott, a lomtár sosem ürült, a 30 napos
 * megőrzési szabály néma fikció maradt.
 *
 * A belépőpont a `buildApp` ELŐTT hívja a `bootstrap()`-ot — a szerver ne
 * induljon el migrálatlan adatbázissal (a v3-ban a migráció egy külön
 * indítószkriptben élt; itt a Node-folyamat egy lépése, dev-ben és éles
 * kiszolgálón egyaránt).
 *
 * MEGJEGYZÉS a folyamat-őrökről: a valós export neve `registerProcessGuards`
 * (nem `installProcessGuards`, ahogy a tervvázlat pszeudokódja írja), és
 * `app: FastifyInstance`-t vár paraméterként (a leálláshoz `app.log`-ot és
 * `app.close()`-t hív) — ezért csak a Fastify-példány létrehozása UTÁN
 * hívható, nem előtte. A regisztrációs SORRENDBEN ez így is a legelső lépés
 * marad: minden más regisztráció (hibakezelő, pluginek, route-ok) előtt fut.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import cors from '@fastify/cors'
import pino from 'pino'
import { pathToFileURL } from 'node:url'
import { config, startDevAuthBypassWarnings } from './config.js'
import { bootstrap } from './db/bootstrap.js'
import { hashPin } from './lib/passwords.js'
import { genReqId, registerRequestContext } from './lib/requestContext.js'
import { registerErrorHandler, apiNotFoundHandler } from './lib/errorHandler.js'
import { registerProcessGuards } from './lib/processGuards.js'
import { registerAuthPlugins } from './lib/authPlugin.js'
import { registerStaticSpa } from './lib/staticSpa.js'
import { startBackupScheduler, stopBackupScheduler } from './lib/backupScheduler.js'
import { startTrashCleanup } from './lib/trashService.js'
import { startProductionAutoPause } from './lib/productionAutoPause.js'
import { healthRoutes } from './routes/health.js'
import { clientErrorRoutes } from './routes/clientError.js'
import { authRoutes } from './routes/auth.js'
import { eventsRoutes } from './routes/events.js'
import { auditLogRoutes } from './routes/auditLog.js'
import { trashRoutes } from './routes/trash.js'
import { backupRoutes } from './routes/backup.js'
import { frissitesRoutes } from './routes/frissites.js'
import { pdfRoutes } from './routes/pdf.js'
import { customersRoutes } from './routes/customers.js'
import { productsRoutes } from './routes/products.js'
import { ordersRoutes } from './routes/orders.js'
import { templatesRoutes } from './routes/templates.js'
import { attendanceRoutes } from './routes/attendance.js'
import { attendancePunchRoutes } from './routes/attendancePunch.js'
import { attendanceExportRoutes } from './routes/attendanceExport.js'
import { leaveRoutes } from './routes/leave.js'
import { settingsRoutes } from './routes/settings.js'
import { usersRoutes } from './routes/users.js'
import { machinesRoutes } from './routes/machines.js'
import { productionRoutes } from './routes/production.js'
import { planningRoutes } from './routes/planning.js'
import { inventoryRoutes } from './routes/inventory.js'
import { deliveryNotesRoutes } from './routes/deliveryNotes.js'
import { priceListsRoutes } from './routes/priceLists.js'
import { quotesRoutes } from './routes/quotes.js'
import { labelsRoutes } from './routes/labels.js'
import { formsRoutes } from './routes/forms.js'

/** `config.logLevel` + `config.logFormat` → Fastify/pino logger-opciók. */
function buildLoggerOptions() {
  if (config.logFormat === 'json') return { level: config.logLevel }
  return {
    level: config.logLevel,
    transport: {
      target: 'pino-pretty',
      options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname', singleLine: true },
    },
  }
}

export async function buildApp(): Promise<FastifyInstance> {
  // 2. Fastify, saját kérés-azonosítóval.
  const app = Fastify({
    genReqId,
    logger: buildLoggerOptions(),
    bodyLimit: config.maxBodyBytes,
  })

  // 1. Folyamat-őrök MINDEN más előtt.
  registerProcessGuards(app)

  // 3. Az EGYETLEN hibakezelő — a route-ok ELŐTT. A `setNotFoundHandler`-t
  // Fastify-példányonként csak EGYSZER lehet hívni — ha van STATIC_DIR, a
  // statikus SPA (6. lépés) állítja be a SAJÁT, a nem-API kérésekre eltérő
  // változatát (ld. staticSpa.ts fejléce), ezért itt csak akkor, ha nincs.
  registerErrorHandler(app)
  if (!config.staticDir) app.setNotFoundHandler(apiNotFoundHandler)

  // Kérés-kontextus: x-request-id fejléc + napló-gazdagítás userId-vel/szereppel.
  registerRequestContext(app)

  // 4. Pluginek. A cookie-t a `registerAuthPlugins` regisztrálja — egy
  // második, külön `app.register(cookie)` itt duplikált regisztráció volna
  // (ld. authPlugin.ts fejléce).
  await app.register(cors, { origin: [...config.corsOrigins], credentials: true })
  await registerAuthPlugins(app)

  // 5. Route-ok a /api/v1 prefix alatt.
  await app.register(
    async (api) => {
      await api.register(healthRoutes)
      await api.register(clientErrorRoutes)
      await api.register(authRoutes)
      await api.register(eventsRoutes) // SSE
      await api.register(auditLogRoutes)
      await api.register(trashRoutes)
      await api.register(backupRoutes)
      await api.register(frissitesRoutes)
      await api.register(pdfRoutes)
      await api.register(customersRoutes)
      await api.register(productsRoutes)
      await api.register(ordersRoutes)
      await api.register(templatesRoutes)
      await api.register(attendanceRoutes)
      await api.register(attendancePunchRoutes)
      await api.register(attendanceExportRoutes)
      await api.register(leaveRoutes)
      await api.register(settingsRoutes)
      await api.register(usersRoutes)
      await api.register(machinesRoutes)
      await api.register(productionRoutes)
      await api.register(planningRoutes)
      await api.register(inventoryRoutes)
      await api.register(deliveryNotesRoutes)
      await api.register(priceListsRoutes)
      await api.register(quotesRoutes)
      await api.register(labelsRoutes)
      await api.register(formsRoutes)
    },
    { prefix: '/api/v1' },
  )

  // 6. Statikus SPA — CSAK ha a STATIC_DIR be van állítva. Mindig UTOLSÓ,
  //    mert a fallbackje mindent elnyelne, ami elé kerülne.
  if (config.staticDir) await registerStaticSpa(app)

  return app
}

export async function main(): Promise<FastifyInstance> {
  const bootLogger = pino(buildLoggerOptions())

  // A config-betöltés mellékhatásaként összegyűlt figyelmeztetések (pl. a
  // JWT-titok fájlja, a hiányzó PDF-motor, DEV_AUTH_BYPASS) még a bootstrap
  // előtt megvannak — itt kerülnek ki a naplóba, ne csak a memóriában éljenek.
  for (const warning of config.warnings) bootLogger.warn(warning)

  // A 30 másodpercenkénti DEV_AUTH_BYPASS-emlékeztető (config.ts, 42. rés) —
  // az indulási WARN a fenti ciklusból már megvolt, ez az ISMÉTLŐ.
  if (config.devAuthBypass) startDevAuthBypassWarnings(bootLogger.warn.bind(bootLogger))

  // A leállító teendő az `app`-ra és a lomtár-ütemező időzítőjére hivatkozik,
  // amik csak a bootstrap UTÁN jönnek létre — a `let` + záró referencia oldja
  // fel ezt a kört.
  let app: FastifyInstance | undefined
  let trashTimer: NodeJS.Timeout | undefined
  let autoPauseTimer: NodeJS.Timeout | undefined
  await bootstrap({
    log: bootLogger,
    hashPin,
    onShutdown: () => {
      // A háttérfolyamatok is álljanak le rendesen — ne akadályozzák a kilépést
      // (bár mindkét időzítő `unref()`-elt, a leállás így is tiszta marad).
      stopBackupScheduler()
      if (trashTimer) clearInterval(trashTimer)
      if (autoPauseTimer) clearInterval(autoPauseTimer)
      return app?.close()
    },
  })

  app = await buildApp()

  // A mentés-ütemező és a lomtár-takarító — a bootstrap (adatbázis nyitva,
  // migrálva) UTÁN, a listen() ELŐTT: ha valami elakasztaná az indulást
  // (pl. érvénytelen BACKUP_CRON — bár ezt már a config Zod-sémája kizárja),
  // az induláskor derüljön ki, ne már kiszolgálás közben. A `bootLogger`-t
  // kapják, nem `app.log`-ot: ugyanaz az indulási napló, amibe a fenti
  // figyelmeztetések is mentek, és a `startTrashCleanup` a pino `Logger`
  // típust várja (a `FastifyBaseLogger`-ből hiányzik pl. az `msgPrefix`).
  startBackupScheduler(bootLogger)
  trashTimer = startTrashCleanup(bootLogger)
  // Auto-Szünetel (56. döntés): induláskor és óránként — a lomtár-takarító
  // mintájára, a bootstrap után, a listen() előtt.
  autoPauseTimer = startProductionAutoPause(bootLogger)

  await app.listen({ host: config.host, port: config.port })
  app.log.info(`[server] http://${config.host}:${config.port}`)
  return app
}

// Csak akkor induljon el ténylegesen, ha ezt a fájlt futtatják belépőpontként
// (tsx/node), NE akkor, ha egy jövőbeli teszt a `buildApp`-ot importálja innen.
// `pathToFileURL` kell a puszta string-összefűzés helyett: a repo útvonala
// szóközt tartalmaz ("Magma v2 - ..."), a `process.argv[1]` nyers stringje és
// az `import.meta.url` URL-kódolt (%20) alakja enélkül SOSEM egyezne.
const isMainModule = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMainModule) {
  main().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exit(1)
  })
}
