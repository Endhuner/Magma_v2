/**
 * GET /api/v1/labels/overview — etikett-áttekintő (10. terv 6. feladat).
 *
 * KÉPESSÉG-JOG: a `pdf-label: read` önmagában elég (a KIND_READS indoklása —
 * az operátor a címkén amúgy is látja a rendelés/termék/vevő-nevet), az
 * `orders` lista-jog NEM nyílik meg tőle. Az SZL/CMR jelző a
 * `delivery_notes`-ból SZÁRMAZTATOTT — az elavult `orders.delivery_note`/`cmr`
 * héj-mezőt a végpont nem olvassa.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { getSqlite } from '../db/connection.js'
import { buildTestApp, sessionCookies } from '../test/helpers.js'

let app: FastifyInstance
let admin: Record<string, string>
let operator: Record<string, string>
let viewer: Record<string, string>

interface AttekintoSor {
  id: string
  orderNumber: string
  ownOrderNumber: string
  customerName: string
  productName: string
  designation: string
  status: string
  requiredDate: string
  boxesCount: number | null
  palletsCount: number | null
  labelDoneAt: string
  palletLabelDoneAt: string
  updatedAt: string
  szl: boolean
  cmr: boolean
}

/** Vevő + termék + 3 rendelés (egy Számlázva) + SZL- és CMR-jegy — közvetlen INSERT. */
function seed(): void {
  const conn = getSqlite()
  conn.prepare(`insert into customers (id, name) values ('vevo-1', 'Seidel')`).run()
  conn
    .prepare(
      `insert into products (id, customer_id, customer_name_snapshot, product_name, drawing_number)
       values ('termek-1', 'vevo-1', 'Seidel', 'Fedél', 'RSZ-1')`,
    )
    .run()
  const rendeles = conn.prepare(
    `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name,
                         designation, order_number, own_order_number, amount_pc, status,
                         delivery_note, label_done_at, updated_at)
     values (?, 'vevo-1', 'Seidel', 'termek-1', 'Fedél', ?, ?, ?, 100, ?, ?, ?, '2026-09-01T10:00:00.000Z')`,
  )
  // r-1: van SZL-jegye, de az ELAVULT orders.delivery_note mező ÜRES — a jelző
  // ettől még true (a mező már nem forrás).
  rendeles.run('r-1', 'fedél 4f', 'M-001', 'S-9', 'Kész', '', '2026-09-01T08:00:00.000Z')
  // r-2: nincs jegye, viszont az elavult héj-mező KI VAN töltve — a jelző false.
  rendeles.run('r-2', '', 'M-002', '', 'Felvéve', 'SZL0003', '')
  // r-3: Számlázva — a szerver NEM hagyja ki (a lezárt ügy papírjai
  // visszakereshetők); a lista-UI „elrejtés" kapcsolója szűri kliens-oldalon.
  rendeles.run('r-3', '', 'M-003', '', 'Számlázva', '', '')

  const jegy = conn.prepare(
    `insert into delivery_notes (id, type, customer, order_ids) values (?, ?, 'Seidel', ?)`,
  )
  jegy.run('j-szl', 'delivery', '["r-1"]')
  jegy.run('j-cmr', 'cmr', '["r-1","r-x"]')
}

beforeEach(async () => {
  app = await buildTestApp({ auth: true })
  admin = sessionCookies(app, 'admin')
  operator = sessionCookies(app, 'operator')
  viewer = sessionCookies(app, 'viewer')
  seed()
})

describe('GET /api/v1/labels/overview', () => {
  it('pdf-label:read elég hozzá (képesség-jog) — az operátor alapértékkel 200-at kap, orders-jog nélkül', async () => {
    // Kontroll: az operátornak tényleg nincs orders lista-joga.
    const rendelesek = await app.inject({ method: 'GET', url: '/api/v1/orders', cookies: operator })
    expect(rendelesek.statusCode).toBe(403)

    const res = await app.inject({ method: 'GET', url: '/api/v1/labels/overview', cookies: operator })
    expect(res.statusCode).toBe(200)

    // A megtekintő alapértéke pdf-label: none → zárva.
    const nezo = await app.inject({ method: 'GET', url: '/api/v1/labels/overview', cookies: viewer })
    expect(nezo.statusCode).toBe(403)
  })

  it('soronként: rendelés-mezők + labelDoneAt/palletLabelDoneAt + SZÁRMAZTATOTT szl/cmr jelző a delivery_notes-ból', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/labels/overview', cookies: admin })
    expect(res.statusCode).toBe(200)
    const { items } = res.json() as { items: AttekintoSor[] }

    // MINDEN rendelés bent van, a Számlázva is — a valós adatban a 17 jegyes
    // rendelés MIND Számlázva, szerver-oldali kizárással a származtatott
    // SZL/CMR jelző sosem látszana.
    expect(items.map((r) => r.id).sort()).toEqual(['r-1', 'r-2', 'r-3'])

    const sor = items.find((r) => r.id === 'r-1') as AttekintoSor
    // Az elavult orders.delivery_note ÜRESEN is true — a jegy a forrás.
    expect(sor.szl).toBe(true)
    expect(sor.cmr).toBe(true)
    expect(sor).toMatchObject({
      orderNumber: 'M-001',
      ownOrderNumber: 'S-9',
      customerName: 'Seidel',
      productName: 'Fedél',
      designation: 'fedél 4f',
      status: 'Kész',
      labelDoneAt: '2026-09-01T08:00:00.000Z',
      palletLabelDoneAt: '',
    })
    expect(sor.updatedAt).toBeDefined() // a pipa-PATCH verziófejlécéhez

    // r-2: a kitöltött elavult héj-mező ELLENÉRE false — nincs valódi jegye.
    const ures = items.find((r) => r.id === 'r-2') as AttekintoSor
    expect(ures.szl).toBe(false)
    expect(ures.cmr).toBe(false)
  })
})
