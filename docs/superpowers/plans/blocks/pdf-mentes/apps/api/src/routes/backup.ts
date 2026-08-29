/**
 * Mentés-végpontok — MIND `requireRole('admin')`.
 *
 *   POST /api/v1/backup/run              → azonnali mentés
 *   GET  /api/v1/backup/list             → { items, total, nextRunAt }
 *   GET  /api/v1/backup/download/:filename → a mentés letöltése
 *
 * A v3.5.1-ben ez a modul saját `DATABASE_FILE` alapértéket számolt
 * (`/data/produktivpro.sqlite`), ezért dev-ben MÁS mappát listázott, mint
 * amibe az app írt. Itt minden útvonal a `backupService`-en keresztül a
 * configból jön, és a fájlnév-feloldás egyetlen, path-traversal-védett helyen
 * történik.
 *
 * A modult `{ prefix: '/api/v1' }` alatt kell regisztrálni.
 */
import { createReadStream } from 'node:fs'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { requireRole } from '../lib/authGuards.js'
import { createBackup, listBackups, resolveBackupFile } from '../lib/backupService.js'
import { nextBackupRunAt } from '../lib/backupScheduler.js'

export async function backupRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = { preHandler: requireRole('admin') }

  // „Mentés most" — a kézi mentés `kezi` címkét kap, tehát a megőrzési
  // takarítás soha nem törli ki a szándékosan készített pillanatképet.
  app.post('/backup/run', adminOnly, async (req) => {
    const info = await createBackup('kezi', req.log)
    return info
  })

  app.get('/backup/list', adminOnly, async () => {
    const items = listBackups()
    const next = nextBackupRunAt()
    return { items, total: items.length, nextRunAt: next === null ? null : next.toISOString() }
  })

  app.get<{ Params: { filename: string } }>('/backup/download/:filename', adminOnly, async (req, reply) => {
    // Path-traversal védelem: a `resolveBackupFile` dob 400-at a `../`-ra és
    // mindenre, ami nem illeszkedik a mentés-fájlnév mintájára.
    const full = resolveBackupFile(req.params.filename)
    // A fejlécbe a MÁR validált név megy — így oda idézőjel vagy sortörés
    // semmiképp nem kerülhet be a kérésből.
    return reply
      .header('content-type', 'application/octet-stream')
      .header('content-disposition', `attachment; filename="${path.basename(full)}"`)
      .header('cache-control', 'no-store')
      .send(createReadStream(full))
  })
}
