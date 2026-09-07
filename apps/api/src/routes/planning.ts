/**
 * Gyártástervezés — kézzel írt, vékony route-ok (9. terv 1. és 4. feladata).
 *
 *   GET    /api/v1/machine-planning?machineId=      → { items, total }
 *          (position szerint rendezve, joinolt rendelés-mezőkkel)
 *   GET    /api/v1/machine-planning-log?machineId=  → { items, total }
 *          (timestamp csökkenő, limit alap 50)
 *   POST   /api/v1/machine-planning                 → hozzárendelés / áthelyezés
 *   PUT    /api/v1/machine-planning/reorder         → gépen belüli sorrend
 *   DELETE /api/v1/machine-planning/order/:orderId  → levétel a gépről
 *
 * Miért NEM a crudFactory: a tervezés mozgatása/átrendezése tömbös művelet
 * append-only naplóval, a `machine_planning_log` táblának pedig nincs
 * `updatedAt`-ja — a gyár regisztrációkor dobna.
 *
 * Mutáció-szabályok (4. feladat): mindhárom mutáció EGY tranzakcióban ír
 * (hozzárendelés + napló + audit), commit UTÁN broadcast (44. döntés). A napló
 * cache-mezői (productName, designation, ownOrderNumber, customer) a naplózás
 * PILLANATÁBAN fagynak. A gépen belüli átrendezés NEM ír napló-sort — a napló
 * a gép↔rendelés mozgást rögzíti (a v3-ban is így volt). A
 * `plannedHoursOverride`-ot SEMMI nem írja (elfogadott YAGNI). A tranzakción
 * belüli segédek (irTervNaplo, removePlanningForClosedOrder) a
 * `lib/planningService.ts`-ben élnek — a productionService és az orders-horog
 * is hívja őket, route-ból importálni rétegsértés (és Vitest alatt a
 * config-mock elé húzná az authGuards→config láncot).
 *
 * Lomtár-kivételek (kimondva): a `machine_planning_log` append-only — nincs
 * registerTrashable, nincs DELETE végpontja. A `machine_planning_assignments`
 * sem lomtárazódik: a levétel tervezési aktus, a történetét a napló őrzi, a
 * visszaállítás pedig megkerülné a UNIQUE-ellenőrzést (mpa_order_unique_idx).
 */
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { asc, desc, eq, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { getDb, getSqlite } from '../db/connection.js'
import { machinePlanningAssignments, machinePlanningLog, machines, orders } from '../db/schema.js'
import { auditActorFrom, recordAudit } from '../lib/auditService.js'
import { requireAuth } from '../lib/authGuards.js'
import { NotFoundError, withBusyRetry } from '../lib/errors.js'
import { dolgozoNev, requirePermission } from '../lib/permissions.js'
import {
  irTervNaplo,
  kovetkezoPosition,
  removePlanningForClosedOrder,
  type AssignmentRow,
} from '../lib/planningService.js'
import { broadcast } from '../lib/sseBroadcaster.js'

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

/**
 * A gépkártyán nem jelenhet meg lezárt ügy (JOG-4). A halmaz SZŰKEBB, mint a
 * `removePlanningForClosedOrder`-é (az a Kész-t is leveszi): a Kész rendelés az
 * élő nézetben is látszik, tehát a tervezőn sem rejtjük el.
 */
const LEZART_ALLAPOTOK: readonly string[] = ['Kiszállítva', 'Számlázva']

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
        // A gép neve is joinolva: a megfigyelő (production-planning: read)
        // gép-lista-jog nélkül is olvasható kártyát kap — képesség-jog a
        // shifts-lista machineName-precedensével.
        machineName: ures(machines.name),
      })
      .from(machinePlanningAssignments)
      .leftJoin(orders, eq(machinePlanningAssignments.orderId, orders.id))
      .leftJoin(machines, eq(machinePlanningAssignments.machineId, machines.id))
      .where(where)
      .orderBy(asc(machinePlanningAssignments.machineId), asc(machinePlanningAssignments.position))
      .all()

    // ILLESZTÉSI JAVÍTÁS (JOG-4). A tervező ablaka `production-planning: read`
    // jogon nyílik, és joinolt rendelés-adatot ad — vevőt, mennyiséget,
    // határidőt — annak is, akinek az `orders` és a `customers` sora `none`.
    // A /production/overview ugyanezt a képesség-jogot a NÉGY gyártási
    // státuszra szűkíti; itt nem volt szűkítés, tehát mérve három LEZÁRT
    // (Számlázva) rendelés kereskedelmi adata látszott az operátornak. A
    // lezárt rendelés amúgy sem maradhatna a gépen: a státusz-váltás
    // `removePlanningForClosedOrder`-je leveszi — ezek a sorok a szabály
    // előttről ragadtak ott.
    const lathato = items.filter((sor) => !LEZART_ALLAPOTOK.includes(sor.status ?? ''))
    return { items: lathato, total: lathato.length }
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
    // JOG-1: a napló nevesíti, ki mikor mozgatott — a NÉV a `shifts`-szel
    // azonos szabály szerint megy ki (ld. `dolgozoNev`).
    return { items: items.map((sor) => ({ ...sor, userName: dolgozoNev(req, sor.userName) })), total }
  })

  /* ===================================================================== *
   * Mutációk (4. feladat) — az írás a drag&drop, alapból csak admin
   * (58. döntés), a mátrixban megnyitható.
   * ===================================================================== */

  const writeGuard = {
    preHandler: [requireAuth, requirePermission('production-planning', 'write')],
  }

  const assignBodySchema = z.object({
    orderId: z.string().trim().min(1).max(64),
    machineId: z.string().trim().min(1).max(64),
  })

  /** Hozzárendelés vagy áthelyezés — a célgép sorának végére. */
  app.post('/machine-planning', writeGuard, async (req, reply) => {
    const body = assignBodySchema.parse(req.body)
    const actor = auditActorFrom(req)
    const sqlite = getSqlite()
    let created = false
    let logId: string | null = null

    const run = sqlite.transaction((): AssignmentRow => {
      const gep = sqlite.prepare(`select id from machines where id = ?`).get(body.machineId)
      if (!gep) throw new NotFoundError('A gép nem található.')
      const rendeles = sqlite.prepare(`select id from orders where id = ?`).get(body.orderId)
      if (!rendeles) throw new NotFoundError('A rendelés nem található.')

      const existing = sqlite
        .prepare(
          `select id, machine_id, order_id, position from machine_planning_assignments where order_id = ?`,
        )
        .get(body.orderId) as AssignmentRow | undefined
      if (existing && existing.machine_id === body.machineId) return existing // már ott van

      // Áthelyezésnél a régi sor törlődik ÉS az új beszúrás EGY tranzakcióban —
      // a mpa_order_unique_idx a háló, árva sor nem maradhat.
      if (existing) {
        sqlite.prepare(`delete from machine_planning_assignments where id = ?`).run(existing.id)
      }

      const id = randomUUID()
      const now = new Date().toISOString()
      const position = kovetkezoPosition(sqlite, body.machineId)
      sqlite
        .prepare(
          `insert into machine_planning_assignments
             (id, machine_id, order_id, position, assigned_at, created_at, updated_at)
           values (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, body.machineId, body.orderId, position, now, now, now)

      logId = irTervNaplo(
        sqlite,
        existing
          ? { machineId: body.machineId, orderId: body.orderId, action: 'moved', fromMachineId: existing.machine_id }
          : { machineId: body.machineId, orderId: body.orderId, action: 'assigned' },
        actor,
      )
      recordAudit(
        existing
          ? {
              entityType: 'machinePlanning',
              entityId: id,
              entityName: body.orderId,
              action: 'update',
              changes: [
                { field: 'machineId', label: 'Gép', before: existing.machine_id, after: body.machineId },
              ],
              actor,
            }
          : {
              entityType: 'machinePlanning',
              entityId: id,
              entityName: `${body.orderId} → ${body.machineId}`,
              action: 'create',
              actor,
            },
        sqlite,
      )
      created = !existing
      return sqlite
        .prepare(`select id, machine_id, order_id, position from machine_planning_assignments where id = ?`)
        .get(id) as AssignmentRow
    })

    const row = withBusyRetry(() => run.immediate())
    // Broadcast a commit UTÁN (44. döntés).
    if (logId !== null) {
      broadcast('machine-planning', created ? 'create' : 'update', row.id)
      broadcast('machine-planning-log', 'create', logId)
    }
    void reply.code(created ? 201 : 200)
    return { id: row.id, machineId: row.machine_id, orderId: row.order_id, position: row.position }
  })

  const reorderBodySchema = z.object({
    machineId: z.string().trim().min(1).max(64),
    orderedIds: z.array(z.string().trim().min(1).max(64)).min(1).max(200),
  })

  /** Gépen belüli sorrend: a teljes tömb 0..n position-t kap. Napló-sor NINCS. */
  app.put('/machine-planning/reorder', writeGuard, async (req) => {
    const body = reorderBodySchema.parse(req.body)
    const actor = auditActorFrom(req)
    const sqlite = getSqlite()

    const run = sqlite.transaction((): void => {
      const elotte = sqlite
        .prepare(
          `select order_id from machine_planning_assignments where machine_id = ? order by position`,
        )
        .all(body.machineId)
        .map((r) => (r as { order_id: string }).order_id)

      const upd = sqlite.prepare(
        `update machine_planning_assignments set position = ?, updated_at = ?
          where machine_id = ? and order_id = ?`,
      )
      const now = new Date().toISOString()
      body.orderedIds.forEach((orderId, i) => upd.run(i, now, body.machineId, orderId))

      recordAudit(
        {
          entityType: 'machinePlanning',
          entityId: body.machineId,
          entityName: body.machineId,
          action: 'update',
          changes: [
            { field: 'position', label: 'Sorrend', before: elotte.join(', '), after: body.orderedIds.join(', ') },
          ],
          actor,
        },
        sqlite,
      )
    })

    withBusyRetry(() => run.immediate())
    broadcast('machine-planning', 'update', body.machineId)
    return { ok: true }
  })

  const orderParams = z.object({ orderId: z.string().min(1).max(64) })

  /** Levétel a gépről — "removed" napló-sorral. */
  app.delete('/machine-planning/order/:orderId', writeGuard, async (req, reply) => {
    const { orderId } = orderParams.parse(req.params)
    const actor = auditActorFrom(req)
    const sqlite = getSqlite()

    const run = sqlite.transaction((): void => {
      const removed = removePlanningForClosedOrder(orderId, sqlite, actor)
      if (!removed) throw new NotFoundError('A rendelés nincs gépre osztva.')
    })

    withBusyRetry(() => run.immediate())
    broadcast('machine-planning', 'delete', orderId)
    broadcast('machine-planning-log', 'create', orderId)
    return reply.code(204).send()
  })
}
