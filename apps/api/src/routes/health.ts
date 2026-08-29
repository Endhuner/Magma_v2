/**
 * Élet-jel és készenlét.
 *
 *  - `GET /api/v1/health` — statikus és gyors. A kliens kapcsolat-figyelője
 *    ezt pingeli (nem a v3.5.1 Vite SPA-fallbackje által mindig 200-cal
 *    megválaszolt `/health`-et), ezért lokálisan is előidézhető offline
 *    állapot.
 *  - `GET /api/v1/ready` — ez néz bele mindenbe. Az adatot a `runSelfTest()`
 *    adja (10. feladat, `db/bootstrap.ts`) — a route NEM számol újra
 *    quick_checket, migrációs driftet, admint és adatmappa-írhatóságot,
 *    csak a saját `pdf` blokkját fűzi hozzá. Egy igazságforrás: ha ez a route
 *    saját maga is lekérdezné ugyanezt, a bootstrap öntesztje és a `/ready`
 *    elcsúszhatna egymástól — pontosan az a mintázat, ami miatt a v3.5.1-ben
 *    a `DATABASE_FILE`-nak két alapértéke volt (00-dontesek.md 7. döntés).
 *    Degraded állapotban 503 — beleértve a hiányzó PDF-motort is (8. döntés:
 *    „semmi nem maradhat csak a logban", három normatív hely mondja ezt a
 *    spec hibás minta-JSON-ja ellenében).
 *
 *    A `checks.backupDir` KÉT forrás összefűzése (36. döntés): az önteszt
 *    adja az írhatóságot, a `backupHealth()` (`lib/backupService.ts`) a
 *    `lastBackup`-ot és a `consecutiveFailures`-t — a route egyiket sem
 *    számolja újra. Két egymást követő sikertelen ÜTEMEZETT mentés után ez a
 *    blokk is degradál, még ha a mappa írható is.
 *
 * A v3.5.1 `/health`-je statikus objektum volt, ezért sérült adatbázis mellett
 * is „egészségesnek" mutatta magát.
 *
 * A modult `{ prefix: '/api/v1' }` alatt kell regisztrálni, hitelesítés NÉLKÜL.
 */
import type { FastifyInstance } from 'fastify'
import { config } from '../config.js'
import { APP_VERSION } from '../version.js'
import { runSelfTest, type SelfTestChecks } from '../db/bootstrap.js'
import { backupHealth } from '../lib/backupService.js'

interface PdfCheck {
  ok: boolean
  engine: string
  reason: string | null
}

/** 36. döntés: az önteszt írhatósága + a mentés-egészség, egy blokkban. */
interface BackupDirCheck {
  ok: boolean
  writable: boolean
  lastBackup: string | null
  consecutiveFailures: number
}

interface ReadyResponse {
  status: 'ok' | 'degraded'
  checks: Omit<SelfTestChecks, 'backupDir'> & { backupDir: BackupDirCheck; pdf: PdfCheck }
}

function checkPdf(): PdfCheck {
  const engine = config.pdfEngine
  if (engine === 'off') {
    // 3. döntés: nincs `config.pdfEngineReason` mező — az ok a `degraded.pdf`
    // szövegéből jön (egy mechanizmus, nem kettő).
    return {
      ok: false,
      engine,
      reason: config.degraded.pdf ?? 'PDF-motor kikapcsolva (PDF_ENGINE=off)',
    }
  }
  return { ok: true, engine, reason: null }
}

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  // Élet-jel: statikus és gyors, semmilyen I/O. Ezt pingeli a kliens
  // kapcsolat-figyelője másodpercenként.
  app.get('/health', async (_req, reply) => {
    reply.header('cache-control', 'no-store')
    return { status: 'ok', version: APP_VERSION, time: new Date().toISOString() }
  })

  // Készenlét: az adat a `runSelfTest()`-ből jön, a route a `backupDir`-t a
  // mentés-egészséggel fűzi össze (36. döntés), és a saját `pdf`-jét adja hozzá.
  app.get('/ready', async (req, reply) => {
    const onteszt = runSelfTest()
    const mentes = backupHealth()

    const checks: ReadyResponse['checks'] = {
      ...onteszt,
      backupDir: {
        ok: onteszt.backupDir.writable && mentes.consecutiveFailures < 2,
        writable: onteszt.backupDir.writable,
        lastBackup: mentes.lastBackup,
        consecutiveFailures: mentes.consecutiveFailures,
      },
      pdf: checkPdf(),
    }

    // 8. döntés: a hiányzó PDF-motor IS degradál — nincs kivétel a listából.
    const degraded =
      !checks.db.ok ||
      !checks.migrations.ok ||
      !checks.admin.ok ||
      !checks.dataDir.ok ||
      !checks.backupDir.ok ||
      !checks.pdf.ok

    const body: ReadyResponse = {
      status: degraded ? 'degraded' : 'ok',
      checks,
    }

    if (degraded) {
      req.log.warn({ checks }, 'A rendszer degraded állapotban van')
    }

    reply.header('cache-control', 'no-store')
    reply.status(degraded ? 503 : 200)
    return body
  })
}
