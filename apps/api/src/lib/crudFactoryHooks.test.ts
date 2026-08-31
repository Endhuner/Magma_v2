import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { buildTestApp } from '../test/helpers.js'
import { getSqlite } from '../db/connection.js'
import { customers } from '../db/schema.js'
import { customerInsertSchema } from '@produktivpro/contracts'
import { registerCrudRoutes } from './crudFactory.js'
import { ValidationError } from './errors.js'
import { registerErrorHandler, apiNotFoundHandler } from './errorHandler.js'
import { registerRequestContext } from './requestContext.js'

const insertSchema = customerInsertSchema.omit({ id: true, createdAt: true, updatedAt: true })

/**
 * Saját app a horgokkal — a buildTestApp() DB-jét és auth-bypassát használjuk
 * (előbb azt hívjuk, hogy a kapcsolat és a migrált séma létrejöjjön), de a
 * route-okat egy külön példányra tesszük, hogy a resource-név ne ütközzön.
 */
async function buildHookApp(hooks: {
  beforeCreate?: (values: Record<string, unknown>, actor: unknown) => void
  beforeUpdate?: (before: Record<string, unknown>, patch: Record<string, unknown>, actor: unknown) => void
}) {
  await buildTestApp() // DB + migrációk + admin dev-bypass él (a visszatérési értéke itt nem kell)
  const app = Fastify({ logger: false })
  // A helpers.ts regisztrációs mintája: registerErrorHandler (+
  // registerRequestContext), hogy a hibaboríték és a státuszkódok ugyanúgy
  // működjenek. AuthPlugin NEM kell — az admin-jog a helpers config-mockjának
  // devAuthBypass=true-jából jön. A gyár a gyökérre regisztrál, a /api/v1
  // prefixet a hívó adja — pont mint az index.ts-ben és a helpers.ts-ben.
  registerErrorHandler(app)
  app.setNotFoundHandler(apiNotFoundHandler)
  registerRequestContext(app)

  await app.register(
    async (api) => {
      registerCrudRoutes(api, {
        resource: 'hook-customers',
        table: customers,
        insertSchema,
        updateSchema: insertSchema.partial(),
        auditEntity: 'customer',
        nameField: 'name',
        // Az URL-szegmens itt szintetikus, a jogosultság-sora viszont a
        // valódi `customers` (ld. crudFactory `permissionResource`).
        permissionResource: 'customers',
        ...hooks,
      })
    },
    { prefix: '/api/v1' },
  )
  await app.ready()
  return { app }
}

describe('crudFactory — tranzakción belüli horgok', () => {
  it('beforeCreate a beszúrandó értékeket kapja, és lefut', async () => {
    const seen: Array<Record<string, unknown>> = []
    const { app } = await buildHookApp({ beforeCreate: (values) => { seen.push({ ...values }) } })
    const res = await app.inject({
      method: 'POST', url: '/api/v1/hook-customers', payload: { name: 'Horog Kft.' },
    })
    expect(res.statusCode).toBe(201)
    expect(seen).toHaveLength(1)
    expect(seen[0].name).toBe('Horog Kft.')
  })

  it('a beforeCreate dobása a TELJES tranzakciót visszagörgeti — se sor, se audit', async () => {
    const { app } = await buildHookApp({
      beforeCreate: () => { throw new ValidationError('Nem.', { fields: { name: 'Nem.' } }) },
    })
    const res = await app.inject({
      method: 'POST', url: '/api/v1/hook-customers', payload: { name: 'Sosem Kft.' },
    })
    expect(res.statusCode).toBe(400)
    const n = getSqlite().prepare(`SELECT COUNT(*) AS n FROM customers WHERE name = 'Sosem Kft.'`).get() as { n: number }
    expect(n.n).toBe(0)
    const a = getSqlite().prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE entity_name = 'Sosem Kft.'`).get() as { n: number }
    expect(a.n).toBe(0)
  })

  it('beforeUpdate a RÉGI sort és a patch-et kapja, a tranzakción belül', async () => {
    const calls: Array<{ before: unknown; patch: unknown }> = []
    const { app } = await buildHookApp({
      beforeUpdate: (before, patch) => { calls.push({ before: { ...before }, patch: { ...patch } }) },
    })
    const created = await app.inject({
      method: 'POST', url: '/api/v1/hook-customers', payload: { name: 'Régi Kft.' },
    })
    const row = created.json() as { id: string; updatedAt: string }
    const res = await app.inject({
      method: 'PATCH', url: `/api/v1/hook-customers/${row.id}`,
      headers: { 'x-if-unmodified-since': row.updatedAt },
      payload: { name: 'Új Kft.' },
    })
    expect(res.statusCode).toBe(200)
    expect(calls).toHaveLength(1)
    expect((calls[0].before as Record<string, unknown>).name).toBe('Régi Kft.')
    expect((calls[0].patch as Record<string, unknown>).name).toBe('Új Kft.')
  })

  it('a beforeUpdate dobása után a sor változatlan', async () => {
    const { app } = await buildHookApp({
      beforeUpdate: () => { throw new ValidationError('Tilos.', {}) },
    })
    const created = await app.inject({
      method: 'POST', url: '/api/v1/hook-customers', payload: { name: 'Marad Kft.' },
    })
    const row = created.json() as { id: string; updatedAt: string }
    const res = await app.inject({
      method: 'PATCH', url: `/api/v1/hook-customers/${row.id}`,
      headers: { 'x-if-unmodified-since': row.updatedAt },
      payload: { name: 'Nem Marad Kft.' },
    })
    expect(res.statusCode).toBe(400)
    const after = getSqlite().prepare('SELECT name FROM customers WHERE id = ?').get(row.id) as { name: string }
    expect(after.name).toBe('Marad Kft.')
  })

  it(
    'a beforeUpdate gazdagíthatja a patch-et — a származtatott mező a válaszban és az audit-diffben is megjelenik ' +
      '(MEGLÉVŐ viselkedést rögzít: az objektum-mutáció a tx.update előtt fut le, nem új kódot hajt)',
    async () => {
      const { app } = await buildHookApp({
        beforeUpdate: (_before, patch) => { patch.city = 'Származtatott' },
      })
      const created = await app.inject({
        method: 'POST', url: '/api/v1/hook-customers', payload: { name: 'Gazdagított Kft.' },
      })
      const row = created.json() as { id: string; updatedAt: string }
      const res = await app.inject({
        method: 'PATCH', url: `/api/v1/hook-customers/${row.id}`,
        headers: { 'x-if-unmodified-since': row.updatedAt },
        payload: { name: 'Gazdagított Kft. (módosítva)' },
      })
      expect(res.statusCode).toBe(200)
      expect(res.json().city).toBe('Származtatott')

      const afterRow = getSqlite().prepare('SELECT city FROM customers WHERE id = ?').get(row.id) as {
        city: string
      }
      expect(afterRow.city).toBe('Származtatott')

      const auditRow = getSqlite()
        .prepare(
          `SELECT changes FROM audit_log WHERE entity_id = ? AND action = 'update' ORDER BY created_at DESC LIMIT 1`,
        )
        .get(row.id) as { changes: string | null }
      const changes = JSON.parse(auditRow.changes ?? '[]') as Array<{ field: string }>
      expect(changes.some((change) => change.field === 'city')).toBe(true)
    },
  )
})
