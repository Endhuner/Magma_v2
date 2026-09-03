/**
 * Készlet — kézzel írt route-ok + a materials CRUD a gyárból (10. terv
 * 1. feladat).
 *
 * Miért NEM crudFactory az `inventory` (19. döntés precedense): (1) az
 * `inventory_items` táblának NINCS `updatedAt` oszlopa (`last_updated` +
 * `created_at` van) — a gyár regisztrációkor dobna; oszlopot nem veszünk fel
 * egy név-szinonimáért. (2) Minden érdemi mutáció több-írásos tranzakció
 * (bevét = tétel-upsert + tranzakció-sor). A verzió-horgony a `last_updated`:
 * a GET-ek a sort `updatedAt` aliasszal adják vissza, a PATCH pedig
 * `assertVersionMatches(req, { ...row, updatedAt: row.lastUpdated })`-dal
 * ellenőriz — a kliens `useUpdate` gépezete változatlanul működik.
 *
 * Az `inventory_transactions` append-only: nincs mutáló végpontja, kizárólag
 * a szerver írja a mutáló tranzakciókon belül (a `production_logs` precedense).
 *
 * A `materials` viszont tiszta CRUD `updatedAt`-tal → crudFactory. A v3
 * `createdBy`-alapú törlési szabálya („a sajátját bárki törölheti") NEM jön
 * át — a mátrix `materials: write` szintje dönt (a gépek-precedens); a
 * `createdBy` oszlopot semmi nem írja.
 */
import type { FastifyInstance } from 'fastify'
import { and, desc, eq, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { materialInsertSchema } from '@produktivpro/contracts'
import { getDb, getSqlite } from '../db/connection.js'
import { inventoryItems, inventoryTransactions, materials, products } from '../db/schema.js'
import { auditActorFrom, diffChanges, recordAudit } from '../lib/auditService.js'
import { requireAuth } from '../lib/authGuards.js'
import { assertVersionMatches } from '../lib/concurrency.js'
import { likeNeedle, registerCrudRoutes } from '../lib/crudFactory.js'
import { NotFoundError, withBusyRetry } from '../lib/errors.js'
import { receiveInventory } from '../lib/inventoryService.js'
import { requirePermission } from '../lib/permissions.js'
import { broadcast } from '../lib/sseBroadcaster.js'
import { moveToTrash } from '../lib/trashService.js'

const MAX_LIMIT = 500

const listQuerySchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(MAX_LIMIT),
  offset: z.coerce.number().int().min(0).default(0),
})

const txQuerySchema = z.object({
  itemId: z.string().trim().min(1).max(64).optional(),
  orderId: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(100),
  offset: z.coerce.number().int().min(0).default(0),
})

const receiveBodySchema = z
  .object({
    productId: z.string().trim().min(1).max(64),
    quantity: z.number(),
    location: z.string().max(200).optional(),
    supplier: z.string().max(200).optional(),
    notes: z.string().max(2000).optional(),
  })
  .strict()

/** A PATCH csak a helyet és a megjegyzést fogadja — a quantity a mozgásoké. */
const patchBodySchema = z
  .object({
    location: z.string().max(200).optional(),
    notes: z.string().max(2000).optional(),
  })
  .strict()

const idParamsSchema = z.object({ id: z.string().min(1).max(64) })

/** A tétel kliens-alakja: updatedAt = last_updated + a termék küszöbe. */
const ITEM_SELECT = {
  id: inventoryItems.id,
  productId: inventoryItems.productId,
  productName: inventoryItems.productName,
  drawingNumber: inventoryItems.drawingNumber,
  customerId: inventoryItems.customerId,
  customerNameSnapshot: inventoryItems.customerNameSnapshot,
  quantity: inventoryItems.quantity,
  totalShots: inventoryItems.totalShots,
  nestCount: inventoryItems.nestCount,
  itemType: inventoryItems.itemType,
  location: inventoryItems.location,
  notes: inventoryItems.notes,
  createdAt: inventoryItems.createdAt,
  updatedAt: inventoryItems.lastUpdated,
  lowStockThreshold: products.lowStockThreshold,
  warehouse: sql<string>`coalesce(${products.warehouse}, '')`,
}

function loadItemOr404(id: string): Record<string, unknown> {
  const row = getDb().select().from(inventoryItems).where(eq(inventoryItems.id, id)).get() as
    | Record<string, unknown>
    | undefined
  if (!row) throw new NotFoundError('A készlet-tétel nem található.')
  return row
}

/** A nyers Drizzle-sor kliens-alakja (updatedAt aliasszal, lastUpdated nélkül). */
function itemView(row: Record<string, unknown>): Record<string, unknown> {
  const { lastUpdated, ...tobbi } = row
  return { ...tobbi, updatedAt: lastUpdated }
}

export async function inventoryRoutes(app: FastifyInstance): Promise<void> {
  const olvas = { preHandler: [requireAuth, requirePermission('inventory', 'read')] }
  const ir = { preHandler: [requireAuth, requirePermission('inventory', 'write')] }

  // ---------- LISTA ----------
  app.get('/inventory', olvas, async (req) => {
    const query = listQuerySchema.parse(req.query)
    const conditions: SQL[] = []
    if (query.q !== undefined) {
      const needle = likeNeedle(query.q)
      conditions.push(
        or(
          sql`lower(${inventoryItems.productName}) LIKE ${needle} ESCAPE '\\'`,
          sql`lower(${inventoryItems.drawingNumber}) LIKE ${needle} ESCAPE '\\'`,
          sql`lower(${inventoryItems.customerNameSnapshot}) LIKE ${needle} ESCAPE '\\'`,
          sql`lower(${inventoryItems.location}) LIKE ${needle} ESCAPE '\\'`,
        ) as SQL,
      )
    }
    const where = conditions.length > 0 ? and(...conditions) : undefined

    const db = getDb()
    const totalRow = db
      .select({ total: sql<number>`count(*)` })
      .from(inventoryItems)
      .where(where)
      .get() as { total: number } | undefined

    const items = db
      .select(ITEM_SELECT)
      .from(inventoryItems)
      .leftJoin(products, eq(inventoryItems.productId, products.id))
      .where(where)
      .orderBy(inventoryItems.productName)
      .limit(query.limit)
      .offset(query.offset)
      .all()

    return { items, total: totalRow?.total ?? 0 }
  })

  // ---------- MOZGÁSOK (append-only napló — csak olvasás) ----------
  app.get('/inventory/transactions', olvas, async (req) => {
    const query = txQuerySchema.parse(req.query)
    const conditions: SQL[] = []
    if (query.itemId !== undefined) conditions.push(eq(inventoryTransactions.inventoryItemId, query.itemId))
    if (query.orderId !== undefined) conditions.push(eq(inventoryTransactions.orderId, query.orderId))
    const where = conditions.length > 0 ? and(...conditions) : undefined

    const items = getDb()
      .select({
        id: inventoryTransactions.id,
        inventoryItemId: inventoryTransactions.inventoryItemId,
        type: inventoryTransactions.type,
        quantity: inventoryTransactions.quantity,
        orderId: inventoryTransactions.orderId,
        shiftId: inventoryTransactions.shiftId,
        notes: inventoryTransactions.notes,
        userId: inventoryTransactions.userId,
        createdAt: inventoryTransactions.createdAt,
        // Törölt (árva) tételnél üres string — a kliens „— törölt tétel"-t ír.
        productName: sql<string>`coalesce(${inventoryItems.productName}, '')`,
      })
      .from(inventoryTransactions)
      .leftJoin(inventoryItems, eq(inventoryTransactions.inventoryItemId, inventoryItems.id))
      .where(where)
      .orderBy(desc(inventoryTransactions.createdAt))
      .limit(query.limit)
      .offset(query.offset)
      .all()

    return { items }
  })

  // ---------- RAKTÁRI BEVÉT ----------
  app.post('/inventory/receive', ir, async (req, reply) => {
    const input = receiveBodySchema.parse(req.body)
    const result = receiveInventory(input, auditActorFrom(req))
    // Kiadás CSAK a sikeres commit után (44. döntés).
    broadcast('inventory', result.created ? 'create' : 'update', result.itemId)
    void reply.code(201)
    return itemView(loadItemOr404(result.itemId))
  })

  // ---------- HELY / MEGJEGYZÉS ----------
  app.patch('/inventory/:id', ir, async (req) => {
    const { id } = idParamsSchema.parse(req.params)
    const patch = patchBodySchema.parse(req.body)
    const before = loadItemOr404(id)

    // A verzió-horgony a last_updated — a kliens updatedAt-ként látja.
    assertVersionMatches(req, { ...before, updatedAt: before.lastUpdated }, itemView(before))

    const sqlite = getSqlite()
    const actor = auditActorFrom(req)
    const after = withBusyRetry(() =>
      sqlite.transaction((): Record<string, unknown> => {
        sqlite
          .prepare(
            `UPDATE inventory_items
                SET location = COALESCE(?, location), notes = COALESCE(?, notes), last_updated = ?
              WHERE id = ?`,
          )
          .run(patch.location ?? null, patch.notes ?? null, new Date().toISOString(), id)
        const updated = loadItemOr404(id)
        recordAudit(
          {
            entityType: 'inventory',
            entityId: id,
            entityName: String(updated.productName ?? ''),
            action: 'update',
            changes: diffChanges('inventory', before, updated, ['id', 'createdAt', 'lastUpdated']),
            actor,
          },
          sqlite,
        )
        return updated
      }).immediate(),
    )

    broadcast('inventory', 'update', id)
    return itemView(after)
  })

  // ---------- TÖRLÉS (lomtárba; a tranzakció-napló MARAD) ----------
  app.delete('/inventory/:id', ir, async (req, reply) => {
    const { id } = idParamsSchema.parse(req.params)
    withBusyRetry(() => moveToTrash({ entityType: 'inventory', entityId: id, actor: auditActorFrom(req) }))
    broadcast('inventory', 'delete', id)
    return reply.code(204).send()
  })

  // ---------- ANYAG-TÖRZSLISTA (tiszta CRUD a gyárból) ----------
  registerCrudRoutes(app, {
    resource: 'materials',
    table: materials,
    insertSchema: materialInsertSchema.omit({ id: true, createdAt: true, updatedAt: true, createdBy: true }),
    updateSchema: materialInsertSchema
      .omit({ id: true, createdAt: true, updatedAt: true, createdBy: true })
      .partial(),
    auditEntity: 'material',
    searchFields: ['name', 'type', 'supplier'],
    sortable: ['name', 'createdAt'],
    defaultSort: 'name',
  })
}
