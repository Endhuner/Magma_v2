/**
 * Gyártástervezés — kézzel írt, vékony olvasó route-ok (9. terv 1. feladata).
 *
 *   GET /api/v1/machine-planning?machineId=      → { items, total }
 *       (position szerint rendezve, joinolt rendelés-mezőkkel)
 *   GET /api/v1/machine-planning-log?machineId=  → { items, total }
 *       (timestamp csökkenő, limit alap 50)
 *
 * Miért NEM a crudFactory: a tervezés mozgatása/átrendezése tömbös művelet
 * append-only naplóval (a mutációk a 4. feladat), a `machine_planning_log`
 * táblának pedig nincs `updatedAt`-ja — a gyár regisztrációkor dobna.
 *
 * Lomtár-kivételek (kimondva): a `machine_planning_log` append-only — nincs
 * registerTrashable, nincs DELETE végpontja. A `machine_planning_assignments`
 * sem lomtárazódik: a levétel tervezési aktus, a történetét a napló őrzi, a
 * visszaállítás pedig megkerülné a UNIQUE-ellenőrzést (mpa_order_unique_idx).
 */
import type { FastifyInstance } from 'fastify'
import { asc, desc, eq, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../db/connection.js'
import { machinePlanningAssignments, machinePlanningLog, orders } from '../db/schema.js'
import { requireAuth } from '../lib/authGuards.js'
import { requirePermission } from '../lib/permissions.js'

const MAX_LIMIT = 500

const planningQuerySchema = z.object({
  machineId: z.string().trim().min(1).max(64).optional(),
})

const logQuerySchema = z.object({
  machineId: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(50),
  offset: z.coerce.number().int().min(0).default(0),
})

const ures = (col: unknown): SQL<string> => sql<string>`coalesce(${col}, '')`

export async function planningRoutes(app: FastifyInstance): Promise<void> {
  const guard = { preHandler: [requireAuth, requirePermission('production-planning', 'read')] }

  app.get('/machine-planning', guard, async (req) => {
    const query = planningQuerySchema.parse(req.query)
    const where =
      query.machineId !== undefined
        ? eq(machinePlanningAssignments.machineId, query.machineId)
        : undefined

    const db = getDb()
    const items = db
      .select({
        id: machinePlanningAssignments.id,
        machineId: machinePlanningAssignments.machineId,
        orderId: machinePlanningAssignments.orderId,
        position: machinePlanningAssignments.position,
        assignedAt: machinePlanningAssignments.assignedAt,
        createdAt: machinePlanningAssignments.createdAt,
        updatedAt: machinePlanningAssignments.updatedAt,
        // Joinolt rendelés-mezők a gépkártyához: terméknév, rendelésszám,
        // vevő, mennyiség, határidő, tervezett óra. A törölt rendelés üres
        // stringgel jön, nem hibával (az orderId sima TEXT, nem FK).
        orderNumber: ures(orders.orderNumber),
        ownOrderNumber: ures(orders.ownOrderNumber),
        productName: ures(orders.productName),
        designation: ures(orders.designation),
        customerName: ures(orders.customerNameSnapshot),
        amountPc: orders.amountPc,
        requiredDate: ures(orders.requiredDate),
        plannedProductionHours: orders.plannedProductionHours,
        status: orders.status,
      })
      .from(machinePlanningAssignments)
      .leftJoin(orders, eq(machinePlanningAssignments.orderId, orders.id))
      .where(where)
      .orderBy(asc(machinePlanningAssignments.machineId), asc(machinePlanningAssignments.position))
      .all()

    const total =
      db
        .select({ n: sql<number>`count(*)` })
        .from(machinePlanningAssignments)
        .where(where)
        .get()?.n ?? 0
    return { items, total }
  })

  app.get('/machine-planning-log', guard, async (req) => {
    const query = logQuerySchema.parse(req.query)
    const where =
      query.machineId !== undefined ? eq(machinePlanningLog.machineId, query.machineId) : undefined

    const db = getDb()
    const items = db
      .select()
      .from(machinePlanningLog)
      .where(where)
      .orderBy(desc(machinePlanningLog.timestamp))
      .limit(query.limit)
      .offset(query.offset)
      .all()
    const total =
      db.select({ n: sql<number>`count(*)` }).from(machinePlanningLog).where(where).get()?.n ?? 0
    return { items, total }
  })
}
