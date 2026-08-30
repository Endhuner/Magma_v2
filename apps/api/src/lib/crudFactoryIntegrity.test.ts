/**
 * `_integrity` — a generikus adatintegritás-jelzés a CRUD-gyár kimenetén
 * (spec 3.3 + 3.5 adatintegritás, 3. terv 6. feladat).
 *
 * KÜLÖN fájl a crudFactory.test.ts mellett: az ott mért verzió/audit/lomtár
 * viselkedéstől független, csak a toClient kimenetét méri.
 */
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { buildTestApp } from '../test/helpers.js'
import { getSqlite } from '../db/connection.js'

/** Egy vevő + egy termék direkt SQL-lel — a `*_raw` oszlopokat a POST-séma
 * is elfogadná, de a direkt SQL egyértelműen ETL-írást szimulál. */
function seedProduct(overrides: Record<string, string | number | null>): string {
  const s = getSqlite()
  const customerId = randomUUID()
  const productId = randomUUID()
  s.prepare(`INSERT INTO customers (id, name) VALUES (?, 'Minta Kft.')`).run(customerId)

  const cols = ['id', 'customer_id', 'product_name', ...Object.keys(overrides)]
  const placeholders = cols.map(() => '?').join(', ')
  s.prepare(`INSERT INTO products (${cols.join(', ')}) VALUES (${placeholders})`).run(
    productId,
    customerId,
    'Fedél 42',
    ...Object.values(overrides),
  )
  return productId
}

describe('crudFactory — `_integrity` a sérült *_raw oszlopokra', () => {
  it('nem szám darabsúly esetén a válasz `_integrity`-t kap, a rekord VISSZAMEGY, a mező null', async () => {
    const app = await buildTestApp()
    const productId = seedProduct({ weight_per_piece: null, weight_per_piece_raw: '3,5' })

    const res = await app.inject({ method: 'GET', url: `/api/v1/products/${productId}` })
    expect(res.statusCode).toBe(200)
    const body = res.json()

    expect(body.weightPerPiece).toBeNull()
    expect(body._integrity).toEqual(['weightPerPiece: nem szám ("3,5")'])
  })

  it('ugyanez listánál is — a sérült sor NEM esik ki a listából', async () => {
    const app = await buildTestApp()
    const productId = seedProduct({ weight_per_piece: null, weight_per_piece_raw: '3,5' })

    const res = await app.inject({ method: 'GET', url: '/api/v1/products' })
    expect(res.statusCode).toBe(200)
    const item = res.json().items.find((p: { id: string }) => p.id === productId)

    expect(item).toBeDefined()
    expect(item._integrity).toEqual(['weightPerPiece: nem szám ("3,5")'])
  })

  it('több sérült `*_raw` oszlop → több üzenet egy tömbben', async () => {
    const app = await buildTestApp()
    const productId = seedProduct({
      weight_per_piece: null,
      weight_per_piece_raw: '3,5',
      nest_count: null,
      nest_count_raw: 'négy',
    })

    const res = await app.inject({ method: 'GET', url: `/api/v1/products/${productId}` })
    const body = res.json()

    expect(body._integrity).toContain('weightPerPiece: nem szám ("3,5")')
    expect(body._integrity).toContain('nestCount: nem szám ("négy")')
    expect(body._integrity).toHaveLength(2)
  })

  it('ép rekordnál nincs `_integrity` mező', async () => {
    const app = await buildTestApp()
    const productId = seedProduct({ weight_per_piece: 12.5 })

    const res = await app.inject({ method: 'GET', url: `/api/v1/products/${productId}` })
    const body = res.json()

    expect(body.weightPerPiece).toBe(12.5)
    expect(body._integrity).toBeUndefined()
  })
})
