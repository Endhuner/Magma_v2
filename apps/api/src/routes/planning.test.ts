/**
 * Gyártástervezés — olvasó API-váz (9. terv 1. feladata).
 *
 * Ebben a feladatban CSAK a két lista él (a mutációk a 4. feladat): a
 * hozzárendelések position-sorrendben, joinolt rendelés-mezőkkel, és az
 * append-only napló timestamp szerint csökkenően.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { getSqlite } from '../db/connection.js'
import { buildTestApp } from '../test/helpers.js'

interface Lista {
  items: Record<string, unknown>[]
  total: number
}

function seed(): void {
  const conn = getSqlite()
  conn.prepare(`insert into customers (id, name) values ('vevo-1', 'Fém Kft.')`).run()
  conn
    .prepare(
      `insert into products (id, customer_id, customer_name_snapshot, product_name)
       values ('termek-1', 'vevo-1', 'Fém Kft.', 'Fedél')`,
    )
    .run()
  const order = conn.prepare(
    `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name,
                         order_number, amount_pc, required_date, planned_production_hours)
     values (?, 'vevo-1', 'Fém Kft.', 'termek-1', 'Fedél', ?, ?, ?, ?)`,
  )
  order.run('rend-a', 'MEGR-1', 1000, '2026-09-20', 16)
  order.run('rend-b', 'MEGR-2', 500, '2026-09-10', 8)
  conn.prepare(`insert into machines (id, name) values ('gep-1', 'Agrati')`).run()

  const assign = conn.prepare(
    `insert into machine_planning_assignments (id, machine_id, order_id, position, assigned_at)
     values (?, 'gep-1', ?, ?, '2026-09-01T08:00:00.000Z')`,
  )
  // Szándékosan fordított beszúrási sorrend — a position dönt, nem az INSERT.
  assign.run('h-b', 'rend-b', 1)
  assign.run('h-a', 'rend-a', 0)

  const log = conn.prepare(
    `insert into machine_planning_log (id, machine_id, order_id, action, timestamp)
     values (?, 'gep-1', 'rend-a', 'assigned', ?)`,
  )
  log.run('n-1', '2026-09-01T08:00:00.000Z')
  log.run('n-2', '2026-09-01T09:00:00.000Z')
  log.run('n-3', '2026-09-01T10:00:00.000Z')
}

let app: FastifyInstance

beforeEach(async () => {
  app = await buildTestApp()
  seed()
})

describe('GET /api/v1/machine-planning', () => {
  it('position szerint rendezve, joinolt rendelés-mezőkkel', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/machine-planning?machineId=gep-1' })
    expect(res.statusCode).toBe(200)
    const lista = res.json() as Lista
    expect(lista.total).toBe(2)
    expect(lista.items.map((s) => s.orderId)).toEqual(['rend-a', 'rend-b'])
    expect(lista.items[0]).toMatchObject({
      orderNumber: 'MEGR-1',
      productName: 'Fedél',
      customerName: 'Fém Kft.',
      amountPc: 1000,
      requiredDate: '2026-09-20',
      plannedProductionHours: 16,
      status: 'Felvéve',
    })
  })

  it('szűrő nélkül is megy — minden gép hozzárendelése', async () => {
    const lista = (
      await app.inject({ method: 'GET', url: '/api/v1/machine-planning' })
    ).json() as Lista
    expect(lista.total).toBe(2)
  })
})

describe('GET /api/v1/machine-planning-log', () => {
  it('timestamp szerint csökkenő, limit alap 50', async () => {
    // 50 fölé töltjük, hogy az alap limit mérhető legyen.
    const conn = getSqlite()
    const log = conn.prepare(
      `insert into machine_planning_log (id, machine_id, order_id, action, timestamp)
       values (?, 'gep-1', 'rend-b', 'removed', ?)`,
    )
    for (let i = 0; i < 52; i++) log.run(`t-${i}`, `2026-09-02T${String(10 + (i % 12)).padStart(2, '0')}:00:00.000Z`)

    const res = await app.inject({
      method: 'GET', url: '/api/v1/machine-planning-log?machineId=gep-1',
    })
    expect(res.statusCode).toBe(200)
    const lista = res.json() as Lista
    expect(lista.total).toBe(55)
    expect(lista.items).toHaveLength(50)
    // Csökkenő sorrend: minden elem timestampje >= a következőé.
    const idok = lista.items.map((s) => s.timestamp as string)
    expect([...idok].sort().reverse()).toEqual(idok)
  })
})

describe('védelem', () => {
  it('munkamenet nélkül 401', async () => {
    const authApp = await buildTestApp({ auth: true })
    const res = await authApp.inject({ method: 'GET', url: '/api/v1/machine-planning' })
    expect(res.statusCode).toBe(401)
  })
})
