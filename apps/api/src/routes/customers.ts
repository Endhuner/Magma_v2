/**
 * Vevők — a CRUD-gyár első tényleges hívója.
 *
 *   GET    /api/v1/customers?q=&sort=&limit=&offset=
 *   GET    /api/v1/customers/:id
 *   POST   /api/v1/customers
 *   PATCH  /api/v1/customers/:id      ← KÖTELEZŐ verzió-fejléc
 *   DELETE /api/v1/customers/:id      ← lomtárba
 *
 * Az `insertSchema` a `packages/contracts`-ból generált `customerInsertSchema`
 * — az `id`/`createdAt`/`updatedAt` nélkül, mert azokat a gyár állítja elő.
 * Nincs itt kézzel írt Zod-séma: egyetlen forrás a `db/schema.ts` (00-dontesek.md).
 */
import type { FastifyInstance } from 'fastify'
import { customerInsertSchema } from '@produktivpro/contracts'
import { customers } from '../db/schema.js'
import { registerCrudRoutes } from '../lib/crudFactory.js'

const insertSchema = customerInsertSchema.omit({ id: true, createdAt: true, updatedAt: true })

export async function customersRoutes(app: FastifyInstance): Promise<void> {
  registerCrudRoutes(app, {
    resource: 'customers',
    table: customers,
    insertSchema,
    updateSchema: insertSchema.partial(),
    auditEntity: 'customer',
    nameField: 'name',
    searchFields: ['name', 'city', 'taxNumber', 'email'],
    sortable: ['name', 'city', 'createdAt', 'updatedAt'],
    defaultSort: 'name',
  })
}
