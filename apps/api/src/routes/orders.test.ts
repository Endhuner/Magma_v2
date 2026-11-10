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

interface Rendeles {
  id: string
  updatedAt: string
  piecesPerBox: number | null
  weightPerPiece: number | null
  boxesPerPallet: number | null
  customerNameSnapshot: string
}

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

/**
 * A db/doboz befagyasztása (9. terv, 1. pont).
 *
 * A rendelés eddig a mennyiségeket rögzítette, a nyomtatott címke viszont a
 * terméktörzs MAI db/dobozát olvasta — egy termék-módosítás visszamenőleg
 * hamisította a régi papírt. A befagyasztás a SZERVEREN történik, nem az
 * űrlapon: minden hívóra hat, és nem kerülhető meg.
 */
describe('POST/PATCH /orders — a db/doboz befagyasztása', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>

  beforeEach(async () => {
    app = await buildTestApp()
    seed()
    const conn = getSqlite()
    conn.prepare(`update products set pieces_per_box = 100 where id = 'termek-vevo-1'`).run()
    conn.prepare(`update products set pieces_per_box = 250 where id = 'termek-vevo-2'`).run()
  })

  async function ujRendeles(patch: Record<string, unknown>): Promise<Rendeles> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      payload: {
        customerId: 'vevo-1',
        productId: 'termek-vevo-1',
        productName: 'Fedél',
        amountPc: 1000,
        ...patch,
      },
    })
    expect(res.statusCode).toBe(201)
    return res.json() as Rendeles
  }

  it('felvételkor a termék MAI db/doboza rákerül a rendelésre', async () => {
    const sor = await ujRendeles({})
    expect(sor.piecesPerBox).toBe(100)
  })

  it('a RAKLAPCÍMKE adata (darabsúly, doboz/raklap) is befagy — FGY-02', async () => {
    getSqlite()
      .prepare(`update products set weight_per_piece = 320, boxes_per_pallet = 15 where id = 'termek-vevo-1'`)
      .run()
    const sor = await ujRendeles({})
    expect(sor.weightPerPiece).toBe(320)
    expect(sor.boxesPerPallet).toBe(15)

    // A törzsadat KÉSŐBBI javítása nem mozdítja a rögzített értéket.
    getSqlite()
      .prepare(`update products set weight_per_piece = 900, boxes_per_pallet = 2 where id = 'termek-vevo-1'`)
      .run()
    const ujra = (
      await app.inject({ method: 'GET', url: `/api/v1/orders/${sor.id}` })
    ).json() as Rendeles
    expect(ujra.weightPerPiece).toBe(320)
    expect(ujra.boxesPerPallet).toBe(15)
  })

  it('a termék KÉSŐBBI módosítása nem mozdítja el a rögzített értéket', async () => {
    const sor = await ujRendeles({})
    getSqlite().prepare(`update products set pieces_per_box = 120 where id = 'termek-vevo-1'`).run()
    const ujra = (
      await app.inject({ method: 'GET', url: `/api/v1/orders/${sor.id}` })
    ).json() as Rendeles
    expect(ujra.piecesPerBox).toBe(100)
  })

  it('a hívó által megadott érték nyer — nem írjuk felül a termékkel', async () => {
    expect((await ujRendeles({ piecesPerBox: 77 })).piecesPerBox).toBe(77)
  })

  it('db/doboz nélküli terméknél üres marad — nem lesz belőle 0', async () => {
    getSqlite().prepare(`update products set pieces_per_box = null where id = 'termek-vevo-1'`).run()
    const sor = await ujRendeles({})
    // A tárolt sort kérdezzük vissza: a POST válasza csak a beküldött mezőket
    // tükrözi, az „nem tudjuk" állapot a DB-ben NULL — és az is marad.
    const ujra = (
      await app.inject({ method: 'GET', url: `/api/v1/orders/${sor.id}` })
    ).json() as Rendeles
    expect(ujra.piecesPerBox).toBeNull()
  })

  it('termék-váltáskor az ÚJ termék db/doboza kerül rá', async () => {
    const sor = await ujRendeles({})
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/orders/${sor.id}`,
      headers: { 'x-if-unmodified-since': sor.updatedAt },
      payload: { customerId: 'vevo-2', productId: 'termek-vevo-2' },
    })
    expect(res.statusCode).toBe(200)
    expect((res.json() as Rendeles).piecesPerBox).toBe(250)
  })

  it('a rögzített érték KÉZZEL átírható — az űrlap „Db/doboz (rendelésen rögzített)" mezője', async () => {
    // 4.3.1 (P1): az űrlap mostantól küld piecesPerBox-ot — a szerver
    // update-útjának ezt tényleg el kell fogadnia (mérés, nem feltételezés).
    const sor = await ujRendeles({})
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/orders/${sor.id}`,
      headers: { 'x-if-unmodified-since': sor.updatedAt },
      payload: { piecesPerBox: 350 },
    })
    expect(res.statusCode).toBe(200)
    expect((res.json() as Rendeles).piecesPerBox).toBe(350)
    // …és kiüríthető: a 0005 által üresen hagyott sorok viselkedése kérhető vissza.
    const ures = await app.inject({
      method: 'PATCH',
      url: `/api/v1/orders/${sor.id}`,
      headers: { 'x-if-unmodified-since': (res.json() as Rendeles).updatedAt },
      payload: { piecesPerBox: null },
    })
    expect(ures.statusCode).toBe(200)
    expect((ures.json() as Rendeles).piecesPerBox).toBeNull()
  })

  it('termék-váltás NÉLKÜLI szerkesztés nem nyúl hozzá', async () => {
    const sor = await ujRendeles({})
    getSqlite().prepare(`update products set pieces_per_box = 120 where id = 'termek-vevo-1'`).run()
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/orders/${sor.id}`,
      headers: { 'x-if-unmodified-since': sor.updatedAt },
      payload: { status: 'Gyártásban' },
    })
    expect(res.statusCode).toBe(200)
    expect((res.json() as Rendeles).piecesPerBox).toBe(100)
  })
})

/**
 * ILLESZTÉSI VIZSGÁLAT (FGY-03) — a `customerNameSnapshot` volt a fagyasztás
 * egyetlen olyan példánya, amit CSAK a felület írt: a szerver soha nem töltötte
 * ki, és vevő-váltáskor nem írta újra — miközben UGYANABBAN a PATCH-ben a
 * db/doboz szabályosan újrafagyott. Hat képernyő (Rendelések, Etikett-
 * áttekintő, Gyártás, Gyártástervező, Készlet, Árlista-párosítás) vagy üresen,
 * vagy egy MÁSIK vevő nevével dolgozott.
 */
describe('POST/PATCH /orders — a vevőnév befagyasztása', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>

  beforeEach(async () => {
    app = await buildTestApp()
    seed()
  })

  async function ujRendeles(patch: Record<string, unknown>): Promise<Rendeles> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      payload: {
        customerId: 'vevo-1',
        productId: 'termek-vevo-1',
        productName: 'Fedél',
        amountPc: 1000,
        ...patch,
      },
    })
    expect(res.statusCode).toBe(201)
    return res.json() as Rendeles
  }

  it('felvételkor a vevő MAI neve rákerül a rendelésre — nem születik üresen', async () => {
    expect((await ujRendeles({})).customerNameSnapshot).toBe('Egyik Kft.')
  })

  it('a hívó által megadott név nyer', async () => {
    expect((await ujRendeles({ customerNameSnapshot: 'Kézi Név' })).customerNameSnapshot).toBe(
      'Kézi Név',
    )
  })

  it('a vevő KÉSŐBBI átnevezése nem mozdítja el a rögzített nevet', async () => {
    const sor = await ujRendeles({})
    getSqlite().prepare(`update customers set name = 'Egyik UJ Zrt.' where id = 'vevo-1'`).run()
    const ujra = (
      await app.inject({ method: 'GET', url: `/api/v1/orders/${sor.id}` })
    ).json() as Rendeles
    expect(ujra.customerNameSnapshot).toBe('Egyik Kft.')
  })

  it('VEVŐ-VÁLTÁSKOR újrafagy — a régi vevő neve nem maradhat a rendelésen', async () => {
    const sor = await ujRendeles({})
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/orders/${sor.id}`,
      headers: { 'x-if-unmodified-since': sor.updatedAt },
      payload: { customerId: 'vevo-2' },
    })
    expect(res.statusCode).toBe(200)
    expect((res.json() as Rendeles).customerNameSnapshot).toBe('Másik Kft.')
  })
})

/**
 * ILLESZTÉSI VIZSGÁLAT (lánc-6) — a kezdőlapi kártyák kliens-oldalon
 * összesítenek egy `limit=500`-as listából, a szerver hard plafonja szintén
 * 500 (`crudFactory` MAX_LIMIT). A vizsgálat ezt csak KÓDBÓL állította (az
 * adatbázisban 32 rendelés van); itt MÉRVE: 501 rendelésnél a lista 500 sort
 * ad, a `total` viszont 501 — a kártyának ebből tudnia kell, hogy csonka.
 */
describe('a lista-plafon MÉRHETŐ: a total a teljes halmazról szól', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>

  beforeEach(async () => {
    app = await buildTestApp()
    seed()
    const conn = getSqlite()
    const be = conn.prepare(
      `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name, status)
       values (?, 'vevo-1', 'Egyik Kft.', 'termek-vevo-1', 'Fedél', 'Felvéve')`,
    )
    conn.transaction(() => {
      for (let i = 0; i < 501; i += 1) be.run(`tomeg-${i}`)
    })()
  })

  it('a plafon fölött a lista csonka, és a total ezt kimondja', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/orders?status=Felvéve&limit=500' })
    expect(res.statusCode).toBe(200)
    const lista = res.json() as Lista
    expect(lista.items).toHaveLength(500)
    expect(lista.total).toBe(504) // a seed 3 rendelése + az 501 tömeges
  })

  it('500 fölé kért limit nem tágítja a plafont', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/orders?limit=1000' })
    expect(res.statusCode).toBe(400)
  })
})

/**
 * A lista tizenhét oszlopot mutat, és a tulajdonos szerint „a rendeléseket
 * sorrendjét nem lehet változtatni" — a `sortable` eddig négy mezőt engedett.
 * Ez a teszt a TELJES készletet végigpróbálja, mert a `crudFactory` kétszeres
 * kaput tart: a mezőnek a `sortable`-ben IS benne kell lennie, ÉS a drizzle
 * oszloptérképben is fel kell oldódnia — egy elírt camelCase név itt `400`-at
 * adna, nem csendben rendezetlen listát.
 */
describe('GET /orders?sort= — a tárolt oszlopokra rendez', () => {
  const MEZOK = [
    'orderNumber',
    'ownOrderNumber',
    'orderDate',
    'requiredDate',
    'pickupDate',
    'status',
    'customerNameSnapshot',
    'productName',
    'designation',
    'material',
    'notes',
    'amountPc',
    'boxesCount',
    'palletsCount',
    'grossWeightKg',
    'requiredMaterialKg',
    'plannedProductionHours',
  ] as const

  let app: Awaited<ReturnType<typeof buildTestApp>>

  beforeEach(async () => {
    app = await buildTestApp()
    seed()
  })

  it('mind a tizenhét mezőre rendez, növekvő és csökkenő irányban is', async () => {
    for (const mezo of MEZOK) {
      for (const sort of [mezo, `-${mezo}`]) {
        const res = await app.inject({ method: 'GET', url: `/api/v1/orders?sort=${sort}` })
        expect(res.statusCode, sort).toBe(200)
        expect((res.json() as Lista).items).toHaveLength(3)
      }
    }
  })

  it('valóban rendez: a vevő rendeléskori nevére nő és fogy a sorrend', async () => {
    const conn = getSqlite()
    for (const [id, nev] of [['r-1', 'Cseh'], ['r-2', 'Antal'], ['r-3', 'Bodor']]) {
      conn.prepare(`update orders set customer_name_snapshot = ? where id = ?`).run(nev, id)
    }
    const no = await app.inject({ method: 'GET', url: '/api/v1/orders?sort=customerNameSnapshot' })
    expect((no.json() as Lista).items.map((s) => s.id)).toEqual(['r-2', 'r-3', 'r-1'])
    const fogy = await app.inject({ method: 'GET', url: '/api/v1/orders?sort=-customerNameSnapshot' })
    expect((fogy.json() as Lista).items.map((s) => s.id)).toEqual(['r-1', 'r-3', 'r-2'])
  })

  it('ami NEM tábla-oszlop, azt 400-cal utasítja el — nem csendben hagyja ki', () => {
    // A `szallitott` a shipped-summary-ból jön, a `darabar` az árlistából: a
    // felület ezekre nem is ad kattintható fejlécet (`rendezesiMezo` → null).
    return Promise.all(
      ['szallitott', 'darabar', 'munkadij'].map(async (mezo) => {
        const res = await app.inject({ method: 'GET', url: `/api/v1/orders?sort=${mezo}` })
        expect(res.statusCode, mezo).toBe(400)
      }),
    )
  })
})
