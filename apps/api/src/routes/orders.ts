/**
 * Rendelések — a CRUD-gyár harmadik tényleges hívója.
 *
 *   GET    /api/v1/orders?q=&from=&to=&status=&sort=&limit=&offset=
 *   GET    /api/v1/orders/:id
 *   POST   /api/v1/orders
 *   PATCH  /api/v1/orders/:id      ← KÖTELEZŐ verzió-fejléc
 *   DELETE /api/v1/orders/:id      ← lomtárba
 *
 * Az `insertSchema` a generált `orderInsertSchema` — `id`/`createdAt`/
 * `updatedAt` nélkül. A `customerId` és a `productId` a sémán keresztül
 * KÖTELEZŐ marad (spec 3.2): a rendelés vagy egy létező termékre mutat, vagy
 * létre sem jön — a hiányzó/hibás hivatkozást az idegenkulcs 409-re fordítja.
 */
import type { FastifyInstance } from 'fastify'
import { orderInsertSchema } from '@produktivpro/contracts'
import { orders } from '../db/schema.js'
import { registerCrudRoutes } from '../lib/crudFactory.js'

const insertSchema = orderInsertSchema.omit({ id: true, createdAt: true, updatedAt: true })

export async function ordersRoutes(app: FastifyInstance): Promise<void> {
  registerCrudRoutes(app, {
    resource: 'orders',
    table: orders,
    insertSchema,
    updateSchema: insertSchema.partial(),
    auditEntity: 'order',
    nameField: 'orderNumber',
    searchFields: ['orderNumber', 'ownOrderNumber', 'designation', 'productName'],
    dateField: 'requiredDate',
    statusField: 'status',
    sortable: ['orderNumber', 'orderDate', 'requiredDate', 'status', 'createdAt', 'updatedAt'],
    defaultSort: '-orderDate',
  })
}
