/**
 * Gyártás — olvasó API-váz (9. terv 1. feladata).
 *
 * Ebben a feladatban CSAK a listák élnek (a mutációk a 2. feladat). A lényeg:
 * a `shifts`-lista a SZERVEREN joinolt megjelenítő-mezőkkel tér vissza, mert a
 * `production_shifts.orderId` és `.userId` sima TEXT (nem FK) — a névfeloldás
 * a szerver dolga, törölt/hiányzó hivatkozásnál is (üres string, nem hiba).
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { getSqlite } from '../db/connection.js'
import { buildTestApp } from '../test/helpers.js'

interface Lista {
  items: Record<string, unknown>[]
  total: number
}

/** Vevő + termék + rendelés + gép + user + műszakok — közvetlen INSERT. */
function seed(): void {
  const conn = getSqlite()
  conn.prepare(`insert into customers (id, name) values ('vevo-1', 'Fém Kft.')`).run()
  conn
    .prepare(
      `insert into products (id, customer_id, customer_name_snapshot, product_name)
       values ('termek-1', 'vevo-1', 'Fém Kft.', 'Fedél')`,
    )
    .run()
  conn
    .prepare(
      `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name,
                           designation, order_number, own_order_number)
       values ('rend-1', 'vevo-1', 'Fém Kft.', 'termek-1', 'Fedél', 'F-42', 'MEGR-7', 'SAJAT-1')`,
    )
    .run()
  conn.prepare(`insert into machines (id, name) values ('gep-1', 'Agrati')`).run()
  conn
    .prepare(`insert into users (id, name, role, active) values ('user-1', 'Kovács', 'operator', 1)`)
    .run()

  const shift = conn.prepare(
    `insert into production_shifts (id, order_id, date, shift, shots_count, produced_quantity,
                                    user_id, machine_id, end_shots_absolute)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  shift.run('m-1', 'rend-1', '2026-05-10', 'de', 100, 200, 'user-1', 'gep-1', 5100)
  shift.run('m-2', 'rend-1', '2026-05-11', 'du', 300, 600, 'user-1', 'gep-1', 5400)
  // Árva sor: törölt/hiányzó rendelés, user és gép — a valós adatban is van.
  shift.run('m-arva', 'nincs-rendeles', '2026-06-01', 'de', 50, 50, null, null, null)

  conn
    .prepare(
      `insert into production_defects (id, order_id, quantity, reason, date)
       values ('s-1', 'rend-1', 3, 'sorja', '2026-05-11')`,
    )
    .run()
  conn
    .prepare(
      `insert into production_logs (id, order_id, action, notes)
       values ('l-1', 'rend-1', 'Műszak rögzítés', '')`,
    )
    .run()
}

let app: FastifyInstance

beforeEach(async () => {
  app = await buildTestApp()
  seed()
})

describe('GET /api/v1/shifts', () => {
  it('joinolt megjelenítő-mezőkkel tér vissza: rendelés, vevő, gép, user', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/shifts?orderId=rend-1' })
    expect(res.statusCode).toBe(200)
    const lista = res.json() as Lista
    expect(lista.total).toBe(2)
    const sor = lista.items.find((s) => s.id === 'm-1')
    expect(sor).toMatchObject({
      orderNumber: 'MEGR-7',
      ownOrderNumber: 'SAJAT-1',
      productName: 'Fedél',
      designation: 'F-42',
      customerName: 'Fém Kft.',
      machineName: 'Agrati',
      userName: 'Kovács',
      shotsCount: 100,
      producedQuantity: 200,
    })
  })

  it('törölt/hiányzó rendelés, user és gép: üres string, nem hiba', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/shifts' })
    expect(res.statusCode).toBe(200)
    const arva = (res.json() as Lista).items.find((s) => s.id === 'm-arva')
    expect(arva).toMatchObject({
      orderNumber: '',
      productName: '',
      customerName: '',
      machineName: '',
      userName: '',
    })
  })

  it('szűrés gépre és dátumtartományra', async () => {
    const gep = (
      await app.inject({ method: 'GET', url: '/api/v1/shifts?machineId=gep-1' })
    ).json() as Lista
    expect(gep.total).toBe(2)

    const datum = (
      await app.inject({ method: 'GET', url: '/api/v1/shifts?from=2026-05-11&to=2026-05-11' })
    ).json() as Lista
    expect(datum.total).toBe(1)
    expect(datum.items[0].id).toBe('m-2')
  })

  it('dátum szerint csökkenő a sorrend (napon belül a du előbb)', async () => {
    const lista = (await app.inject({ method: 'GET', url: '/api/v1/shifts' })).json() as Lista
    expect(lista.items.map((s) => s.id)).toEqual(['m-arva', 'm-2', 'm-1'])
  })
})

describe('GET /api/v1/defects és /api/v1/production-logs', () => {
  it('a selejt-lista rendelésre szűrve { items, total }', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/defects?orderId=rend-1' })
    expect(res.statusCode).toBe(200)
    const lista = res.json() as Lista
    expect(lista.total).toBe(1)
    expect(lista.items[0]).toMatchObject({ quantity: 3, reason: 'sorja' })
  })

  it('a termelési napló rendelésre szűrve { items, total }', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/production-logs?orderId=rend-1' })
    expect(res.statusCode).toBe(200)
    const lista = res.json() as Lista
    expect(lista.total).toBe(1)
    expect(lista.items[0]).toMatchObject({ action: 'Műszak rögzítés' })
  })
})

describe('védelem', () => {
  it('munkamenet nélkül 401 — az auth-őr fut előbb', async () => {
    const authApp = await buildTestApp({ auth: true })
    const res = await authApp.inject({ method: 'GET', url: '/api/v1/shifts' })
    expect(res.statusCode).toBe(401)
  })
})
