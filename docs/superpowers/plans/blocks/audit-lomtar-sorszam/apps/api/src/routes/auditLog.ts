/**
 * Változásnapló — CSAK OLVASÁS és ROTÁCIÓ.
 *
 *   GET  /api/v1/audit-log         lapozott lista + összes találat
 *   POST /api/v1/audit-log/prune   a megadott napnál régebbi sorok törlése
 *
 * SZABÁLY: nincs `POST /api/v1/audit-log`. A kliens SOHA nem ír auditot — a
 * v3.5.1-ben ugyanaz az esemény három helyre írhatott (backend tábla, böngésző
 * localStorage, Dexie), két id-formátummal és gépenként eltérő tartalommal.
 *
 * SZABÁLY: admin-jog. A napló minden entitás minden változását tartalmazza,
 * tehát a szerep-alapú korlátozás megkerülhető lenne rajta keresztül.
 */
import type { FastifyInstance } from 'fastify'
import { and, desc, eq, gte, sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../db/connection.js'
import { auditLog as auditLogTable, AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from '../db/schema.js'
import { requireRole } from '../lib/authGuards.js'
import { ValidationError, isZodLike, zodIssuesToFields } from '../lib/errors.js'
import { actionLabelFor, entityLabelFor } from '../lib/auditLabels.js'
import type { AuditFieldChange } from '../lib/auditService.js'

/**
 * Zod-hibák → `fields` térkép. Az `isZodLike` duck-typinggal szűr, ezért a
 * Zod v3 és v4 eltérő `issue.path` típusa sem igényel típuskényszerítést.
 */
function mezoHibak(err: unknown): Record<string, string> | undefined {
  return isZodLike(err) ? zodIssuesToFields(err.issues) : undefined
}

const listQuerySchema = z.object({
  entityType: z.enum(AUDIT_ENTITY_TYPES).optional(),
  entityId: z.string().min(1).optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
  offset: z.coerce.number().int().min(0).default(0),
  /** ISO időbélyeg — csak az ennél nem régebbi bejegyzések. */
  since: z.string().datetime({ offset: true }).optional(),
})

const pruneBodySchema = z.object({
  /** Hány napnyi naplót tartunk meg. 1..3650 — a 0 (mindent törlünk) tilos. */
  keepDays: z.number().int().min(1).max(3650),
})

/** A tárolt `changes` JSON kibontása. Sérült sor nem dönti el a listát. */
function parseChanges(raw: string | null): AuditFieldChange[] {
  if (raw === null || raw === '') return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as AuditFieldChange[]) : []
  } catch {
    // ponytail: szándékos — egy régi, sérült sor miatt nem hagyjuk el az egész
    // listát; a bejegyzés többi mezője (ki, mit, mikor) így is látszik.
    return []
  }
}

export async function auditLogRoutes(app: FastifyInstance): Promise<void> {
  app.get('/audit-log', { preHandler: requireRole('admin') }, async (req) => {
    const parsed = listQuerySchema.safeParse(req.query)
    if (!parsed.success) {
      throw new ValidationError('Érvénytelen szűrő a változásnapló lekérdezésében.', {
        fields: mezoHibak(parsed.error),
      })
    }
    const q = parsed.data

    const conditions = [
      q.entityType ? eq(auditLogTable.entityType, q.entityType) : undefined,
      q.entityId ? eq(auditLogTable.entityId, q.entityId) : undefined,
      q.action ? eq(auditLogTable.action, q.action) : undefined,
      q.since ? gte(auditLogTable.createdAt, q.since) : undefined,
    ].filter((c) => c !== undefined)
    const where = conditions.length > 0 ? and(...conditions) : undefined

    const db = getDb()
    const rows = db
      .select()
      .from(auditLogTable)
      .where(where)
      .orderBy(desc(auditLogTable.createdAt))
      .limit(q.limit)
      .offset(q.offset)
      .all()

    const totalRow = db
      .select({ total: sql<number>`count(*)` })
      .from(auditLogTable)
      .where(where)
      .get()

    return {
      items: rows.map((r) => ({
        id: r.id,
        entityType: r.entityType,
        entityLabel: entityLabelFor(r.entityType),
        entityId: r.entityId,
        entityName: r.entityName,
        action: r.action,
        actionLabel: actionLabelFor(r.action),
        changes: parseChanges(r.changes),
        notes: r.notes,
        userId: r.userId,
        userName: r.userName,
        requestId: r.requestId,
        createdAt: r.createdAt,
      })),
      total: totalRow?.total ?? 0,
    }
  })

  /**
   * Rotáció. A v3-ban ezt a kliens végezte (`pruneAuditLog`, 10 000 sor), és
   * ami lecsúszott a localStorage-kvótáról, végleg elveszett — hangtalanul.
   * Itt szándékos, naplózott admin-művelet.
   *
   * A törlés MAGA nem kerül az audit-naplóba: a `AUDIT_ENTITY_TYPES` halmazban
   * nincs `auditLog` entitás, és a séma bővítése nem ennek a magnak a dolga.
   * A művelet WARN szintű naplósort hagy a felhasználó azonosítójával.
   */
  app.post('/audit-log/prune', { preHandler: requireRole('admin') }, async (req) => {
    const parsed = pruneBodySchema.safeParse(req.body)
    if (!parsed.success) {
      throw new ValidationError('Érvénytelen kérés a napló rotációjához.', {
        fields: mezoHibak(parsed.error),
      })
    }
    const { keepDays } = parsed.data
    const cutoff = new Date(Date.now() - keepDays * 86_400_000).toISOString()

    const result = getDb()
      .delete(auditLogTable)
      .where(sql`${auditLogTable.createdAt} < ${cutoff}`)
      .run()

    req.log.warn(
      { keepDays, cutoff, deleted: result.changes },
      `[audit] ${result.changes} naplósor törölve (>${keepDays} nap)`,
    )
    return { deleted: result.changes, cutoff }
  })
}
