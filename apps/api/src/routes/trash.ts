/**
 * Lomtár-végpontok — MIND admin-jog (a navigációban is `roles: A`).
 *
 *   GET    /api/v1/trash                lapozott lista (payload nélkül)
 *   POST   /api/v1/trash/:id/restore    visszaállítás
 *   DELETE /api/v1/trash/:id            végleges törlés
 *
 * SZABÁLY: a lomtárba HELYEZÉS nem itt történik — azt az egyes erőforrások
 * `DELETE` végpontja végzi a `moveToTrash`-en keresztül, a saját jogosultsági
 * szabályaival. Ide csak az utólagos kezelés tartozik.
 *
 * A visszaállítás elutasítási okai mind a szokásos hibaborítékban jönnek
 * vissza — nincs „csendes reload" ág.
 *
 * 38. döntés (00-dontesek.md): a bemenet a `.parse()`-ra épül, NEM kézzel írt
 * `safeParse` + duplikált `mezoHibak()` — a Zod-hibát a KÖZPONTI
 * `setErrorHandler` normalizálja borítékká.
 */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AUDIT_ENTITY_TYPES } from '../db/schema.js'
import { requireRole } from '../lib/authGuards.js'
import { ConflictError, IntegrityError, NotFoundError } from '../lib/errors.js'
import { auditActorFrom } from '../lib/auditService.js'
import { listTrash, purgeTrashItem, restoreFromTrash } from '../lib/trashService.js'

const listQuerySchema = z.object({
  entityType: z.enum(AUDIT_ENTITY_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
  offset: z.coerce.number().int().min(0).default(0),
})

/**
 * ponytail: sima nem-üres string, nem `uuid()`. A „nincs ilyen elem" választ a
 * `not-found` ág úgyis megadja; egy formátum-ellenőrzés csak egy MÁSODIK,
 * eltérően viselkedő hibautat nyitna ugyanarra a kérdésre.
 */
const idParamsSchema = z.object({ id: z.string().min(1) })

export async function trashRoutes(app: FastifyInstance): Promise<void> {
  app.get('/trash', { preHandler: requireRole('admin') }, async (req) => {
    return listTrash(listQuerySchema.parse(req.query))
  })

  app.post('/trash/:id/restore', { preHandler: requireRole('admin') }, async (req) => {
    const { id } = idParamsSchema.parse(req.params)

    const result = restoreFromTrash(id, auditActorFrom(req))
    if (result.ok) {
      req.log.info(
        { trashId: id, entityType: result.item.entityType, entityId: result.item.entityId },
        '[trash] elem visszaállítva',
      )
      return result.item
    }

    if (result.reason === 'not-found') {
      throw new NotFoundError('Ez a lomtár-elem már nem létezik — lehet, hogy valaki visszaállította.')
    }
    if (result.reason === 'unknown-type') {
      throw new IntegrityError(
        'Ez az elemtípus a jelenlegi verzióban nem állítható vissza. Szólj a rendszergazdának.',
      )
    }
    throw new ConflictError(
      'Ezzel az azonosítóval már létezik rekord — a visszaállítás felülírná. Előbb az újat kell rendezni.',
    )
  })

  app.delete('/trash/:id', { preHandler: requireRole('admin') }, async (req) => {
    const { id } = idParamsSchema.parse(req.params)

    const removed = purgeTrashItem(id, auditActorFrom(req))
    if (!removed) {
      throw new NotFoundError('Ez a lomtár-elem már nem létezik.')
    }
    req.log.warn({ trashId: id }, '[trash] elem véglegesen törölve')
    return { ok: true }
  })
}
