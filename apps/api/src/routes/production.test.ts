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
import { saveShift } from '../lib/productionService.js'
import { buildTestApp, sessionCookies } from '../test/helpers.js'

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

/* ===========================================================================
 * 2. feladat: mutációk — a mentés EGY szerver-oldali tranzakció (55–57.)
 * =========================================================================== */

/** Termék fészekszámmal + rendelés adott státusszal — közvetlen INSERT. */
function seedTermek(id: string, nest: number | null): void {
  getSqlite()
    .prepare(
      `insert into products (id, customer_id, customer_name_snapshot, product_name, drawing_number, nest_count)
       values (?, 'vevo-1', 'Fém Kft.', 'Persely', 'P-99', ?)`,
    )
    .run(id, nest)
}

function seedRendeles(
  id: string,
  productId: string,
  amountPc: number,
  status: string,
  orderDate = '2026-08-01',
): void {
  getSqlite()
    .prepare(
      `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name,
                           order_number, amount_pc, status, order_date)
       values (?, 'vevo-1', 'Fém Kft.', ?, 'Persely', ?, ?, ?, ?)`,
    )
    .run(id, productId, `R-${id}`, amountPc, status, orderDate)
}

function orderStatusOf(orderId: string): string {
  return (
    getSqlite().prepare(`select status from orders where id = ?`).get(orderId) as { status: string }
  ).status
}

function inventoryRowOf(productId: string): { quantity: number; total_shots: number | null } | undefined {
  return getSqlite()
    .prepare(`select quantity, total_shots from inventory_items where product_id = ?`)
    .get(productId) as { quantity: number; total_shots: number | null } | undefined
}

function productionLogActions(orderId: string): string[] {
  return (
    getSqlite()
      .prepare(`select action from production_logs where order_id = ? order by created_at`)
      .all(orderId) as Array<{ action: string }>
  ).map((r) => r.action)
}

async function postShift(payload: Record<string, unknown>): Promise<ReturnType<FastifyInstance['inject']>> {
  return app.inject({ method: 'POST', url: '/api/v1/shifts', payload })
}

describe('POST /api/v1/shifts — a mentés EGY szerver-oldali tranzakció', () => {
  beforeEach(() => {
    seedTermek('termek-f', 2)
    seedRendeles('rend-a', 'termek-f', 1000, 'Felvéve')
  })

  it('rögzít, készletet könyvel, és az első darab Gyártásban-ra lépteti a Felvéve rendelést (56.)', async () => {
    const res = await postShift({
      orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 1000, endShots: 1100, machineId: 'gep-1',
    })
    expect(res.statusCode).toBe(201)
    const { shift, rollover, producedTotal } = res.json() as {
      shift: Record<string, unknown>
      rollover: unknown
      producedTotal: number
    }
    expect(shift.shotsCount).toBe(100)
    expect(shift.producedQuantity).toBe(200) // 100 lövés × 2 fészek — MENTÉSKOR FAGYVA
    expect(shift.endShotsAbsolute).toBe(1100)
    expect(rollover).toBeNull()
    expect(producedTotal).toBe(200)
    expect(orderStatusOf('rend-a')).toBe('Gyártásban')
    const keszlet = inventoryRowOf('termek-f')
    expect(keszlet).toMatchObject({ quantity: 200, total_shots: 100 })
    const tx = getSqlite()
      .prepare(`select type, quantity, shift_id from inventory_transactions where order_id = 'rend-a'`)
      .all() as Array<Record<string, unknown>>
    expect(tx).toHaveLength(1)
    expect(tx[0]).toMatchObject({ type: 'in', quantity: 200, shift_id: shift.id })
    expect(productionLogActions('rend-a')).toEqual(['Műszak rögzítés'])
  })

  it('a fészekszám utólagos átírása NEM számolja újra a régi műszakot (pillanatkép-szabály)', async () => {
    const res = await postShift({
      orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 100,
    })
    expect(res.statusCode).toBe(201)
    getSqlite().prepare(`update products set nest_count = 4 where id = 'termek-f'`).run()
    const lista = (
      await app.inject({ method: 'GET', url: '/api/v1/shifts?orderId=rend-a' })
    ).json() as Lista
    expect(lista.items[0].producedQuantity).toBe(200) // marad 100 × 2
  })

  it('duplikátum (rendelés+nap+műszak) → 409, nem születik második sor', async () => {
    await postShift({ orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 100 })
    const res = await postShift({
      orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 100, endShots: 200,
    })
    expect(res.statusCode).toBe(409)
    const n = getSqlite()
      .prepare(`select count(*) as n from production_shifts where order_id = 'rend-a'`)
      .get() as { n: number }
    expect(n.n).toBe(1)
  })

  it('túltermelés: a felesleg a következő azonos termékű, nyitott rendelésre könyvelődik (57.)', async () => {
    // A: amountPc=1000, eddig 800 db (fészek 2); B: ugyanaz a termék, 'Felvéve'.
    getSqlite()
      .prepare(
        `insert into production_shifts (id, order_id, date, shift, shots_count, produced_quantity)
         values ('m-elozo', 'rend-a', '2026-08-31', 'de', 400, 800)`,
      )
      .run()
    seedRendeles('rend-b', 'termek-f', 500, 'Felvéve', '2026-08-15')

    const res = await postShift({
      orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 5000, endShots: 5300, machineId: 'gep-1',
    })
    expect(res.statusCode).toBe(201)
    const { shift, rollover } = res.json() as {
      shift: Record<string, unknown>
      rollover: Record<string, unknown>
    }
    // A-n 100 lövés/200 db, folytonos vég-számláló: 5300 − 200 = 5100.
    expect(shift).toMatchObject({ shotsCount: 100, producedQuantity: 200, endShotsAbsolute: 5100 })
    // A NEM vált Kész-re magától (56.: az dialógus) — Gyártásban lesz.
    expect(orderStatusOf('rend-a')).toBe('Gyártásban')
    expect(rollover).toMatchObject({ orderId: 'rend-b', shotsCount: 200, producedQuantity: 400 })
    expect(orderStatusOf('rend-b')).toBe('Gyártásban')
    const bShift = getSqlite()
      .prepare(`select shots_count, produced_quantity, end_shots_absolute from production_shifts where order_id = 'rend-b'`)
      .get() as Record<string, unknown>
    expect(bShift).toMatchObject({ shots_count: 200, produced_quantity: 400, end_shots_absolute: 5300 })
    expect(productionLogActions('rend-b')).toEqual(['Műszak rögzítés'])
    // A készlet a TELJES gyártott mennyiséget kapja (200 + 400).
    expect(inventoryRowOf('termek-f')?.quantity).toBe(600)
  })

  it('ha nincs következő nyitott rendelés, a felesleg az eredetin marad túlteljesítésként (57.)', async () => {
    getSqlite()
      .prepare(
        `insert into production_shifts (id, order_id, date, shift, shots_count, produced_quantity)
         values ('m-elozo', 'rend-a', '2026-08-31', 'de', 400, 800)`,
      )
      .run()
    const res = await postShift({
      orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 5000, endShots: 5300,
    })
    expect(res.statusCode).toBe(201)
    const json = res.json() as { shift: Record<string, unknown>; rollover: unknown; producedTotal: number }
    expect(json.rollover).toBeNull()
    expect(json.shift).toMatchObject({ shotsCount: 300, producedQuantity: 600, endShotsAbsolute: 5300 })
    expect(json.producedTotal).toBe(1400) // > amountPc — túlteljesítés
    expect(orderStatusOf('rend-a')).toBe('Gyártásban')
  })

  it('Kiszállítva/Számlázva rendelés státuszát az automatika SOHA nem írja felül (56.)', async () => {
    seedRendeles('rend-sz', 'termek-f', 100, 'Számlázva')
    const res = await postShift({
      orderId: 'rend-sz', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 10,
    })
    expect(res.statusCode).toBe(201)
    expect(orderStatusOf('rend-sz')).toBe('Számlázva')
  })

  it('minden-vagy-semmi: ha az audit-írás elszáll, műszak-sor és készlet-mozgás SEM születik', () => {
    // A kényszerített hiba: az audit_log.user_id idegenkulcsa nem létező
    // felhasználóra mutat — a recordAudit INSERT-je a tranzakción BELÜL bukik.
    const rosszActor = { userId: 'nincs-ilyen-user', userName: 'szellem', requestId: null }
    expect(() =>
      saveShift(
        { orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 100 },
        rosszActor,
      ),
    ).toThrow()
    const n = getSqlite()
      .prepare(`select count(*) as n from production_shifts where order_id = 'rend-a'`)
      .get() as { n: number }
    expect(n.n).toBe(0)
    const tx = getSqlite()
      .prepare(`select count(*) as n from inventory_transactions where order_id = 'rend-a'`)
      .get() as { n: number }
    expect(tx.n).toBe(0)
    expect(inventoryRowOf('termek-f')).toBeUndefined()
  })
})

describe('PATCH/DELETE /api/v1/shifts/:id', () => {
  let shiftId: string
  let shiftUpdatedAt: string

  beforeEach(async () => {
    seedTermek('termek-f', 2)
    seedRendeles('rend-a', 'termek-f', 1000, 'Felvéve')
    const res = await postShift({
      orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 100, machineId: 'gep-1',
    })
    const { shift } = res.json() as { shift: { id: string; updatedAt: string } }
    shiftId = shift.id
    shiftUpdatedAt = shift.updatedAt
  })

  it('PATCH verziófejléc nélkül → 428; elavult fejléc → 409 current-tel', async () => {
    const nincs = await app.inject({
      method: 'PATCH', url: `/api/v1/shifts/${shiftId}`, payload: { shotsCount: 150 },
    })
    expect(nincs.statusCode).toBe(428)

    const elavult = await app.inject({
      method: 'PATCH',
      url: `/api/v1/shifts/${shiftId}`,
      headers: { 'x-if-unmodified-since': '2020-01-01T00:00:00.000Z' },
      payload: { shotsCount: 150 },
    })
    expect(elavult.statusCode).toBe(409)
    expect((elavult.json() as { error: { current?: unknown } }).error.current).toBeDefined()
  })

  it('a számláló-javítás készlet-DELTÁT könyvel (újraszámolt darab − régi darab)', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/shifts/${shiftId}`,
      headers: { 'x-if-unmodified-since': shiftUpdatedAt },
      payload: { shotsCount: 150 },
    })
    expect(res.statusCode).toBe(200)
    expect((res.json() as Record<string, unknown>).producedQuantity).toBe(300)
    const keszlet = inventoryRowOf('termek-f')
    expect(keszlet).toMatchObject({ quantity: 300, total_shots: 150 })
    const txk = getSqlite()
      .prepare(`select type, quantity from inventory_transactions where shift_id = ? order by created_at`)
      .all(shiftId) as Array<Record<string, unknown>>
    expect(txk).toHaveLength(2)
    expect(txk[1]).toMatchObject({ type: 'in', quantity: 100 })
    expect(productionLogActions('rend-a')).toEqual(['Műszak rögzítés', 'Műszak módosítás'])
  })

  it('DELETE csak admin; fordított készlet-mozgás + lomtár + "Műszak törölve" log', async () => {
    // Operátor (valódi munkamenettel, alapértelmezett mátrixszal): 403 —
    // hiába production: write, a törlés kódolt adminjog (CODED_CAPS.production).
    const authApp = await buildTestApp({ auth: true })
    const operator = sessionCookies(authApp, 'operator')
    const tiltott = await authApp.inject({
      method: 'DELETE', url: '/api/v1/shifts/akarmi', cookies: operator,
    })
    expect(tiltott.statusCode).toBe(403)

    // Vissza egy friss bypass-admin apphoz (a buildTestApp új DB-t nyit).
    app = await buildTestApp()
    seed()
    seedTermek('termek-f', 2)
    seedRendeles('rend-a', 'termek-f', 1000, 'Felvéve')
    const res = await postShift({
      orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 100,
    })
    const { shift } = res.json() as { shift: { id: string } }

    const torles = await app.inject({ method: 'DELETE', url: `/api/v1/shifts/${shift.id}` })
    expect(torles.statusCode).toBe(204)
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 0, total_shots: 0 })
    const trash = getSqlite()
      .prepare(`select count(*) as n from trash where entity_type = 'shift' and entity_id = ?`)
      .get(shift.id) as { n: number }
    expect(trash.n).toBe(1)
    expect(productionLogActions('rend-a')).toEqual(['Műszak rögzítés', 'Műszak törölve'])
  })
})

describe('selejt (production_defects)', () => {
  beforeEach(async () => {
    seedTermek('termek-f', 2)
    seedRendeles('rend-a', 'termek-f', 1000, 'Felvéve')
    await postShift({ orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 100 })
  })

  it('darabban rögzül, indok kötelező, felső korlát = gyártott össz − eddigi selejt', async () => {
    const ures = await app.inject({
      method: 'POST', url: '/api/v1/defects',
      payload: { orderId: 'rend-a', quantity: 5, reason: '' },
    })
    expect(ures.statusCode).toBe(400)

    const sok = await app.inject({
      method: 'POST', url: '/api/v1/defects',
      payload: { orderId: 'rend-a', quantity: 201, reason: 'sorja' },
    })
    expect(sok.statusCode).toBe(400)
    expect((sok.json() as { error: { fields?: Record<string, string> } }).error.fields?.quantity).toBeDefined()

    const jo = await app.inject({
      method: 'POST', url: '/api/v1/defects',
      payload: { orderId: 'rend-a', quantity: 200, reason: 'sorja' },
    })
    expect(jo.statusCode).toBe(201)
    // NINCS lövés×fészek átszámítás: a 200 darab 200 darab marad.
    expect((jo.json() as Record<string, unknown>).quantity).toBe(200)

    // A korlát követi az eddigi selejtet: több már nem fér.
    const megegy = await app.inject({
      method: 'POST', url: '/api/v1/defects',
      payload: { orderId: 'rend-a', quantity: 1, reason: 'sorja' },
    })
    expect(megegy.statusCode).toBe(400)
  })

  it('rögzítés készlet-KIVÉT, törlés visszavét; módosítás/törlés csak admin', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/v1/defects',
      payload: { orderId: 'rend-a', quantity: 50, reason: 'sorja' },
    })
    expect(res.statusCode).toBe(201)
    const defect = res.json() as { id: string; updatedAt: string }
    expect(inventoryRowOf('termek-f')?.quantity).toBe(150) // 200 − 50

    // Operátor: PATCH/DELETE → 403 (kódolt adminjog).
    const authApp = await buildTestApp({ auth: true })
    const operator = sessionCookies(authApp, 'operator')
    expect(
      (
        await authApp.inject({
          method: 'PATCH', url: '/api/v1/defects/x', cookies: operator, payload: { quantity: 1 },
        })
      ).statusCode,
    ).toBe(403)
    expect(
      (await authApp.inject({ method: 'DELETE', url: '/api/v1/defects/x', cookies: operator })).statusCode,
    ).toBe(403)

    // Vissza a bypass-admin apphoz + friss adat (a buildTestApp új DB-t nyit).
    app = await buildTestApp()
    seed()
    seedTermek('termek-f', 2)
    seedRendeles('rend-a', 'termek-f', 1000, 'Felvéve')
    await postShift({ orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 100 })
    const ujra = await app.inject({
      method: 'POST', url: '/api/v1/defects',
      payload: { orderId: 'rend-a', quantity: 50, reason: 'sorja' },
    })
    const defect2 = ujra.json() as { id: string }
    expect(inventoryRowOf('termek-f')?.quantity).toBe(150)

    const torles = await app.inject({ method: 'DELETE', url: `/api/v1/defects/${defect2.id}` })
    expect(torles.statusCode).toBe(204)
    expect(inventoryRowOf('termek-f')?.quantity).toBe(200) // visszavét
    void defect
  })
})

describe('GET /api/v1/production/overview és POST /api/v1/production/order-status', () => {
  beforeEach(async () => {
    seedTermek('termek-f', 2)
    seedRendeles('rend-a', 'termek-f', 1000, 'Felvéve')
    await postShift({
      orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 100, machineId: 'gep-1',
    })
  })

  it('az overview joinolt rendelés-adattal és napi csempékkel tér vissza', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/production/overview' })
    expect(res.statusCode).toBe(200)
    const json = res.json() as {
      orders: Array<Record<string, unknown>>
      today: Record<string, number>
    }
    const rendA = json.orders.find((o) => o.id === 'rend-a')
    expect(rendA).toMatchObject({
      orderNumber: 'R-rend-a',
      status: 'Gyártásban',
      amountPc: 1000,
      productName: 'Persely',
      customerName: 'Fém Kft.',
      nestCount: 2,
      producedTotal: 200,
      shiftCount: 1,
      totalShots: 100,
      lastMachineId: 'gep-1',
      lastMachineIdForProduct: 'gep-1',
    })
    // Kiszállítva/Számlázva nem jelenik meg az élő nézetben.
    seedRendeles('rend-sz', 'termek-f', 10, 'Számlázva')
    const ujra = (await app.inject({ method: 'GET', url: '/api/v1/production/overview' })).json() as {
      orders: Array<Record<string, unknown>>
    }
    expect(ujra.orders.find((o) => o.id === 'rend-sz')).toBeUndefined()
    expect(json.today).toBeDefined()
  })

  /**
   * ILLESZTÉSI VIZSGÁLAT (lánc-4). A Gyártás modul ISMERI a selejtet (saját
   * dialógus, a készletből azonnal le is vonja), a haladás-számításból mégis
   * kihagyta: a soron egyetlen selejt-mező sem volt, tehát a képernyő
   * „elkészült, 1000/1000"-et ünnepelt, miközben 50 db selejt miatt csak 950
   * jó darab létezett — a hiány először a jegykiállításnál, a raktárban derült
   * ki, amikor a rendelés a Kész státusszal már lekerült a gépről.
   */
  it('a soron ott a rendelésre rögzített SELEJT is — a haladás nem csak bruttó', async () => {
    getSqlite()
      .prepare(
        `insert into production_defects (id, order_id, quantity, reason, date)
         values ('s-a', 'rend-a', 50, 'sorja', '2026-09-01')`,
      )
      .run()
    const json = (
      await app.inject({ method: 'GET', url: '/api/v1/production/overview' })
    ).json() as { orders: Array<Record<string, unknown>> }
    const rendA = json.orders.find((o) => o.id === 'rend-a')
    expect(rendA).toMatchObject({ producedTotal: 200, defectsTotal: 50 })
  })

  it('selejt nélküli rendelésen a selejt-összeg 0, nem hiányzó mező', async () => {
    const json = (
      await app.inject({ method: 'GET', url: '/api/v1/production/overview' })
    ).json() as { orders: Array<Record<string, unknown>> }
    expect(json.orders.find((o) => o.id === 'rend-a')).toMatchObject({ defectsTotal: 0 })
  })

  it('order-status: verziófejléccel léptet, production_logot ír; szállítási státuszt nem fogad el', async () => {
    const order = getSqlite()
      .prepare(`select updated_at from orders where id = 'rend-a'`)
      .get() as { updated_at: string }

    const rossz = await app.inject({
      method: 'POST', url: '/api/v1/production/order-status',
      headers: { 'x-if-unmodified-since': order.updated_at },
      payload: { orderId: 'rend-a', status: 'Kiszállítva' },
    })
    expect(rossz.statusCode).toBe(400)

    const res = await app.inject({
      method: 'POST', url: '/api/v1/production/order-status',
      headers: { 'x-if-unmodified-since': order.updated_at },
      payload: { orderId: 'rend-a', status: 'Kész' },
    })
    expect(res.statusCode).toBe(200)
    expect(orderStatusOf('rend-a')).toBe('Kész')
    expect(productionLogActions('rend-a')).toEqual(['Műszak rögzítés', 'Gyártás kész'])

    const fejlecNelkul = await app.inject({
      method: 'POST', url: '/api/v1/production/order-status',
      payload: { orderId: 'rend-a', status: 'Szünetel' },
    })
    expect(fejlecNelkul.statusCode).toBe(428)
  })
})

/**
 * BIZTONSÁGI FELMÉRÉS — keszlet-pénz F2 és F6.
 */
describe('lomtár-visszaállítás és a fagyott fészek', () => {
  beforeEach(async () => {
    seedTermek('termek-f', 4)
    seedRendeles('rend-a', 'termek-f', 100000, 'Felvéve')
  })

  /** A lomtár-sor azonosítója az entitáshoz. */
  function trashIdOf(entityType: string, entityId: string): string {
    return (
      getSqlite()
        .prepare(`select id from trash where entity_type = ? and entity_id = ?`)
        .get(entityType, entityId) as { id: string }
    ).id
  }

  it('F2: a lomtárból visszaállított MŰSZAK újra könyvel készletet — a törlés/visszaállítás kör nem tüntet el árut', async () => {
    const res = await postShift({ orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 100 })
    const { shift } = res.json() as { shift: { id: string } }
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 400, total_shots: 100 })

    // Három teljes kör: a készletnek MINDIG 400-ra kell visszaállnia.
    for (let i = 0; i < 3; i += 1) {
      expect((await app.inject({ method: 'DELETE', url: `/api/v1/shifts/${shift.id}` })).statusCode).toBe(204)
      expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 0, total_shots: 0 })
      const vissza = await app.inject({
        method: 'POST', url: `/api/v1/trash/${trashIdOf('shift', shift.id)}/restore`,
      })
      expect(vissza.statusCode).toBe(200)
      expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 400, total_shots: 100 })
    }
  })

  it('F2: a lomtárból visszaállított SELEJT újra levon — a kör nem teremt árut', async () => {
    await postShift({ orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 100 })
    const selejt = await app.inject({
      method: 'POST', url: '/api/v1/defects',
      payload: { orderId: 'rend-a', quantity: 50, reason: 'sorja' },
    })
    expect(selejt.statusCode).toBe(201)
    const selejtId = (selejt.json() as { id: string }).id
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 350 })

    for (let i = 0; i < 3; i += 1) {
      expect((await app.inject({ method: 'DELETE', url: `/api/v1/defects/${selejtId}` })).statusCode).toBe(204)
      expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 400 })
      const vissza = await app.inject({
        method: 'POST', url: `/api/v1/trash/${trashIdOf('defect', selejtId)}/restore`,
      })
      expect(vissza.statusCode).toBe(200)
      expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 350 })
    }
  })

  /**
   * A KÉSZLET >= 0 INVARIÁNS (F1) ÉS A VISSZAÁLLÍTÁS-KÖNYVELÉS (F2) EGYÜTTHATÁSA.
   * Külön-külön mindkettő helyes, de együtt olyan sort ragasztottak a lomtárba,
   * ami magától nem szabadult ki, és a felhasználó csak egy nyers mezőhibát
   * látott. A visszaállítás NEM vág 0-ra (az némán szétvinné a készletet és a
   * naplót) — 409 a KIÚTTAL, és a sor visszaállítható, amint van fedezet.
   */
  it('a fedezet nélküli visszaállítás olvasható 409-et ad, és a fedezet pótlása után sikerül', async () => {
    const res = await postShift({ orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 100 })
    const { shift } = res.json() as { shift: { id: string } }
    const selejt = await app.inject({
      method: 'POST', url: '/api/v1/defects',
      payload: { orderId: 'rend-a', quantity: 50, reason: 'sorja' },
    })
    const selejtId = (selejt.json() as { id: string }).id
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 350 })

    // A selejt törlése készletet TEREMT, a műszak törlése aztán elviszi a polcot.
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/defects/${selejtId}` })).statusCode).toBe(204)
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 400 })
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/shifts/${shift.id}` })).statusCode).toBe(204)
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 0 })

    // A selejt visszaállítása 50 db-ot vonna le a 0-ról: elbukik — de OLVASHATÓAN.
    const elbukik = await app.inject({
      method: 'POST', url: `/api/v1/trash/${trashIdOf('defect', selejtId)}/restore`,
    })
    expect(elbukik.statusCode).toBe(409)
    const hiba = (elbukik.json() as { error: { code: string; message: string } }).error
    expect(hiba.code).toBe('CONFLICT')
    expect(hiba.message).toMatch(/nincs elég fedezet/)
    expect(hiba.message).toMatch(/raktári bevét|műszak rögzítése/)
    // A sor a lomtárban MARADT, a készlet nem mozdult.
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 0 })
    expect(trashIdOf('defect', selejtId)).toBeTruthy()

    // A KIÚT valódi: a fedezet pótlása után ugyanaz a visszaállítás átmegy.
    expect(
      (await app.inject({ method: 'POST', url: `/api/v1/trash/${trashIdOf('shift', shift.id)}/restore` }))
        .statusCode,
    ).toBe(200)
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 400 })
    const sikerul = await app.inject({
      method: 'POST', url: `/api/v1/trash/${trashIdOf('defect', selejtId)}/restore`,
    })
    expect(sikerul.statusCode).toBe(200)
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 350 })
  })

  it('F6: a fészek-arány a MŰSZAK sorában fagy — 0 lövésre javítás után a termék MAI fészke nem szivárog vissza', async () => {
    const res = await postShift({ orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 100 })
    const { shift } = res.json() as { shift: { id: string; updatedAt: string } }
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 400 })

    const patch = async (shotsCount: number): Promise<number> => {
      const sor = getSqlite()
        .prepare(`select updated_at from production_shifts where id = ?`)
        .get(shift.id) as { updated_at: string }
      const r = await app.inject({
        method: 'PATCH', url: `/api/v1/shifts/${shift.id}`,
        headers: { 'x-if-unmodified-since': sor.updated_at },
        payload: { shotsCount },
      })
      expect(r.statusCode).toBe(200)
      return (r.json() as { producedQuantity: number }).producedQuantity
    }

    expect(await patch(0)).toBe(0)
    // A termék fészke KÖZBEN megváltozik (products:write, alapból admin).
    getSqlite().prepare(`update products set nest_count = 40 where id = 'termek-f'`).run()
    // A műszak SAJÁT, mentéskori fészke 4 — nem a mai 40.
    expect(await patch(100)).toBe(400)
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 400 })
  })

  it('F6/ÖRÖKÖLT: a 0011 ELŐTTI (nest_count IS NULL) műszakon sem szivárog vissza a termék MAI fészke', async () => {
    const res = await postShift({ orderId: 'rend-a', date: '2026-09-02', shift: 'de', startShots: 0, endShots: 100 })
    const { shift } = res.json() as { shift: { id: string } }
    // ÖRÖKÖLT ALAK: az éles adatbázis MINDEN műszaka ilyen (a 0011 csak
    // NULL-alapértékkel bővített, visszatöltés nélkül).
    getSqlite().prepare(`update production_shifts set nest_count = null where id = ?`).run(shift.id)
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 400 })

    const patch = async (shotsCount: number): Promise<number> => {
      const sor = getSqlite()
        .prepare(`select updated_at from production_shifts where id = ?`)
        .get(shift.id) as { updated_at: string }
      const r = await app.inject({
        method: 'PATCH', url: `/api/v1/shifts/${shift.id}`,
        headers: { 'x-if-unmodified-since': sor.updated_at },
        payload: { shotsCount },
      })
      expect(r.statusCode).toBe(200)
      return (r.json() as { producedQuantity: number }).producedQuantity
    }

    expect(await patch(0)).toBe(0)
    getSqlite().prepare(`update products set nest_count = 40 where id = 'termek-f'`).run()
    // A visszafejtett arány (400/100 = 4) a 0-ra javításkor a SORBA fagy, tehát
    // a törzsadat átírása után sincs 4000 db a semmiből.
    expect(await patch(100)).toBe(400)
    expect(inventoryRowOf('termek-f')).toMatchObject({ quantity: 400 })
  })
})
