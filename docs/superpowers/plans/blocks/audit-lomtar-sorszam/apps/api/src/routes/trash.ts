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
 * A visszaállítás három elutasítási oka mind a szokásos hibaborítékban jön
 * vissza — nincs „csendes reload" ág.
 */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AUDIT_ENTITY_TYPES } from '../db/schema.js'
import { requireRole } from '../lib/authGuards.js'
import { ConflictError, IntegrityError, NotFoundError, ValidationError, isZodLike, zodIssuesToFields } from '../lib/errors.js'
import { auditActorFrom } from '../lib/auditService.js'
import { listTrash, purgeTrashItem, restoreFromTrash } from '../lib/trashService.js'

/**
 * Zod-hibák → `fields` térkép. Az `isZodLike` duck-typinggal szűr, ezért a
 * Zod v3 és v4 eltérő `issue.path` típusa sem igényel típuskényszerítést.
 */
function mezoHibak(err: unknown): Record<string, string> | undefined {
  return isZodLike(err) ? zodIssuesToFields(err.issues) : undefined
}

const listQuerySchema = z.object({
  entityType: z.enum(AUDIT_ENTITY_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
  offset: z.coerce.number().int().min(0).default(0),
})

/**
 * ponytail: sima nem-üres string, nem `uuid()`. A „nincs ilyen elem" választ a
 * `not-found` ág úgyis megadja; egy formátum-ellenőrzés csak második,
 * eltérően viselkedő hibautat nyitna ugyanarra a kérdésre.
 */
const idParamsSchema = z.object({ id: z.string().min(1, 'Hiányzó azonosító') })

export async function trashRoutes(app: FastifyInstance): Promise<void> {
  app.get('/trash', { preHandler: requireRole('admin') }, async (req) => {
    const parsed = listQuerySchema.safeParse(req.query)
    if (!parsed.success) {
      throw new ValidationError('Érvénytelen szűrő a lomtár lekérdezésében.', {
        fields: mezoHibak(parsed.error),
      })
    }
    return listTrash(parsed.data)
  })

  app.post('/trash/:id/restore', { preHandler: requireRole('admin') }, async (req) => {
    const parsed = idParamsSchema.safeParse(req.params)
    if (!parsed.success) {
      throw new ValidationError('Érvénytelen azonosító.', {
        fields: mezoHibak(parsed.error),
      })
    }

    const result = restoreFromTrash(parsed.data.id, auditActorFrom(req))
    if (result.ok) {
      req.log.info(
        { trashId: parsed.data.id, entityType: result.item.entityType, entityId: result.item.entityId },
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
    const parsed = idParamsSchema.safeParse(req.params)
    if (!parsed.success) {
      throw new ValidationError('Érvénytelen azonosító.', {
        fields: mezoHibak(parsed.error),
      })
    }

    const removed = purgeTrashItem(parsed.data.id, auditActorFrom(req))
    if (!removed) {
      throw new NotFoundError('Ez a lomtár-elem már nem létezik.')
    }
    req.log.warn({ trashId: parsed.data.id }, '[trash] elem véglegesen törölve')
    return { ok: true }
  })
}
