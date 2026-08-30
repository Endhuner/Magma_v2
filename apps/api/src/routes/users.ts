/**
 * Dolgozók (37. rés: a jelenlét-oldalak dolgozó-választója `GET /users`-t hív).
 *
 * A 37. döntés szerint a CRUD-gyárral megy, `redactOutput`-tal: a `pinHash`
 * SOHA nem hagyja el a szervert. A PIN beállítása nem is ennek a route-nak a
 * dolga — a `pinHash` és a `lastLoginAt` az író sémákból is ki van hagyva,
 * így ezen az úton se beírni, se kiolvasni nem lehet.
 *
 * Mások neve/szerepe/e-mailje admin-adat: minden művelet adminjog (spec 5.5;
 * a belépőképernyő session-mentes listája külön él: `/auth/users-public`).
 */
import type { FastifyInstance } from 'fastify'
import { userInsertSchema } from '@produktivpro/contracts'
import { users } from '../db/schema.js'
import { registerCrudRoutes } from '../lib/crudFactory.js'

const insertSchema = userInsertSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  pinHash: true,
  lastLoginAt: true,
})

export async function usersRoutes(app: FastifyInstance): Promise<void> {
  registerCrudRoutes(app, {
    resource: 'users',
    table: users,
    insertSchema,
    updateSchema: insertSchema.partial(),
    auditEntity: 'user',
    nameField: 'name',
    searchFields: ['name', 'email'],
    sortable: ['name', 'role', 'createdAt', 'updatedAt'],
    defaultSort: 'name',
    permissions: {
      read: ['admin'],
      create: ['admin'],
      update: ['admin'],
      delete: ['admin'],
    },
    redactOutput: ({ pinHash: _pinHash, ...rest }) => rest,
  })
}
