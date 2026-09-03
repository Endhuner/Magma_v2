/**
 * /api/v1/inventory — kézzel írt készlet-route-ok + a materials CRUD (10. terv
 * 1. feladat). FIGYELEM: az inventory_items-nek NINCS updatedAt oszlopa — a
 * last_updated a verzió-horgony, a GET-ek updatedAt aliasszal adják vissza.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { DEFAULT_ROLE_PERMISSIONS } from '@produktivpro/contracts'
import { getSqlite } from '../db/connection.js'
import { subscribe, type SseEvent } from '../lib/sseBroadcaster.js'
import { buildTestApp, sessionCookies } from '../test/helpers.js'

let app: FastifyInstance
let admin: Record<string, string>
let operator: Record<string, string>

/** Vevő + termék (küszöbbel) + készlet-tétel + mozgások — közvetlen INSERT. */
function seed(): void {
  const conn = getSqlite()
  conn.prepare(`insert into customers (id, name) values ('vevo-1', 'Seidel')`).run()
  conn
    .prepare(
      `insert into products (id, customer_id, customer_name_snapshot, product_name, drawing_number,
                             nest_count, low_stock_threshold, warehouse)
       values ('termek-1', 'vevo-1', 'Seidel', 'Fedél', 'RSZ-1', 4, 20, 'B raktár')`,
    )
    .run()
  conn
    .prepare(
      `insert into inventory_items
         (id, product_id, product_name, drawing_number, customer_id, customer_name_snapshot,
          quantity, total_shots, item_type, location, last_updated)
       values ('t-a', 'termek-1', 'Fedél', 'RSZ-1', 'vevo-1', 'Seidel', 100, 400, 'termek',
               'A-1-1', '2026-09-01T10:00:00.000Z')`,
    )
    .run()
  const tx = conn.prepare(
    `insert into inventory_transactions (id, inventory_item_id, type, quantity, order_id, shift_id, notes, created_at)
     values (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  tx.run('x-1', 't-a', 'in', 100, null, 'm-1', '', '2026-09-01T08:00:00.000Z')
  tx.run('x-2', 't-a', 'out', 40, 'rend-1', null, 'Szállítólevél — levonás', '2026-09-01T09:00:00.000Z')
  // Árva mozgás: törölt tételre mutat (a v3 törlése nem lomtárazott — 76 ilyen él).
  tx.run('x-arva', 'torolt-tetel', 'in', 5, null, null, '', '2026-09-01T07:00:00.000Z')
}

beforeEach(async () => {
  app = await buildTestApp({ auth: true })
  admin = sessionCookies(app, 'admin')
  operator = sessionCookies(app, 'operator')
  seed()
})

describe('/api/v1/inventory', () => {
  it('GET lista: minden tétel, updatedAt aliasszal (last_updated) és a termék lowStockThreshold-jával', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/inventory', cookies: admin })
    expect(res.statusCode).toBe(200)
    const { items, total } = res.json() as { items: Record<string, unknown>[]; total: number }
    expect(total).toBe(1)
    expect(items[0]).toHaveProperty('updatedAt', '2026-09-01T10:00:00.000Z')
    expect(items[0]).toHaveProperty('lowStockThreshold', 20)
    expect(items[0]).not.toHaveProperty('lastUpdated')
  })

  it('GET lista ?q= : terméknévre, rajzszámra, vevőre és helyre keres', async () => {
    const rajz = await app.inject({ method: 'GET', url: '/api/v1/inventory?q=rsz-1', cookies: admin })
    expect((rajz.json() as { total: number }).total).toBe(1)
    const semmi = await app.inject({ method: 'GET', url: '/api/v1/inventory?q=nincsilyen', cookies: admin })
    expect((semmi.json() as { total: number }).total).toBe(0)
  })

  it('GET /inventory/transactions?itemId= : a tétel mozgásai created_at csökkenő; törölt tételre mutató sor nem hibázik', async () => {
    const res = await app.inject({
      method: 'GET', url: '/api/v1/inventory/transactions?itemId=t-a', cookies: admin,
    })
    expect(res.statusCode).toBe(200)
    const { items } = res.json() as { items: Record<string, unknown>[] }
    expect(items.map((t) => t.id)).toEqual(['x-2', 'x-1'])
    expect(items[0]).toHaveProperty('productName', 'Fedél')

    const arva = await app.inject({
      method: 'GET', url: '/api/v1/inventory/transactions?itemId=torolt-tetel', cookies: admin,
    })
    expect(arva.statusCode).toBe(200)
    const arvaSor = (arva.json() as { items: Record<string, unknown>[] }).items[0]
    expect(arvaSor).toMatchObject({ id: 'x-arva', productName: '' })
  })

  it('POST /inventory/receive → 201; tétel + tx + audit; broadcast a commit után', async () => {
    const kapott: SseEvent[] = []
    const leiratkozas = subscribe((e) => kapott.push(e))
    const res = await app.inject({
      method: 'POST', url: '/api/v1/inventory/receive', cookies: admin,
      payload: { productId: 'termek-1', quantity: 50, location: 'A-2-2', supplier: 'BASF', notes: '' },
    })
    leiratkozas()
    expect(res.statusCode).toBe(201)
    const qty = (getSqlite().prepare(`select quantity from inventory_items where id = 't-a'`).get() as {
      quantity: number
    }).quantity
    expect(qty).toBe(150)
    const auditDb = getSqlite()
      .prepare(`select count(*) as n from audit_log where entity_type = 'inventory' and entity_id = 't-a'`)
      .get() as { n: number }
    expect(auditDb.n).toBeGreaterThan(0)
    expect(kapott.some((e) => e.type === 'inventory' && e.id === 't-a')).toBe(true)
  })

  it('PATCH /inventory/:id (location): fejléc nélkül → 428; elavult → 409 current-tel; jó fejléccel frissül + audit', async () => {
    const nelkul = await app.inject({
      method: 'PATCH', url: '/api/v1/inventory/t-a', cookies: admin, payload: { location: 'B-1-1' },
    })
    expect(nelkul.statusCode).toBe(428)

    const elavult = await app.inject({
      method: 'PATCH', url: '/api/v1/inventory/t-a', cookies: admin,
      headers: { 'x-if-unmodified-since': '2026-08-01T00:00:00.000Z' },
      payload: { location: 'B-1-1' },
    })
    expect(elavult.statusCode).toBe(409)
    expect((elavult.json() as { error: { current?: { updatedAt?: string } } }).error.current?.updatedAt).toBe(
      '2026-09-01T10:00:00.000Z',
    )

    const jo = await app.inject({
      method: 'PATCH', url: '/api/v1/inventory/t-a', cookies: admin,
      headers: { 'x-if-unmodified-since': '2026-09-01T10:00:00.000Z' },
      payload: { location: 'B-1-1' },
    })
    expect(jo.statusCode).toBe(200)
    const valasz = jo.json() as { location: string; updatedAt: string }
    expect(valasz.location).toBe('B-1-1')
    expect(valasz.updatedAt).not.toBe('2026-09-01T10:00:00.000Z')
    const audit = getSqlite()
      .prepare(
        `select changes from audit_log where entity_type = 'inventory' and entity_id = 't-a' order by created_at desc limit 1`,
      )
      .get() as { changes: string }
    expect(audit.changes).toContain('location')
  })

  it('PATCH csak location/notes mezőt fogad (.strict()): quantity-átírás 400', async () => {
    const res = await app.inject({
      method: 'PATCH', url: '/api/v1/inventory/t-a', cookies: admin,
      headers: { 'x-if-unmodified-since': '2026-09-01T10:00:00.000Z' },
      payload: { quantity: 9999 },
    })
    expect(res.statusCode).toBe(400)
  })

  it('DELETE /inventory/:id: lomtárba (trash-sor entity_type=inventory), a tranzakciói MARADNAK (append-only napló)', async () => {
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/inventory/t-a', cookies: admin })
    expect(res.statusCode).toBe(204)
    const trash = getSqlite()
      .prepare(`select entity_type from trash where entity_id = 't-a'`)
      .get() as { entity_type: string } | undefined
    expect(trash?.entity_type).toBe('inventory')
    const txN = (getSqlite()
      .prepare(`select count(*) as n from inventory_transactions where inventory_item_id = 't-a'`)
      .get() as { n: number }).n
    expect(txN).toBe(2)
  })

  it('inventory_transactions-nak nincs mutáló végpontja: DELETE /inventory/transactions/x → 404', async () => {
    const res = await app.inject({
      method: 'DELETE', url: '/api/v1/inventory/transactions/x-1', cookies: admin,
    })
    expect(res.statusCode).toBe(404)
  })

  it('írás inventory:write szinttel; alapból az operátor POST /inventory/receive → 403, mátrixban write-ra állítva → 201', async () => {
    const tiltva = await app.inject({
      method: 'POST', url: '/api/v1/inventory/receive', cookies: operator,
      payload: { productId: 'termek-1', quantity: 10, location: '', supplier: '', notes: '' },
    })
    expect(tiltva.statusCode).toBe(403)

    const mentes = await app.inject({
      method: 'PUT', url: '/api/v1/settings/role-permissions', cookies: admin,
      payload: {
        operator: { ...DEFAULT_ROLE_PERMISSIONS.operator, inventory: 'write' },
        viewer: DEFAULT_ROLE_PERMISSIONS.viewer,
      },
    })
    expect(mentes.statusCode).toBe(200)

    const engedve = await app.inject({
      method: 'POST', url: '/api/v1/inventory/receive', cookies: operator,
      payload: { productId: 'termek-1', quantity: 10, location: '', supplier: '', notes: '' },
    })
    expect(engedve.statusCode).toBe(201)
  })
})

describe('/api/v1/materials — crudFactory', () => {
  it('POST + GET a gyáron át; a createdBy-t semmi nem írja', async () => {
    const uj = await app.inject({
      method: 'POST', url: '/api/v1/materials', cookies: admin,
      payload: { name: 'Z410', type: 'granulátum', supplier: 'BASF', unit: 'kg' },
    })
    expect(uj.statusCode).toBe(201)
    const lista = await app.inject({ method: 'GET', url: '/api/v1/materials', cookies: admin })
    expect(lista.statusCode).toBe(200)
    expect((lista.json() as { total: number }).total).toBe(1)
    const sor = getSqlite().prepare(`select created_by from materials limit 1`).get() as {
      created_by: string | null
    }
    expect(sor.created_by).toBeNull()
  })
})
