/**
 * Gépek + karbantartás — tiszta CRUD, a gyárból (9. terv 1. feladata).
 *
 * A gyártás-modul többi táblája (műszak, selejt, napló, tervezés) NEM a gyáré:
 * több-entitásos tranzakciók és append-only táblák — ld. routes/production.ts
 * és routes/planning.ts. A gép-törzs és a karbantartási napló viszont pont az
 * a sima CRUD, amire a gyár való.
 *
 * A karbantartás a `machines` mátrix-sora alá tartozik (permissionResource):
 * egy gép karbantartás-előzménye a gép-törzs része, nem külön fogalom.
 */
import type { FastifyInstance } from 'fastify'
import { machineInsertSchema, machineMaintenanceInsertSchema } from '@produktivpro/contracts'
import { machines, machineMaintenance } from '../db/schema.js'
import { registerCrudRoutes } from '../lib/crudFactory.js'

export async function machinesRoutes(app: FastifyInstance): Promise<void> {
  registerCrudRoutes(app, {
    resource: 'machines',
    table: machines,
    insertSchema: machineInsertSchema.omit({ id: true, createdAt: true, updatedAt: true }),
    updateSchema: machineInsertSchema.omit({ id: true, createdAt: true, updatedAt: true }).partial(),
    auditEntity: 'machine',
    jsonFields: ['oils', 'accessories'], // adat-átjárás; UI nem épül rájuk (YAGNI)
    searchFields: ['name'],
    sortable: ['name', 'createdAt'],
    defaultSort: 'name',
  })
  registerCrudRoutes(app, {
    resource: 'maintenance',
    table: machineMaintenance,
    insertSchema: machineMaintenanceInsertSchema.omit({ id: true, createdAt: true, updatedAt: true }),
    updateSchema: machineMaintenanceInsertSchema
      .omit({ id: true, createdAt: true, updatedAt: true })
      .partial(),
    auditEntity: 'maintenance',
    nameField: 'description',
    dateField: 'nextDueAt',
    sortable: ['nextDueAt', 'performedAt', 'createdAt'],
    defaultSort: 'nextDueAt',
    permissionResource: 'machines', // a karbantartás a gépek mátrix-sora alá tartozik
  })
}
