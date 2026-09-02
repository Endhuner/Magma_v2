/**
 * Gyártás — kézzel írt, vékony olvasó route-ok (9. terv 1. feladata).
 *
 *   GET /api/v1/shifts?orderId=&from=&to=&machineId=   → { items, total }
 *   GET /api/v1/defects?orderId=                        → { items, total }
 *   GET /api/v1/production-logs?orderId=                → { items, total }
 *
 * Miért NEM a crudFactory: (1) a POST /shifts több-entitásos tranzakció lesz
 * (szétosztás + készlet + rendelés-státusz + log — a 2. feladat); (2) a
 * DELETE /shifts/:id-nek fordított készlet-deltát kell írnia — a gyár
 * DELETE-je csak moveToTrash, horog nélkül; (3) a `production_logs` táblának
 * nincs `updatedAt`-ja — a gyár regisztrációkor dobna. A 19. döntés
 * precedense: kézzel írt, vékony route.
 *
 * A `shifts`-lista SZERVEREN joinolt megjelenítő-mezőkkel tér vissza, mert a
 * `production_shifts.orderId` és `.userId` sima TEXT (nem FK) — a névfeloldás
 * a szerver dolga, törölt user/rendelés esetén is (üres string, nem hiba).
 * Ez egyben KÉPESSÉG-jog a `pdf-label` KIND_READS-mintájára: a gyártás-végpont
 * belső olvasásait maga a művelet engedi, nem kell mellé `orders`/`customers`
 * lista-jog (az operátornak nincs is).
 *
 * Lomtár-kivétel (kimondva): a `production_logs` append-only — nincs
 * registerTrashable, nincs DELETE végpontja, kizárólag a szerver írja a mutáló
 * tranzakciókon belül. A `shift` és a `defect` lomtárazódik, de a
 * registerTrashable a 2. feladatban történik, a mutációkkal együtt.
 */
import type { FastifyInstance } from 'fastify'
import { and, desc, eq, gte, lte, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../db/connection.js'
import {
  machines,
  orders,
  productionDefects,
  productionLogs,
  productionShifts,
  users,
} from '../db/schema.js'
import { requireAuth } from '../lib/authGuards.js'
import { requirePermission } from '../lib/permissions.js'

const MAX_LIMIT = 500

const shiftsQuerySchema = z.object({
  orderId: z.string().trim().min(1).max(64).optional(),
  machineId: z.string().trim().min(1).max(64).optional(),
  from: z.string().trim().min(1).max(40).optional(),
  to: z.string().trim().min(1).max(40).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(MAX_LIMIT),
  offset: z.coerce.number().int().min(0).default(0),
})

const orderIdQuerySchema = z.object({
  orderId: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(MAX_LIMIT),
  offset: z.coerce.number().int().min(0).default(0),
})

/** LEFT JOIN mellett a hiányzó hivatkozás NULL — a kliens üres stringet kap. */
const ures = (col: unknown): SQL<string> => sql<string>`coalesce(${col}, '')`

export async function productionRoutes(app: FastifyInstance): Promise<void> {
  const guard = { preHandler: [requireAuth, requirePermission('production', 'read')] }

  app.get('/shifts', guard, async (req) => {
    const query = shiftsQuerySchema.parse(req.query)
    const conditions: SQL[] = []
    if (query.orderId !== undefined) conditions.push(eq(productionShifts.orderId, query.orderId))
    if (query.machineId !== undefined)
      conditions.push(eq(productionShifts.machineId, query.machineId))
    if (query.from !== undefined) conditions.push(gte(productionShifts.date, query.from))
    if (query.to !== undefined) conditions.push(lte(productionShifts.date, query.to))
    const where = conditions.length > 0 ? and(...conditions) : undefined

    const db = getDb()
    const items = db
      .select({
        id: productionShifts.id,
        orderId: productionShifts.orderId,
        date: productionShifts.date,
        shift: productionShifts.shift,
        shotsCount: productionShifts.shotsCount,
        producedQuantity: productionShifts.producedQuantity,
        notes: productionShifts.notes,
        userId: productionShifts.userId,
        endShotsAbsolute: productionShifts.endShotsAbsolute,
        machineId: productionShifts.machineId,
        createdAt: productionShifts.createdAt,
        updatedAt: productionShifts.updatedAt,
        // Megjelenítő-mezők — a névfeloldás a szerver dolga (ld. fejléc).
        orderNumber: ures(orders.orderNumber),
        ownOrderNumber: ures(orders.ownOrderNumber),
        productName: ures(orders.productName),
        designation: ures(orders.designation),
        customerName: ures(orders.customerNameSnapshot),
        machineName: ures(machines.name),
        userName: ures(users.name),
      })
      .from(productionShifts)
      .leftJoin(orders, eq(productionShifts.orderId, orders.id))
      .leftJoin(machines, eq(productionShifts.machineId, machines.id))
      .leftJoin(users, eq(productionShifts.userId, users.id))
      .where(where)
      .orderBy(desc(productionShifts.date), desc(productionShifts.shift), desc(productionShifts.createdAt))
      .limit(query.limit)
      .offset(query.offset)
      .all()

    const total =
      db.select({ n: sql<number>`count(*)` }).from(productionShifts).where(where).get()?.n ?? 0
    return { items, total }
  })

  app.get('/defects', guard, async (req) => {
    const query = orderIdQuerySchema.parse(req.query)
    const where =
      query.orderId !== undefined ? eq(productionDefects.orderId, query.orderId) : undefined

    const db = getDb()
    const items = db
      .select()
      .from(productionDefects)
      .where(where)
      .orderBy(desc(productionDefects.date), desc(productionDefects.createdAt))
      .limit(query.limit)
      .offset(query.offset)
      .all()
    const total =
      db.select({ n: sql<number>`count(*)` }).from(productionDefects).where(where).get()?.n ?? 0
    return { items, total }
  })

  app.get('/production-logs', guard, async (req) => {
    const query = orderIdQuerySchema.parse(req.query)
    const where = query.orderId !== undefined ? eq(productionLogs.orderId, query.orderId) : undefined

    const db = getDb()
    const items = db
      .select()
      .from(productionLogs)
      .where(where)
      .orderBy(desc(productionLogs.createdAt))
      .limit(query.limit)
      .offset(query.offset)
      .all()
    const total =
      db.select({ n: sql<number>`count(*)` }).from(productionLogs).where(where).get()?.n ?? 0
    return { items, total }
  })
}
