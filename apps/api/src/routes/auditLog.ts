/**
 * Változásnapló — CSAK OLVASÁS, lapozva.
 *
 *   GET /api/v1/audit-log
 *
 * SZABÁLY: nincs `POST /api/v1/audit-log`. A kliens SOHA nem ír auditot — a
 * v3.5.1-ben ugyanaz az esemény három helyre írhatott (backend tábla, böngésző
 * localStorage, Dexie), két id-formátummal és gépenként eltérő tartalommal.
 *
 * SZABÁLY: admin-jog. A napló minden entitás minden változását tartalmazza,
 * tehát a szerep-alapú korlátozás megkerülhető lenne rajta keresztül.
 *
 * 42. döntés (00-dontesek.md): a vázlat egy `POST /audit-log/prune` végpontot
 * is tartalmazott (a megadott napnál régebbi sorok VÉGLEGES törlésére). Ezt
 * senki nem kérte, méretprobléma sincs mögötte (SQLite-ban a napló évekig
 * elfér), viszont pont azt az adatot semmisítené meg visszafordíthatatlanul,
 * amire a rendszer kemény invariánsa épül. Törölve — nincs itt.
 *
 * 38. döntés: a lekérdezés a `.parse()`-ra épül, NEM `safeParse` + kézzel
 * összerakott `fields`-térkép — a Zod-hibát a KÖZPONTI `setErrorHandler`
 * normalizálja borítékká (`isZodLike` → `zodIssuesToFields`), így nincs
 * végpontonként megismételt, egymástól szétcsúszó hibaszöveg.
 */
import type { FastifyInstance } from 'fastify'
import { and, desc, eq, gte, sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../db/connection.js'
import { auditLog as auditLogTable, AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from '../db/schema.js'
import { requireRole } from '../lib/authGuards.js'
import { actionLabelFor, entityLabelFor } from '../lib/auditLabels.js'
import type { AuditFieldChange } from '../lib/auditService.js'

const listQuerySchema = z.object({
  entityType: z.enum(AUDIT_ENTITY_TYPES).optional(),
  entityId: z.string().min(1).optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
  offset: z.coerce.number().int().min(0).default(0),
  /** ISO időbélyeg — csak az ennél nem régebbi bejegyzések. */
  since: z.string().datetime({ offset: true }).optional(),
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
    const q = listQuerySchema.parse(req.query)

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
}
