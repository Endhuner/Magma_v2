/**
 * Rendelés-lista — vevőszűrés a SZERVEREN (4. visszajelzési pont).
 *
 * A felület eddig a betöltött oldalon szűrt vevőre, tehát a vevő rendelései
 * közül is csak azok látszottak, amelyek az első 500 sorba beleestek — és a
 * `total` a szűretlen halmazra vonatkozott, így a csonkolás sem volt mérhető.
 * A szűrésnek ott a helye, ahol az adat van.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { getSqlite } from '../db/connection.js'
import { buildTestApp } from '../test/helpers.js'

interface Lista {
  items: { id: string; customerId: string }[]
  total: number
}

/** Két vevő, két termék, három rendelés — közvetlen INSERT, HTTP-kerülő nélkül. */
function seed(): void {
  const conn = getSqlite()
  for (const [vevo, nev] of [
    ['vevo-1', 'Egyik Kft.'],
    ['vevo-2', 'Másik Kft.'],
  ]) {
    conn.prepare(`insert into customers (id, name) values (?, ?)`).run(vevo, nev)
    conn
      .prepare(
        `insert into products (id, customer_id, customer_name_snapshot, product_name)
         values (?, ?, ?, 'Fedél')`,
      )
      .run(`termek-${vevo}`, vevo, nev)
  }
  for (const [id, vevo] of [
    ['r-1', 'vevo-1'],
    ['r-2', 'vevo-1'],
    ['r-3', 'vevo-2'],
  ]) {
    conn
      .prepare(
        `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name)
         values (?, ?, 'x', ?, 'Fedél')`,
      )
      .run(id, vevo, `termek-${vevo}`)
  }
}

describe('GET /orders?customerId=', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>

  beforeEach(async () => {
    app = await buildTestApp()
    seed()
  })

  it('csak az adott vevő rendeléseit adja vissza — és a `total` is RÁ vonatkozik', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/orders?customerId=vevo-1' })
    expect(res.statusCode).toBe(200)
    const lista = res.json() as Lista
    expect(lista.items.map((s) => s.id).sort()).toEqual(['r-1', 'r-2'])
    // Ez a lényeg: a `total` a SZŰRT halmaz mérete. Enélkül nem lehet
    // megmondani, hogy az összesítő teljes-e (`csonkolasUzenet`).
    expect(lista.total).toBe(2)
  })

  it('vevőszűrő nélkül minden rendelés benne van', async () => {
    const lista = (
      await app.inject({ method: 'GET', url: '/api/v1/orders' })
    ).json() as Lista
    expect(lista.total).toBe(3)
  })

  it('ismeretlen vevő üres listát ad, nem az egészet', async () => {
    const lista = (
      await app.inject({ method: 'GET', url: '/api/v1/orders?customerId=nincs-ilyen' })
    ).json() as Lista
    expect(lista.items).toEqual([])
    expect(lista.total).toBe(0)
  })
})
