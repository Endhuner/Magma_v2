/**
 * Termékek — a CRUD-gyár második tényleges hívója.
 *
 *   GET    /api/v1/products?q=&sort=&limit=&offset=
 *   GET    /api/v1/products/:id
 *   POST   /api/v1/products
 *   PATCH  /api/v1/products/:id      ← KÖTELEZŐ verzió-fejléc
 *   DELETE /api/v1/products/:id      ← lomtárba
 *
 * Az `insertSchema` a generált `productInsertSchema` — `id`/`createdAt`/
 * `updatedAt` nélkül, mert azokat a gyár állítja elő.
 */
import type { FastifyInstance } from 'fastify'
import { productInsertSchema } from '@produktivpro/contracts'
import { products } from '../db/schema.js'
import { registerCrudRoutes } from '../lib/crudFactory.js'

const insertSchema = productInsertSchema.omit({ id: true, createdAt: true, updatedAt: true })

export async function productsRoutes(app: FastifyInstance): Promise<void> {
  registerCrudRoutes(app, {
    resource: 'products',
    table: products,
    insertSchema,
    updateSchema: insertSchema.partial(),
    auditEntity: 'product',
    nameField: 'productName',
    searchFields: ['productName', 'drawingNumber', 'articleNumber'],
    sortable: ['productName', 'drawingNumber', 'createdAt', 'updatedAt'],
    defaultSort: 'productName',
  })
}
