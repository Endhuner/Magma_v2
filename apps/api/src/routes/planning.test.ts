/**
 * Gyártástervezés — olvasó lista + drag&drop mutációk (9. terv 1. és 4. feladat).
 *
 * A mutációk lényege: hozzárendelés/mozgatás/levétel EGY tranzakcióban ír
 * (assignment + append-only napló + audit), a napló cache-mezői a naplózás
 * PILLANATÁBAN fagynak, és a rendelés lezárása (Kész/Kiszállítva/Számlázva)
 * SZERVEREN veszi le a gépről — a v3 kliens-oldali fire-and-forget fetch-e
 * árva hozzárendelést hagyhatott.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { DEFAULT_ROLE_PERMISSIONS } from '@produktivpro/contracts'
import { getSqlite } from '../db/connection.js'
import { buildTestApp, sessionCookies } from '../test/helpers.js'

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
  conn.prepare(`insert into machines (id, name) values ('gep-2', 'Engel')`).run()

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

/* ========================================================================= *
 * Mutációk (9. terv 4. feladat)
 * ========================================================================= */

/** Egy gép hozzárendelései [orderId, position] párokban, position-sorrendben. */
function positionsOf(machineId: string): Array<[string, number]> {
  return (
    getSqlite()
      .prepare(
        `select order_id, position from machine_planning_assignments
          where machine_id = ? order by position`,
      )
      .all(machineId) as Array<{ order_id: string; position: number }>
  ).map((r) => [r.order_id, r.position])
}

function assignmentCount(): number {
  return (
    getSqlite().prepare(`select count(*) as n from machine_planning_assignments`).get() as {
      n: number
    }
  ).n
}

/** A napló utolsó (legfrissebb created_at-ú) sora. */
function lastLogRow(): Record<string, unknown> {
  return getSqlite()
    .prepare(`select * from machine_planning_log order by created_at desc, rowid desc limit 1`)
    .get() as Record<string, unknown>
}

describe('gyártástervezés — hozzárendelés és sorrend', () => {
  // A seedben rend-a és rend-b már a gep-1-en van; ide egy harmadik,
  // hozzárendelés nélküli rendelés kell.
  beforeEach(() => {
    getSqlite()
      .prepare(
        `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name,
                             designation, order_number, own_order_number, amount_pc)
         values ('rend-c', 'vevo-1', 'Fém Kft.', 'termek-1', 'Fedél', 'F-42', 'MEGR-3', 'SAJAT-3', 300)`,
      )
      .run()
  })

  it('POST /machine-planning: új hozzárendelés a gép sorának végére, "assigned" napló-sorral', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/machine-planning',
      payload: { orderId: 'rend-c', machineId: 'gep-1' },
    })
    expect(res.statusCode).toBe(201)
    expect(positionsOf('gep-1')).toEqual([
      ['rend-a', 0],
      ['rend-b', 1],
      ['rend-c', 2],
    ])
    const naplo = lastLogRow()
    expect(naplo).toMatchObject({
      action: 'assigned',
      machine_id: 'gep-1',
      order_id: 'rend-c',
      product_name: 'Fedél',
      designation: 'F-42',
      own_order_number: 'SAJAT-3',
      customer: 'Fém Kft.',
    })

    // A cache-mezők a naplózás PILLANATÁBAN fagynak — a rendelés későbbi
    // átírása nem érinti őket.
    getSqlite().prepare(`update orders set product_name = 'Más termék' where id = 'rend-c'`).run()
    expect(lastLogRow().product_name).toBe('Fedél')
  })

  it('másik gépre húzás: a régi sor törlődik, "moved" napló fromMachineId-vel — EGY tranzakcióban', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/machine-planning',
      payload: { orderId: 'rend-a', machineId: 'gep-2' },
    })
    expect(res.statusCode).toBe(200)
    // Egy rendelés egyszerre csak egy gépen — nem marad árva sor.
    expect(assignmentCount()).toBe(2)
    expect(positionsOf('gep-2')).toEqual([['rend-a', 0]])
    expect(lastLogRow()).toMatchObject({
      action: 'moved',
      machine_id: 'gep-2',
      order_id: 'rend-a',
      from_machine_id: 'gep-1',
    })
  })

  it('egy rendelés egyszerre csak egy gépen — a mpa_order_unique_idx a háló', () => {
    // Közvetlen második INSERT ugyanarra a rendelésre constraint-hibát ad.
    expect(() =>
      getSqlite()
        .prepare(
          `insert into machine_planning_assignments (id, machine_id, order_id, position, assigned_at)
           values ('h-dupla', 'gep-2', 'rend-a', 0, '2026-09-02T08:00:00.000Z')`,
        )
        .run(),
    ).toThrow(/UNIQUE/)
  })

  it('PUT /machine-planning/reorder: a teljes orderedIds tömb 0..n position-t kap', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/v1/machine-planning/reorder',
      payload: { machineId: 'gep-1', orderedIds: ['rend-b', 'rend-a'] },
    })
    expect(res.statusCode).toBe(200)
    expect(positionsOf('gep-1')).toEqual([
      ['rend-b', 0],
      ['rend-a', 1],
    ])
    // Gépen belüli átrendezés NEM ír napló-sort (a napló a gép↔rendelés
    // mozgást rögzíti, a v3-ban is így volt).
    expect(lastLogRow().action).not.toBe('reordered')
  })

  it('DELETE /machine-planning/order/:orderId: levétel "removed" napló-sorral', async () => {
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/machine-planning/order/rend-a' })
    expect(res.statusCode).toBe(204)
    expect(positionsOf('gep-1').map(([id]) => id)).toEqual(['rend-b'])
    expect(lastLogRow()).toMatchObject({
      action: 'removed',
      order_id: 'rend-a',
      machine_id: 'gep-1',
      product_name: 'Fedél',
      customer: 'Fém Kft.',
    })

    const nincs = await app.inject({
      method: 'DELETE',
      url: '/api/v1/machine-planning/order/rend-a',
    })
    expect(nincs.statusCode).toBe(404)
  })

  it('a rendelés Kész státuszra váltása az orders PATCH-en SZERVEREN veszi le a gépről', async () => {
    const rendeles = (
      await app.inject({ method: 'GET', url: '/api/v1/orders/rend-a' })
    ).json() as { updatedAt: string }
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/v1/orders/rend-a',
      headers: { 'x-if-unmodified-since': rendeles.updatedAt },
      payload: { status: 'Kész' },
    })
    expect(res.statusCode).toBe(200)
    expect(positionsOf('gep-1').map(([id]) => id)).toEqual(['rend-b'])
    expect(lastLogRow()).toMatchObject({ action: 'removed', order_id: 'rend-a' })
  })

  it('a POST /production/order-status Kész-ága is leveszi a gépről; gép nélküli rendelés váltása nem hibázik', async () => {
    const rendeles = (
      await app.inject({ method: 'GET', url: '/api/v1/orders/rend-a' })
    ).json() as { updatedAt: string }
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/production/order-status',
      headers: { 'x-if-unmodified-since': rendeles.updatedAt },
      payload: { orderId: 'rend-a', status: 'Kész' },
    })
    expect(res.statusCode).toBe(200)
    expect(positionsOf('gep-1').map(([id]) => id)).toEqual(['rend-b'])
    expect(lastLogRow()).toMatchObject({ action: 'removed', order_id: 'rend-a' })

    // Idempotens levétel: hozzárendelés nélküli rendelés státusz-váltása is megy.
    const c = (await app.inject({ method: 'GET', url: '/api/v1/orders/rend-c' })).json() as {
      updatedAt: string
    }
    const resC = await app.inject({
      method: 'POST',
      url: '/api/v1/production/order-status',
      headers: { 'x-if-unmodified-since': c.updatedAt },
      payload: { orderId: 'rend-c', status: 'Kész' },
    })
    expect(resC.statusCode).toBe(200)
  })

  it('a machine_planning_log-nak nincs DELETE végpontja (append-only)', async () => {
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/machine-planning-log/n-1' })
    expect(res.statusCode).toBe(404)
  })
})

describe('gyártástervezés — jogosultság (58. döntés)', () => {
  it('írás csak production-planning: write szinttel; alapból az operátor 403-at kap', async () => {
    const authApp = await buildTestApp({ auth: true })
    seed()
    const admin = sessionCookies(authApp, 'admin')
    const operator = sessionCookies(authApp, 'operator')

    const tiltott = await authApp.inject({
      method: 'POST',
      url: '/api/v1/machine-planning',
      cookies: operator,
      payload: { orderId: 'rend-a', machineId: 'gep-2' },
    })
    expect(tiltott.statusCode).toBe(403)

    // A mátrixban write-ra állítva a kapcsoló VALÓDI: az operátor is húzhat.
    const matrix = await authApp.inject({
      method: 'PUT',
      url: '/api/v1/settings/role-permissions',
      cookies: admin,
      payload: {
        operator: { ...DEFAULT_ROLE_PERMISSIONS.operator, 'production-planning': 'write' },
        viewer: DEFAULT_ROLE_PERMISSIONS.viewer,
      },
    })
    expect(matrix.statusCode).toBe(200)

    const engedett = await authApp.inject({
      method: 'POST',
      url: '/api/v1/machine-planning',
      cookies: operator,
      payload: { orderId: 'rend-a', machineId: 'gep-2' },
    })
    expect(engedett.statusCode).toBe(200)
  })
})
