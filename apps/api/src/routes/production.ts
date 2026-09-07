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
import { isoDate } from '@produktivpro/contracts'
import { getDb, getSqlite } from '../db/connection.js'
import {
  SHIFT_PERIODS,
  machines,
  orders,
  productionDefects,
  productionLogs,
  productionShifts,
  users,
} from '../db/schema.js'
import { auditActorFrom } from '../lib/auditService.js'
import { requireAuth, requireRole } from '../lib/authGuards.js'
import { assertVersionMatches } from '../lib/concurrency.js'
import { NotFoundError } from '../lib/errors.js'
import { dolgozoNev, requirePermission } from '../lib/permissions.js'
import {
  deleteDefect,
  deleteShift,
  saveDefect,
  saveShift,
  setOrderStatus,
  updateDefect,
  updateShift,
} from '../lib/productionService.js'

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
    return { items: items.map((sor) => ({ ...sor, userName: dolgozoNev(req, sor.userName) })), total }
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

  /* ======================================================================= *
   * Mutációk (2. feladat) — vékony hívók, a tranzakció a productionService-é.
   *
   * Jogosultság: a műszak- és selejt-RÖGZÍTÉS `production: write` (az
   * operátor napi munkája, 58. döntés); a műszak TÖRLÉSE és a selejt
   * MÓDOSÍTÁSA/TÖRLÉSE kódolt adminjog (CODED_CAPS.production) — a rögzített
   * termelési tény utólagos átírása ellenőrzött művelet.
   * ======================================================================= */

  const writeGuard = { preHandler: [requireAuth, requirePermission('production', 'write')] }
  const adminGuard = { preHandler: [requireRole('admin'), requirePermission('production', 'write')] }

  /** snake_case DB-sor → camelCase kliens-alak (a service nyers sorokat ad). */
  const camel = (row: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(row).map(([k, v]) => [
        k.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase()),
        v,
      ]),
    )

  const isoDateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dátum kell, ÉÉÉÉ-HH-NN alakban')

  const shiftBodySchema = z.object({
    orderId: z.string().trim().min(1).max(64),
    date: isoDateField,
    shift: z.enum(SHIFT_PERIODS),
    startShots: z.number().int().min(0),
    endShots: z.number().int().min(0),
    machineId: z.string().trim().min(1).max(64).nullish(),
    notes: z.string().max(2000).optional(),
  })

  app.post('/shifts', writeGuard, async (req, reply) => {
    const body = shiftBodySchema.parse(req.body)
    const result = saveShift(
      {
        orderId: body.orderId,
        date: body.date,
        shift: body.shift,
        startShots: body.startShots,
        endShots: body.endShots,
        machineId: body.machineId ?? null,
        notes: body.notes,
      },
      auditActorFrom(req),
    )
    void reply.code(201)
    return {
      shift: camel(result.shift as unknown as Record<string, unknown>),
      rollover: result.rollover,
      producedTotal: result.producedTotal,
    }
  })

  const shiftPatchSchema = z
    .object({
      shotsCount: z.number().int().min(0).optional(),
      endShotsAbsolute: z.number().int().min(0).nullable().optional(),
      machineId: z.string().trim().min(1).max(64).nullable().optional(),
      notes: z.string().max(2000).optional(),
    })
    .refine((b) => Object.keys(b).length > 0, 'Nincs módosítandó mező')

  const idParams = z.object({ id: z.string().min(1).max(64) })

  app.patch('/shifts/:id', writeGuard, async (req) => {
    const { id } = idParams.parse(req.params)
    const patch = shiftPatchSchema.parse(req.body)
    const row = getSqlite().prepare(`SELECT * FROM production_shifts WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined
    if (!row) throw new NotFoundError('A műszak nem található.')
    // KÖTELEZŐ verzióellenőrzés az írás előtt: hiányzó fejléc 428, ütközés 409.
    assertVersionMatches(req, { updatedAt: row.updated_at }, camel(row))
    const after = updateShift(row as never, patch, auditActorFrom(req))
    return camel(after as unknown as Record<string, unknown>)
  })

  app.delete('/shifts/:id', adminGuard, async (req, reply) => {
    const { id } = idParams.parse(req.params)
    deleteShift(id, auditActorFrom(req))
    return reply.code(204).send()
  })

  const defectBodySchema = z.object({
    orderId: z.string().trim().min(1).max(64),
    quantity: z.number().int().min(1),
    reason: z.string().trim().min(1).max(500),
    date: isoDateField.optional(),
    shiftId: z.string().trim().min(1).max(64).nullish(),
  })

  app.post('/defects', writeGuard, async (req, reply) => {
    const body = defectBodySchema.parse(req.body)
    const defect = saveDefect(
      {
        orderId: body.orderId,
        quantity: body.quantity,
        reason: body.reason,
        date: body.date,
        shiftId: body.shiftId ?? null,
      },
      auditActorFrom(req),
    )
    void reply.code(201)
    return camel(defect as unknown as Record<string, unknown>)
  })

  const defectPatchSchema = z
    .object({
      quantity: z.number().int().min(1).optional(),
      reason: z.string().trim().min(1).max(500).optional(),
      date: isoDateField.optional(),
    })
    .refine((b) => Object.keys(b).length > 0, 'Nincs módosítandó mező')

  app.patch('/defects/:id', adminGuard, async (req) => {
    const { id } = idParams.parse(req.params)
    const patch = defectPatchSchema.parse(req.body)
    const row = getSqlite().prepare(`SELECT * FROM production_defects WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined
    if (!row) throw new NotFoundError('A selejt-bejegyzés nem található.')
    assertVersionMatches(req, { updatedAt: row.updated_at }, camel(row))
    const after = updateDefect(row as never, patch, auditActorFrom(req))
    return camel(after as unknown as Record<string, unknown>)
  })

  app.delete('/defects/:id', adminGuard, async (req, reply) => {
    const { id } = idParams.parse(req.params)
    deleteDefect(id, auditActorFrom(req))
    return reply.code(204).send()
  })

  /* ======================================================================= *
   * Áttekintő + gyártásvezérlés
   * ======================================================================= */

  /**
   * Az élő nézet rendelései (Felvéve · Gyártásban · Szünetel · Kész)
   * SZERVEREN joinolva, gyártási összesítőkkel. KÉPESSÉG-jog: a belső
   * rendelés-olvasást maga a művelet engedi — az operátornak nem kell
   * `orders` lista-jog. A napi csempék a `today` mezőben.
   */
  app.get('/production/overview', guard, async () => {
    const sqlite = getSqlite()
    const rows = sqlite
      .prepare(
        `SELECT o.id, o.order_number, o.own_order_number, o.status, o.required_date, o.amount_pc,
                o.updated_at, o.product_id, o.product_name, o.designation,
                o.customer_name_snapshot AS customer_name, o.planned_production_hours, p.nest_count
           FROM orders o LEFT JOIN products p ON p.id = o.product_id
          WHERE o.status IN ('Felvéve','Gyártásban','Szünetel','Kész')`,
      )
      .all() as Array<Record<string, unknown>>

    const aggr = sqlite
      .prepare(
        `SELECT order_id, COUNT(*) AS shift_count,
                COALESCE(SUM(shots_count), 0) AS total_shots,
                COALESCE(SUM(produced_quantity), 0) AS produced_total,
                MAX(date) AS last_shift_date
           FROM production_shifts GROUP BY order_id`,
      )
      .all() as Array<{
      order_id: string
      shift_count: number
      total_shots: number
      produced_total: number
      last_shift_date: string
    }>
    const aggrByOrder = new Map(aggr.map((a) => [a.order_id, a]))

    // SELEJT rendelésenként (illesztési vizsgálat, lánc-4). A gyártott darab a
    // műszakokból BRUTTÓ; a selejtet a Gyártás ismeri (saját dialógus, a
    // készletből azonnal le is vonja), a haladás mégis nélküle számolt — a
    // képernyő „elkészült, 1000/1000"-et ünnepelt, miközben 50 db hiányzott,
    // és a hiány először a jegykiállításnál, a raktárban derült ki.
    const selejtek = sqlite
      .prepare(
        `SELECT order_id, COALESCE(SUM(quantity), 0) AS n
           FROM production_defects GROUP BY order_id`,
      )
      .all() as Array<{ order_id: string; n: number }>
    const selejtByOrder = new Map(selejtek.map((d) => [d.order_id, d.n]))

    // Utolsó gép rendelésenként ÉS termékenként (gép-előtöltés) — kis adat,
    // JS-ben összerakva. ponytail: pár száz műszaknál ez pont-művelet; ha
    // valaha lassul, a felső korlát egy window-függvényes SQL.
    const gepesSorok = sqlite
      .prepare(
        `SELECT s.order_id, s.machine_id, o.product_id
           FROM production_shifts s LEFT JOIN orders o ON o.id = s.order_id
          WHERE s.machine_id IS NOT NULL
          ORDER BY s.date ASC, s.shift ASC, s.created_at ASC`,
      )
      .all() as Array<{ order_id: string; machine_id: string; product_id: string | null }>
    const lastMachineByOrder = new Map<string, string>()
    const lastMachineByProduct = new Map<string, string>()
    for (const s of gepesSorok) {
      lastMachineByOrder.set(s.order_id, s.machine_id)
      if (s.product_id !== null) lastMachineByProduct.set(s.product_id, s.machine_id)
    }

    const ma = isoDate(new Date())
    const napi = sqlite
      .prepare(
        `SELECT COALESCE(SUM(shots_count), 0) AS shots,
                COALESCE(SUM(produced_quantity), 0) AS produced,
                COUNT(DISTINCT machine_id) AS active_machines
           FROM production_shifts WHERE date = ?`,
      )
      .get(ma) as { shots: number; produced: number; active_machines: number }
    const napiSelejt = sqlite
      .prepare(`SELECT COALESCE(SUM(quantity), 0) AS n FROM production_defects WHERE date = ?`)
      .get(ma) as { n: number }

    return {
      orders: rows.map((o) => {
        const a = aggrByOrder.get(o.id as string)
        return {
          ...camel(o),
          producedTotal: a?.produced_total ?? 0,
          defectsTotal: selejtByOrder.get(o.id as string) ?? 0,
          shiftCount: a?.shift_count ?? 0,
          totalShots: a?.total_shots ?? 0,
          lastShiftDate: a?.last_shift_date ?? null,
          lastMachineId: lastMachineByOrder.get(o.id as string) ?? null,
          lastMachineIdForProduct: lastMachineByProduct.get(o.product_id as string) ?? null,
        }
      }),
      today: {
        shots: napi.shots,
        produced: napi.produced,
        defects: napiSelejt.n,
        activeMachines: napi.active_machines,
      },
    }
  })

  const orderStatusBodySchema = z.object({
    orderId: z.string().trim().min(1).max(64),
    // CSAK a gyártási állapotok — a szállításiakat az ember lépteti a maga
    // moduljában (53. döntés), ez a végpont nem is fogadja el őket.
    status: z.enum(['Gyártásban', 'Szünetel', 'Kész']),
  })

  app.post('/production/order-status', writeGuard, async (req) => {
    const body = orderStatusBodySchema.parse(req.body)
    const row = getSqlite()
      .prepare(`SELECT * FROM orders WHERE id = ?`)
      .get(body.orderId) as Record<string, unknown> | undefined
    if (!row) throw new NotFoundError('A rendelés nem található.')
    assertVersionMatches(req, { updatedAt: row.updated_at }, camel(row))
    setOrderStatus(
      { id: row.id as string, status: row.status as string, order_number: row.order_number as string },
      body.status,
      auditActorFrom(req),
    )
    const after = getSqlite().prepare(`SELECT * FROM orders WHERE id = ?`).get(body.orderId) as Record<
      string,
      unknown
    >
    return camel(after)
  })
}
