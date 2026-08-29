/**
 * Élet-jel és készenlét.
 *
 *  - `GET /api/v1/health` — statikus és gyors. A kliens kapcsolat-figyelője
 *    ezt pingeli (nem a v3.5.1 Vite SPA-fallbackje által mindig 200-cal
 *    megválaszolt `/health`-et), ezért lokálisan is előidézhető offline
 *    állapot.
 *  - `GET /api/v1/ready` — ez néz bele mindenbe: db quick_check, migrációs
 *    drift, admin megléte, backup-mappa írhatósága, PDF-motor. Degraded
 *    állapotban 503 — beleértve a hiányzó PDF-motort is (00-dontesek.md
 *    8. döntés: „semmi nem maradhat csak a logban", három normatív hely
 *    mondja ezt a spec hibás minta-JSON-ja ellenében).
 *
 * A v3.5.1 `/health`-je statikus objektum volt, ezért sérült adatbázis mellett
 * is „egészségesnek" mutatta magát.
 *
 * A modult `{ prefix: '/api/v1' }` alatt kell regisztrálni, hitelesítés NÉLKÜL.
 */
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { config } from '../config.js'
import { APP_VERSION } from '../version.js'
import { getSqlite } from '../db/connection.js'
import { inspectMigrations } from '../db/migrate.js'

interface DbCheck {
  ok: boolean
  file: string
  quickCheck: string
  reason?: string
}

interface MigrationsCheck {
  ok: boolean
  applied: number
  pending: string[]
  orphanFiles: string[]
  missingFiles?: string[]
  reason?: string
}

interface AdminCheck {
  ok: boolean
  count: number
  reason?: string
}

interface BackupDirCheck {
  ok: boolean
  writable: boolean
  lastBackup: string | null
  reason?: string
}

interface PdfCheck {
  ok: boolean
  engine: string
  reason: string | null
}

interface ReadyResponse {
  status: 'ok' | 'degraded'
  checks: {
    db: DbCheck
    migrations: MigrationsCheck
    admin: AdminCheck
    backupDir: BackupDirCheck
    pdf: PdfCheck
  }
}

/** A hibaüzenet szövege — a naplóhoz és a `reason` mezőhöz. */
function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function checkDb(): DbCheck {
  const file = config.databaseFile
  try {
    const rows = getSqlite().pragma('quick_check') as Array<Record<string, unknown>>
    const first = rows[0]
    const value = first ? String(Object.values(first)[0] ?? '') : ''
    return { ok: value === 'ok', file, quickCheck: value || 'ismeretlen' }
  } catch (e) {
    return { ok: false, file, quickCheck: 'hiba', reason: messageOf(e) }
  }
}

function checkMigrations(): MigrationsCheck {
  try {
    // 5. döntés: `inspectMigrations(sqlite, dir?)` — a `dir` alapértéke
    // `config.migrationsDir`, itt nem adunk át másikat.
    const status = inspectMigrations(getSqlite())
    const missing = status.missingFiles ?? []
    const check: MigrationsCheck = {
      ok: status.pending.length === 0 && status.orphanFiles.length === 0 && missing.length === 0,
      applied: status.applied.length,
      pending: status.pending,
      orphanFiles: status.orphanFiles,
    }
    if (missing.length > 0) check.missingFiles = missing
    return check
  } catch (e) {
    return {
      ok: false,
      applied: 0,
      pending: [],
      orphanFiles: [],
      reason: messageOf(e),
    }
  }
}

function checkAdmin(): AdminCheck {
  try {
    const row = getSqlite()
      .prepare("select count(*) as c from users where role = 'admin' and active = 1")
      .get() as { c?: number } | undefined
    const count = Number(row?.c ?? 0)
    return { ok: count > 0, count }
  } catch (e) {
    return { ok: false, count: 0, reason: messageOf(e) }
  }
}

function checkBackupDir(): BackupDirCheck {
  const dir = config.backupDir
  try {
    mkdirSync(dir, { recursive: true })
    const probe = path.join(dir, `.ready-probe-${process.pid}`)
    writeFileSync(probe, 'ok')
    rmSync(probe, { force: true })
  } catch (e) {
    return {
      ok: false,
      writable: false,
      lastBackup: null,
      reason: `BACKUP_DIR nem írható: ${messageOf(e)}`,
    }
  }

  let lastBackup: string | null = null
  try {
    let newest = 0
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.')) continue
      const st = statSync(path.join(dir, name))
      if (st.isFile() && st.mtimeMs > newest) newest = st.mtimeMs
    }
    if (newest > 0) lastBackup = new Date(newest).toISOString()
  } catch (e) {
    // A mappa írható, csak a listázás bukott — ez nem teszi készületlenné a
    // rendszert, de nem is nyeljük el: a `reason` kimondja.
    return { ok: true, writable: true, lastBackup: null, reason: messageOf(e) }
  }

  return { ok: true, writable: true, lastBackup }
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

  // Készenlét: ez az igazi ellenőrzés.
  app.get('/ready', async (req, reply) => {
    const checks = {
      db: checkDb(),
      migrations: checkMigrations(),
      admin: checkAdmin(),
      backupDir: checkBackupDir(),
      pdf: checkPdf(),
    }

    // 8. döntés: a hiányzó PDF-motor IS degradál — nincs kivétel a listából.
    const degraded =
      !checks.db.ok || !checks.migrations.ok || !checks.admin.ok || !checks.backupDir.ok || !checks.pdf.ok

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
