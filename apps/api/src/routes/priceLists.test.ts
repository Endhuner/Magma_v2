/**
 * /api/v1/price-lists — árlista-CRUD a gyárral + két SZÁMÍTOTT olvasó
 * (11. terv 1. feladat; 66–68. döntés).
 *
 * A seed a VALÓS élő adat kicsinyített mása: Ela (90ZA-B001-06, súly 14,85 g,
 * alapár 20,89 €/100 db, burn 0,06, MPB 2,33, MP 3,35) — pont az a sor,
 * aminek a munkadíja a spec 10.7 invariánsa (0,172223 €/db) —, plusz a Systec
 * két eldönthetetlen jelöltje és egy cikkszám nélküli sor.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { getSqlite } from '../db/connection.js'
import { buildTestApp } from '../test/helpers.js'
import { PRICE_LIST_MAX_ITEMS, PRICE_LIST_MAX_MP_HISTORY } from '@produktivpro/contracts'

let app: FastifyInstance

const ELA_TETELEK = [
  { partNumber: '90ZA-B001-06', name: 'zárbetét - 3mm', lotSize: '', weightG: 14.85, basePricePer100Eur: 20.89 },
  { partNumber: 'CSAK-ARLISTA', name: 'nincs terméke', lotSize: '', weightG: 10, basePricePer100Eur: 12 },
]

const SYSTEC_TETELEK = [
  { partNumber: '6.50.10.00.20-W1L+R', name: 'Verdrehsicherung W1L-S6 (31102015)', lotSize: '5000', weightG: 54.1, basePricePer100Eur: 36 },
  { partNumber: '6.50.10.00.20-W1L+R', name: 'Verdrehsicherung W1R-S6 (31102006)', lotSize: '5000', weightG: 54.1, basePricePer100Eur: 36 },
  { partNumber: '37409035', name: 'Euroloc 3 sperrhacken Zn M(E208)', lotSize: '10000', weightG: 18.5, basePricePer100Eur: 12 },
  { partNumber: '', name: 'Euroloc 3 sperrhacken Zn M(E208)', lotSize: '10000', weightG: 18.5, basePricePer100Eur: 12 },
]

/** Vevők, termékek, rendelések és a két árlista — közvetlen INSERT. */
function seed(): void {
  const c = getSqlite()
  c.prepare(`insert into customers (id, name) values ('vevo-ela', 'Ela Solutions Kft.')`).run()
  c.prepare(`insert into customers (id, name) values ('vevo-sys', 'Systec Pos-Technology Gmbh')`).run()

  const termek = c.prepare(
    `insert into products (id, customer_id, customer_name_snapshot, product_name, drawing_number, weight_per_piece)
     values (?, ?, ?, ?, ?, ?)`,
  )
  // A terméktörzsben MÁS a megnevezés és a súly, mint az árlistában — így
  // látszik, hogy a szerver tényleg a törzsből old fel (linked = true).
  termek.run('term-ela', 'vevo-ela', 'Ela Solutions Kft.', 'zárbetét - 3mm (törzs)', '90ZA-B001-06', 14.85)
  termek.run('term-sys', 'vevo-sys', 'Systec Pos-Technology Gmbh', 'Euroloc 3', '37409035', 18.5)

  const rendeles = c.prepare(
    `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name, order_number, amount_pc, status)
     values (?, ?, ?, ?, ?, ?, ?, 'Felvéve')`,
  )
  rendeles.run('rend-ela', 'vevo-ela', 'Ela Solutions Kft.', 'term-ela', '90ZA-B001-06', 'MEGR-1', 1000)
  rendeles.run('rend-sys', 'vevo-sys', 'Systec Pos-Technology Gmbh', 'term-sys', '37409035', 'MEGR-2', 500)
  // Párosítatlan: a rajzszámra nincs árlista-tétel.
  rendeles.run('rend-nincs', 'vevo-ela', 'Ela Solutions Kft.', 'term-ela', 'NINCS-ILYEN', 'MEGR-3', 100)

  const arlista = c.prepare(
    `insert into price_lists (id, customer_name, customer_id, burn_rate, mpb_eur_per_kg, current_mp_eur_per_kg, items, mp_history)
     values (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  arlista.run('pl-ela', 'Ela', 'vevo-ela', 0.06, 2.33, 3.35, JSON.stringify(ELA_TETELEK),
    JSON.stringify([{ label: 'Import (Excel 2026 prices)', mp: 3.35, setAt: '2026-07-11' }]))
  arlista.run('pl-sys', 'Systec', 'vevo-sys', 0.05, 1.53, 3.35, JSON.stringify(SYSTEC_TETELEK), '[]')
}

beforeEach(async () => {
  app = await buildTestApp()
  seed()
})

interface RowsValasz {
  rows: Array<Record<string, unknown>>
  lists: Array<Record<string, unknown>>
}

async function rows(): Promise<RowsValasz> {
  const res = await app.inject({ method: 'GET', url: '/api/v1/price-lists/rows' })
  expect(res.statusCode).toBe(200)
  return res.json() as RowsValasz
}

describe('/api/v1/price-lists (crudFactory)', () => {
  it('GET lista: a 2 árlista, az items JSON-ként (nem stringként) deszerializálva', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/price-lists' })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { total: number; items: Array<Record<string, unknown>> }
    expect(body.total).toBe(2)
    expect(Array.isArray(body.items[0].items)).toBe(true)
    expect(Array.isArray(body.items[0].mpHistory)).toBe(true)
  })

  it('PATCH currentMpEurPerKg: fejléc nélkül 428, elavult fejléc 409 + current, jóval 200', async () => {
    const nelkul = await app.inject({
      method: 'PATCH', url: '/api/v1/price-lists/pl-ela', payload: { currentMpEurPerKg: 4 },
    })
    expect(nelkul.statusCode).toBe(428)

    const elavult = await app.inject({
      method: 'PATCH', url: '/api/v1/price-lists/pl-ela',
      headers: { 'x-if-unmodified-since': '2000-01-01T00:00:00.000Z' },
      payload: { currentMpEurPerKg: 4 },
    })
    expect(elavult.statusCode).toBe(409)
    expect(elavult.json().error.current).toBeDefined()

    const mostani = (
      getSqlite().prepare(`select updated_at as u from price_lists where id = 'pl-ela'`).get() as { u: string }
    ).u
    const jo = await app.inject({
      method: 'PATCH', url: '/api/v1/price-lists/pl-ela',
      headers: { 'x-if-unmodified-since': mostani },
      payload: { currentMpEurPerKg: 4 },
    })
    expect(jo.statusCode).toBe(200)
    expect(jo.json().currentMpEurPerKg).toBe(4)

    const audit = getSqlite()
      .prepare(`select count(*) as n from audit_log where entity_type = 'priceList' and entity_id = 'pl-ela'`)
      .get() as { n: number }
    expect(audit.n).toBe(1)
  })

  /**
   * A bizalmi határ a SZERVER: a kliens `mpErvenyes` őre a felületen zár, de a
   * negatív anyagár PÉNZÜGYI adatot rontana — negatív korrekció, negatív
   * darabár. A route-nak magának kell visszautasítania.
   */
  it('PATCH currentMpEurPerKg: NEGATÍV érték → 400, és a DB értéke nem változik', async () => {
    const mostani = (
      getSqlite().prepare(`select updated_at as u from price_lists where id = 'pl-ela'`).get() as { u: string }
    ).u
    const res = await app.inject({
      method: 'PATCH', url: '/api/v1/price-lists/pl-ela',
      headers: { 'x-if-unmodified-since': mostani },
      payload: { currentMpEurPerKg: -5 },
    })
    expect(res.statusCode).toBe(400)

    const utana = getSqlite()
      .prepare(`select current_mp_eur_per_kg as mp from price_lists where id = 'pl-ela'`)
      .get() as { mp: number }
    expect(utana.mp).toBe(3.35)
  })

  it('PATCH mpbEurPerKg / burnRate: negatív → 400 (ugyanaz a pénzügyi határ)', async () => {
    const mostani = (
      getSqlite().prepare(`select updated_at as u from price_lists where id = 'pl-ela'`).get() as { u: string }
    ).u
    for (const rossz of [{ mpbEurPerKg: -1 }, { burnRate: -0.5 }]) {
      const res = await app.inject({
        method: 'PATCH', url: '/api/v1/price-lists/pl-ela',
        headers: { 'x-if-unmodified-since': mostani },
        payload: rossz,
      })
      expect(res.statusCode).toBe(400)
    }
  })

  it('PATCH items: érvénytelen tétel (basePricePer100Eur szöveg) → 400', async () => {
    const mostani = (
      getSqlite().prepare(`select updated_at as u from price_lists where id = 'pl-ela'`).get() as { u: string }
    ).u
    const res = await app.inject({
      method: 'PATCH', url: '/api/v1/price-lists/pl-ela',
      headers: { 'x-if-unmodified-since': mostani },
      payload: { items: [{ partNumber: 'X', basePricePer100Eur: 'sok pénz' }] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.fields).toBeDefined()
  })

  it('DELETE → lomtárba (trash-sor priceList típussal), a lista eggyel kevesebb', async () => {
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/price-lists/pl-sys' })
    expect(res.statusCode).toBe(204)

    const trash = getSqlite()
      .prepare(`select count(*) as n from trash where entity_type = 'priceList'`)
      .get() as { n: number }
    expect(trash.n).toBe(1)

    const lista = await app.inject({ method: 'GET', url: '/api/v1/price-lists' })
    expect((lista.json() as { total: number }).total).toBe(1)
  })
})

describe('GET /api/v1/price-lists/rows — az Árak képernyő lapos táblája', () => {
  it('soronként a tétel + a lista paraméterei, a törzsből feloldott névvel', async () => {
    const { rows: sorok } = await rows()
    const sor = sorok.find((r) => r.partNumber === '90ZA-B001-06')
    expect(sor).toMatchObject({
      customer: 'Ela',
      name: 'zárbetét - 3mm (törzs)',
      weightG: 14.85,
      basePricePer100Eur: 20.89,
      linked: true,
      burnRate: 0.06,
      mpbEurPerKg: 2.33,
      currentMpEurPerKg: 3.35,
    })
  })

  it('terméktörzs nélküli tétel: linked = false, a TÁROLT név és súly marad', async () => {
    const { rows: sorok } = await rows()
    expect(sorok.find((r) => r.partNumber === 'CSAK-ARLISTA')).toMatchObject({
      name: 'nincs terméke', weightG: 10, linked: false,
    })
  })

  it('duplikátum-jelölés: azonos cikkszám, eltérő név → duplikatumJelolt', async () => {
    const { rows: sorok } = await rows()
    const jeloltek = sorok.filter((r) => r.partNumber === '6.50.10.00.20-W1L+R')
    expect(jeloltek).toHaveLength(2)
    expect(jeloltek.every((r) => r.duplikatumJelolt === true)).toBe(true)
    // Az egyedi cikkszámú sor NEM jelölt.
    expect(sorok.find((r) => r.partNumber === '90ZA-B001-06')?.duplikatumJelolt).toBe(false)
  })

  it('cikkszám nélküli sor: parositatlan = true és ikerPartNumber a névre egyező társra', async () => {
    const { rows: sorok } = await rows()
    const ures = sorok.find((r) => r.partNumber === '' && r.customer === 'Systec')
    expect(ures).toMatchObject({ parositatlan: true, ikerPartNumber: '37409035' })
    expect(sorok.find((r) => r.partNumber === '90ZA-B001-06')?.parositatlan).toBe(false)
  })

  it('a sorszám a tétel HELYE a tárolt tömbben — a jelölt sor törlésének egyetlen pontos kulcsa', async () => {
    const { rows: sorok } = await rows()
    for (const listId of new Set(sorok.map((r) => r.listId))) {
      const listaSorai = sorok.filter((r) => r.listId === listId)
      expect(listaSorai.map((r) => r.sorszam)).toEqual(listaSorai.map((_, i) => i))
    }
    // Két azonos cikkszámú, jelölt sor sorszáma KÜLÖNBÖZIK — enélkül nem
    // lehetne megmondani, melyiket törli az ember.
    const jeloltek = sorok.filter((r) => r.partNumber === '6.50.10.00.20-W1L+R')
    expect(new Set(jeloltek.map((r) => r.sorszam)).size).toBe(2)
  })

  it('árlistánként összefoglaló is jön — a PATCH verziófejléce ITT van', async () => {
    const { lists } = await rows()
    const ela = lists.find((l) => l.id === 'pl-ela')
    expect(ela).toMatchObject({
      customerName: 'Ela', burnRate: 0.06, mpbEurPerKg: 2.33, currentMpEurPerKg: 3.35, tetelDb: 2,
    })
    expect(typeof ela?.updatedAt).toBe('string')
    expect(ela?.utolsoMp).toMatchObject({ label: 'Import (Excel 2026 prices)', mp: 3.35 })
  })
})

describe('GET /api/v1/price-lists/order-prices — a rendelés-lista ár-oszlopai', () => {
  async function arak() {
    const res = await app.inject({ method: 'GET', url: '/api/v1/price-lists/order-prices' })
    expect(res.statusCode).toBe(200)
    return res.json() as {
      prices: Record<string, { currentPerPiece: number; laborPerPiece: number }>
      parositott: number
      parositatlan: number
    }
  }

  it('CSAK a párosuló rendelésekre — az Ela munkadíja a 0,172223 €/db invariáns', async () => {
    const { prices } = await arak()
    expect(prices['rend-ela'].laborPerPiece).toBeCloseTo(0.17222347, 8)
    expect(prices['rend-ela'].currentPerPiece).toBeCloseTo(0.22495582, 8)
  })

  it('a párosítatlan rendelés NINCS a térképben (nem 0-val) — a kliens kötőjelet ír', async () => {
    const { prices } = await arak()
    expect(prices['rend-nincs']).toBeUndefined()
  })

  it('a válasz kimondja, hány rendelés párosítatlan', async () => {
    expect(await arak()).toMatchObject({ parositott: 2, parositatlan: 1 })
  })

  it('statikus szegmens megelőzi a paraméterest — nem a gyár 404-e jön', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/price-lists/order-prices' })
    expect(res.statusCode).toBe(200)
    const sorok = await app.inject({ method: 'GET', url: '/api/v1/price-lists/rows' })
    expect(sorok.statusCode).toBe(200)
  })
})

/**
 * BIZTONSÁGI FELMÉRÉS — bemenet F2: a bizalmi határon nem volt ELEM-SZÁM
 * plafon. Mérve: 90 000 tételes lista (2 MB törzs, a 5 MB limit alatt) → 201,
 * majd `GET /price-lists/rows` 28 MB-os válasz; három ilyen listával 84 MB.
 */
describe('elem-szám plafon a JSON-tömbökön (bemenet F2)', () => {
  it('a túl sok tételes árlista 400-at kap, nem 201-et', async () => {
    const tul = Array.from({ length: PRICE_LIST_MAX_ITEMS + 1 }, (_, i) => ({ partNumber: `P${i}` }))
    const res = await app.inject({
      method: 'POST', url: '/api/v1/price-lists',
      payload: { customerName: 'BIGDOS', items: tul },
    })
    expect(res.statusCode).toBe(400)

    const eppjo = await app.inject({
      method: 'POST', url: '/api/v1/price-lists',
      payload: { customerName: 'BIGDOS', items: tul.slice(0, PRICE_LIST_MAX_ITEMS) },
    })
    expect(eppjo.statusCode).toBe(201)
  })

  it('az anyagár-napló (mpHistory) tömbje is korlátos', async () => {
    const tul = Array.from({ length: PRICE_LIST_MAX_MP_HISTORY + 1 }, (_, i) => ({
      label: `L${i}`, mp: 1, setAt: '2026-01-01',
    }))
    const res = await app.inject({
      method: 'POST', url: '/api/v1/price-lists',
      payload: { customerName: 'BIGDOS2', mpHistory: tul },
    })
    expect(res.statusCode).toBe(400)
  })
})
