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
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { and, desc, eq, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import {
  computeConsumptionKg,
  isoDate,
  materialInsertSchema,
  materialNameMatches,
  type MaterialProductLike,
  type MaterialShiftLike,
} from '@produktivpro/contracts'
import { getDb, getSqlite } from '../db/connection.js'
import { inventoryItems, inventoryTransactions, materials, products } from '../db/schema.js'
import { getMaterialBookedThrough, saveMaterialBookedThrough } from '../lib/appSettings.js'
import { auditActorFrom, diffChanges, recordAudit } from '../lib/auditService.js'
import { requireAuth } from '../lib/authGuards.js'
import { assertVersionMatches } from '../lib/concurrency.js'
import { likeNeedle, registerCrudRoutes } from '../lib/crudFactory.js'
import { NotFoundError, ValidationError, withBusyRetry } from '../lib/errors.js'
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

// Két ág: 'termek' (alapértelmezés) productId-val, 'alapanyag' névvel — az
// ág-kötelmeket a receiveInventory ellenőrzi (fields-hibával).
const receiveBodySchema = z
  .object({
    itemType: z.enum(['termek', 'alapanyag']).default('termek'),
    productId: z.string().trim().max(64).optional(),
    materialName: z.string().trim().max(200).optional(),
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

/** Anyag-művelet (63. döntés): bevét / visszaolvasztás hozzáad, leltár ABSZOLÚT. */
const materialActionSchema = z
  .object({
    itemId: z.string().trim().min(1).max(64),
    kind: z.enum(['bevet', 'visszaolvasztas', 'leltar']),
    kg: z.number().finite(),
  })
  .strict()

/** Egy tizedesre kerekítés — a kg-mennyiségek közös pontossága (v3-minta). */
function round1(n: number): number {
  return Math.round(n * 10) / 10
}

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

  // ---------- ALAPANYAG-TÁROLÓ: ÉLŐ BECSLÉS (63. döntés) ----------
  //
  // A SZERVER számol (képesség-jog): a műszak/termék-olvasás a művelet része,
  // a hívónak nem kell orders/products lista-jog. Becslés tételenként:
  // becsült = könyvelt kg − a vízválasztó (material-booked-through) UTÁNI
  // műszakok fogyása. Üres vízválasztó = MA — új tétel nem megy azonnal
  // mínuszba a régi műszakok miatt.
  app.get('/inventory/material-status', olvas, async (req) => {
    const sqlite = getSqlite()
    const anyagok = sqlite
      .prepare(
        `SELECT id, product_name, quantity FROM inventory_items
          WHERE item_type = 'alapanyag' ORDER BY product_name`,
      )
      .all() as Array<{ id: string; product_name: string; quantity: number }>
    if (anyagok.length === 0) return { items: [] }

    const ma = isoDate(new Date())
    const vizvalaszto = getMaterialBookedThrough(req.log)
    const hatarok = anyagok.map((a) => vizvalaszto[a.id] ?? ma)

    const termekek = sqlite
      .prepare(
        `SELECT id, material, nest_count AS nestCount, weight_per_piece AS weightPerPieceG,
                spru_weight AS spruWeightG
           FROM products WHERE material <> ''`,
      )
      .all() as Array<MaterialProductLike & { material: string }>

    // Egy lekérdezés a legkorábbi vízválasztótól; a tételenkénti (>) szűrést a
    // számítómag végzi. 4 tételnél és pár száz műszaknál bőven elég.
    const muszakok = sqlite
      .prepare(
        `SELECT o.product_id AS productId, s.date, s.shots_count AS shotsCount,
                s.nest_count AS nestCount
           FROM production_shifts s JOIN orders o ON o.id = s.order_id
          WHERE s.date > ?`,
      )
      .all(hatarok.reduce((a, b) => (a < b ? a : b))) as MaterialShiftLike[]

    const utolsoLeltar = sqlite.prepare(
      `SELECT max(created_at) AS at FROM inventory_transactions
        WHERE inventory_item_id = ? AND notes LIKE '[leltár]%'`,
    )

    const items = anyagok.map((anyag, i) => {
      const unbooked = computeConsumptionKg(anyag.product_name, muszakok, termekek, {
        afterDate: hatarok[i],
      })
      return {
        itemId: anyag.id,
        name: anyag.product_name,
        bookedKg: anyag.quantity,
        unbookedConsumptionKg: unbooked,
        estimatedKg: round1(anyag.quantity - unbooked),
        lastStocktakeAt: (utolsoLeltar.get(anyag.id) as { at: string | null }).at,
        matchedProductCount: termekek.filter((t) => materialNameMatches(anyag.product_name, t.material))
          .length,
      }
    })
    return { items }
  })

  // ---------- ALAPANYAG-MŰVELET: bevét / visszaolvasztás / leltár ----------
  app.post('/inventory/material-action', ir, async (req) => {
    const input = materialActionSchema.parse(req.body)
    const kg = round1(input.kg)
    if (input.kind === 'leltar' ? !(kg >= 0) : !(kg > 0)) {
      throw new ValidationError('A megadott mennyiség érvénytelen.', {
        fields: {
          kg: input.kind === 'leltar' ? 'A mért készlet nem lehet negatív.' : 'Adj meg 0-nál nagyobb kg-ot.',
        },
      })
    }

    const sqlite = getSqlite()
    const actor = auditActorFrom(req)
    withBusyRetry(() =>
      sqlite.transaction(() => {
        const tetel = sqlite
          .prepare(`SELECT id, product_name, quantity, item_type FROM inventory_items WHERE id = ?`)
          .get(input.itemId) as
          | { id: string; product_name: string; quantity: number; item_type: string }
          | undefined
        if (!tetel) throw new NotFoundError('A készlet-tétel nem található.')
        if (tetel.item_type !== 'alapanyag') {
          throw new ValidationError('Anyag-művelet csak alapanyag-tételen végezhető.', {
            fields: { itemId: 'Ez a tétel nem alapanyag.' },
          })
        }

        const now = new Date().toISOString()
        let ujMennyiseg: number
        let txType: 'in' | 'adjustment'
        let txQuantity: number
        let notes: string
        if (input.kind === 'leltar') {
          // A leltár ABSZOLÚT: a mért kg lesz a készlet. A tranzakció-sor a v3-tól
          // ELTÉRŐEN az előjeles ELTÉRÉST tárolja (a v3 a mért abszolútot írta be) —
          // így a tárolt mennyiség == Σ tranzakció összefüggés a leltáron át is áll.
          ujMennyiseg = kg
          txType = 'adjustment'
          txQuantity = round1(kg - tetel.quantity)
          notes = `[leltár] Mért készlet: ${kg} kg (eltérés a könyvelthez: ${txQuantity > 0 ? '+' : ''}${txQuantity} kg)`
        } else {
          ujMennyiseg = round1(tetel.quantity + kg)
          txType = 'in'
          const cimke =
            input.kind === 'bevet' ? '[bevét] Anyag bevételezés' : '[visszaolvasztás] Visszaolvasztás bevét'
          txQuantity = kg
          notes = `${cimke}: ${kg} kg`
        }

        sqlite
          .prepare(`UPDATE inventory_items SET quantity = ?, last_updated = ? WHERE id = ?`)
          .run(ujMennyiseg, now, tetel.id)
        sqlite
          .prepare(
            `INSERT INTO inventory_transactions (id, inventory_item_id, type, quantity, order_id, shift_id, notes, user_id, created_at)
             VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?)`,
          )
          .run(randomUUID(), tetel.id, txType, txQuantity, notes, actor.userId, now)

        // Leltár után a becslés tiszta lapról indul: a vízválasztó a MAI napra
        // áll (writeSetting — nested tranzakcióként savepoint, audit-sorral).
        if (input.kind === 'leltar') {
          saveMaterialBookedThrough(
            { ...getMaterialBookedThrough(req.log), [tetel.id]: isoDate(new Date()) },
            actor,
          )
        }

        recordAudit(
          {
            entityType: 'inventory',
            entityId: tetel.id,
            entityName: tetel.product_name,
            action: 'update',
            changes: diffChanges(
              'inventory',
              { quantity: tetel.quantity },
              { quantity: ujMennyiseg },
            ),
            actor,
          },
          sqlite,
        )
      }).immediate(),
    )

    broadcast('inventory', 'update', input.itemId)
    return itemView(loadItemOr404(input.itemId))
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
