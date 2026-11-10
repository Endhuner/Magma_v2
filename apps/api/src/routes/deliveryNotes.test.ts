/**
 * /api/v1/delivery-notes — jegy-CRUD a gyárral + kiállítás EGY szerver-
 * tranzakcióban (10. terv 3. feladat; 59–61. + 65. döntés).
 */
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { getSqlite } from '../db/connection.js'
import { ensureSequenceStamped } from '../lib/sequenceStamp.js'
import { buildTestApp } from '../test/helpers.js'

let app: FastifyInstance

/** Vevők + termékek + rendelések + készlet-tételek — közvetlen INSERT. */
function seed(): void {
  const c = getSqlite()
  c.prepare(`insert into customers (id, name) values ('vevo-1', 'Seidel')`).run()
  c.prepare(`insert into customers (id, name) values ('vevo-2', 'Másik Kft.')`).run()

  const termek = c.prepare(
    `insert into products (id, customer_id, customer_name_snapshot, product_name, drawing_number, auto_update_inventory)
     values (?, ?, ?, ?, ?, ?)`,
  )
  termek.run('termek-1', 'vevo-1', 'Seidel', 'Fedél', 'RSZ-1', 1)
  termek.run('termek-2', 'vevo-1', 'Seidel', 'Persely', 'RSZ-9', 1)
  termek.run('termek-k', 'vevo-1', 'Seidel', 'Kikapcsolt', 'RSZ-K', 0)
  termek.run('termek-n', 'vevo-1', 'Seidel', 'Tétel nélküli', 'RSZ-N', 1)
  termek.run('termek-x', 'vevo-2', 'Másik Kft.', 'Idegen', 'RSZ-X', 1)

  const rendeles = c.prepare(
    `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name, order_number, amount_pc, status)
     values (?, ?, ?, ?, ?, ?, ?, 'Felvéve')`,
  )
  rendeles.run('rend-a', 'vevo-1', 'Seidel', 'termek-1', 'Fedél', 'MEGR-A', 300)
  rendeles.run('rend-b', 'vevo-1', 'Seidel', 'termek-2', 'Persely', 'MEGR-B', 500)
  rendeles.run('rend-k', 'vevo-1', 'Seidel', 'termek-k', 'Kikapcsolt', 'MEGR-K', 100)
  rendeles.run('rend-n', 'vevo-1', 'Seidel', 'termek-n', 'Tétel nélküli', 'MEGR-N', 100)
  rendeles.run('rend-x', 'vevo-2', 'Másik Kft.', 'termek-x', 'Idegen', 'MEGR-X', 100)

  const tetel = c.prepare(
    `insert into inventory_items
       (id, product_id, product_name, drawing_number, customer_id, customer_name_snapshot, quantity, total_shots, item_type)
     values (?, ?, ?, ?, ?, ?, ?, 0, 'termek')`,
  )
  tetel.run('t-a', 'termek-1', 'Fedél', 'RSZ-1', 'vevo-1', 'Seidel', 500)
  tetel.run('t-b', 'termek-2', 'Persely', 'RSZ-9', 'vevo-1', 'Seidel', 500)
  tetel.run('t-k', 'termek-k', 'Kikapcsolt', 'RSZ-K', 'vevo-1', 'Seidel', 500)
}

async function issue(payload: Record<string, unknown>) {
  return await app.inject({ method: 'POST', url: '/api/v1/delivery-notes/issue', payload })
}

function noteRow(id: string): Record<string, unknown> {
  return getSqlite().prepare(`select * from delivery_notes where id = ?`).get(id) as Record<string, unknown>
}

function noteCount(): number {
  return (getSqlite().prepare(`select count(*) as n from delivery_notes`).get() as { n: number }).n
}

function itemQty(id: string): number {
  return (getSqlite().prepare(`select quantity from inventory_items where id = ?`).get(id) as { quantity: number })
    .quantity
}

function txRowsFor(itemId: string): Array<Record<string, unknown>> {
  return getSqlite()
    .prepare(`select * from inventory_transactions where inventory_item_id = ? order by rowid`)
    .all(itemId) as Array<Record<string, unknown>>
}

function orderStatusOf(id: string): string {
  return (getSqlite().prepare(`select status from orders where id = ?`).get(id) as { status: string }).status
}

beforeEach(async () => {
  app = await buildTestApp()
  seed()
})

describe('POST /api/v1/delivery-notes/issue — a kiállítás EGY szerver-tranzakció (60. döntés)', () => {
  it('SZL több rendelésből: jegy-sor orderIds+shippedQuantities+issueDate mezőkkel, sorszám NÉLKÜL (a pecsét az első nyomtatásé)', async () => {
    const res = await issue({
      type: 'delivery',
      orderIds: ['rend-a', 'rend-b'],
      issueDate: '2026-09-03',
      shipped: {
        'rend-a': { qtyPc: 200, boxes: 2, pallets: 1, grossWeightKg: '48.5' },
        'rend-b': { qtyPc: 100, boxes: 1, pallets: null, grossWeightKg: '' },
      },
    })
    expect(res.statusCode).toBe(201)
    const { note, linkedNote } = res.json() as { note: Record<string, unknown>; linkedNote: unknown }
    expect(note.sequenceNumber).toBe('')
    expect(linkedNote).toBeNull()
    const sor = noteRow(note.id as string)
    expect(sor.customer).toBe('Seidel') // vevő-név a kiálláskor
    expect(sor.issue_date).toBe('2026-09-03')
    expect(JSON.parse(sor.order_ids as string)).toEqual(['rend-a', 'rend-b'])
    const shipped = JSON.parse(sor.shipped_quantities as string) as Record<string, { qtyPc: number }>
    expect(shipped['rend-a'].qtyPc).toBe(200)
    expect(shipped['rend-b'].qtyPc).toBe(100)
    // A levonás megtörtént, a felajánlás-adat részszállítást mond.
    expect(itemQty('t-a')).toBe(300)
    expect(itemQty('t-b')).toBe(400)
    const { orders } = res.json() as { orders: Array<Record<string, unknown>> }
    expect(orders.find((o) => o.id === 'rend-a')).toMatchObject({ fullyShipped: false })
  })

  it('vegyes vevőjű kijelölés → 400 („Több vevő rendelése van kijelölve."), semmi nem íródik', async () => {
    const res = await issue({
      type: 'delivery',
      orderIds: ['rend-a', 'rend-x'],
      issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 10 }, 'rend-x': { qtyPc: 10 } },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.message).toContain('Több vevő')
    expect(noteCount()).toBe(0)
    expect(itemQty('t-a')).toBe(500)
  })

  it('CMR: a pár EGY tranzakcióban — CMR + kísérő SZL, linked_note_id MINDKÉT irányban, azonos shippedQuantities; a levonás EGYSZER fut', async () => {
    const res = await issue({
      type: 'cmr',
      orderIds: ['rend-a'],
      issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 100, boxes: 1, pallets: null, grossWeightKg: '' } },
    })
    expect(res.statusCode).toBe(201)
    const { note, linkedNote } = res.json() as {
      note: Record<string, unknown>
      linkedNote: Record<string, unknown>
    }
    expect(note.type).toBe('cmr')
    expect(linkedNote.type).toBe('delivery')
    expect(noteRow(note.id as string).linked_note_id).toBe(linkedNote.id)
    expect(noteRow(linkedNote.id as string).linked_note_id).toBe(note.id)
    expect(JSON.parse(noteRow(linkedNote.id as string).shipped_quantities as string)).toEqual(
      JSON.parse(noteRow(note.id as string).shipped_quantities as string),
    )
    expect(txRowsFor('t-a')).toHaveLength(1) // nem duplázott
    expect(itemQty('t-a')).toBe(400)
  })

  it('teljes fedezet: csendes commit — tx type=out, shift_id NULL, order_id kitöltve, notes "Szállítólevél — levonás"', async () => {
    const res = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 200 } },
    })
    expect(res.statusCode).toBe(201)
    const mozgasok = txRowsFor('t-a')
    expect(mozgasok).toHaveLength(1)
    expect(mozgasok[0]).toMatchObject({
      type: 'out',
      quantity: 200,
      order_id: 'rend-a',
      shift_id: null,
      notes: 'Szállítólevél — levonás',
    })
  })

  it('a levonás plafonja a rendelés nettója: második jegy nem von le duplán; a shipped_quantities a KÉRT mennyiséget tárolja', async () => {
    expect((await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 200 } },
    })).statusCode).toBe(201)
    // MÁSNAPI jegy: a 60 mp-es ismétlés-védelem (keszlet-pénz F5) a BÁJTRA
    // azonos kérést tekinti retry-nak — ez itt szándékos MÁSODIK részszállítás.
    const masodik = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-04',
      shipped: { 'rend-a': { qtyPc: 200 } },
    })
    expect(masodik.statusCode).toBe(201)
    // cap = 300 − 200 = 100: csak 100 vonódik, nem 200.
    expect(itemQty('t-a')).toBe(500 - 200 - 100)
    const { note } = masodik.json() as { note: { id: string } }
    expect(
      (JSON.parse(noteRow(note.id).shipped_quantities as string) as Record<string, { qtyPc: number }>)['rend-a']
        .qtyPc,
    ).toBe(200) // a kért érték — a túlszállítás látható marad
  })

  it('HIÁNY confirmShortage NÉLKÜL: 200 + requiresConfirmation + hiány-részletek, és SEMMI nem commitolódik (65. döntés)', async () => {
    getSqlite().prepare(`update inventory_items set quantity = 50 where id = 't-a'`).run()
    const res = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 200 } },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      requiresConfirmation: true,
      shortages: [
        {
          orderId: 'rend-a',
          orderNumber: 'MEGR-A',
          productName: 'Fedél',
          requested: 200,
          available: 50,
          shortage: 150,
        },
      ],
    })
    expect(noteCount()).toBe(0) // jegy sem született
    expect(itemQty('t-a')).toBe(50) // készlet érintetlen
  })

  it('HIÁNY confirmShortage=true-val: részleges levonás commitolódik, a tx notes hordozza a hiányt, az audit changes-e is', async () => {
    getSqlite().prepare(`update inventory_items set quantity = 50 where id = 't-a'`).run()
    const res = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 200 } }, confirmShortage: true,
    })
    expect(res.statusCode).toBe(201)
    expect(itemQty('t-a')).toBe(0)
    const mozgasok = txRowsFor('t-a')
    expect(mozgasok).toHaveLength(1)
    expect(mozgasok[0].notes).toBe('Szállítólevél — részleges levonás (hiány: 150 db)')

    const { note } = res.json() as { note: { id: string } }
    const audit = getSqlite()
      .prepare(`select changes from audit_log where entity_type = 'deliveryNote' and entity_id = ? and action = 'create'`)
      .get(note.id) as { changes: string | null }
    expect(audit.changes).toContain('150')
  })

  it('túligénylés (kért > hátralék) NEM hiba: a szerver engedi, a levonást a plafon védi (7.4 spec-szabály)', async () => {
    const res = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 400 } },
    })
    expect(res.statusCode).toBe(201)
    expect(itemQty('t-a')).toBe(500 - 300) // a levonás a rendelt 300-nál megáll
    const { note } = res.json() as { note: { id: string } }
    expect(
      (JSON.parse(noteRow(note.id).shipped_quantities as string) as Record<string, { qtyPc: number }>)['rend-a']
        .qtyPc,
    ).toBe(400)
  })

  it('NINCS státusz-írás (53. döntés): a válasz fullyShipped mezője mondja meg, mit AJÁNLJON FEL a kliens (59.)', async () => {
    const res = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 300 } },
    })
    expect(res.statusCode).toBe(201)
    const { orders } = res.json() as { orders: Array<Record<string, unknown>> }
    expect(orders).toEqual([
      expect.objectContaining({ id: 'rend-a', orderNumber: 'MEGR-A', fullyShipped: true, updatedAt: expect.any(String) }),
    ])
    expect(orderStatusOf('rend-a')).toBe('Felvéve') // ami volt — a Kiszállítva-t az EMBER kattintja
  })

  it('kikapcsolt auto_update_inventory: nincs levonás, nincs hiány-dialógus, a jegy megszületik', async () => {
    const res = await issue({
      type: 'delivery', orderIds: ['rend-k'], issueDate: '2026-09-03',
      shipped: { 'rend-k': { qtyPc: 100 } },
    })
    expect(res.statusCode).toBe(201)
    expect(itemQty('t-k')).toBe(500)
    expect(txRowsFor('t-k')).toHaveLength(0)
  })

  it('készlet-tétel NÉLKÜLI rendelés: hiány-megerősítésbe esik (available: 0), megerősítve levonás nélkül commitol', async () => {
    const elso = await issue({
      type: 'delivery', orderIds: ['rend-n'], issueDate: '2026-09-03',
      shipped: { 'rend-n': { qtyPc: 100 } },
    })
    expect(elso.statusCode).toBe(200)
    expect(elso.json().shortages).toEqual([
      expect.objectContaining({ orderId: 'rend-n', requested: 100, available: 0, shortage: 100 }),
    ])
    expect(noteCount()).toBe(0)

    const masodik = await issue({
      type: 'delivery', orderIds: ['rend-n'], issueDate: '2026-09-03',
      shipped: { 'rend-n': { qtyPc: 100 } }, confirmShortage: true,
    })
    expect(masodik.statusCode).toBe(201)
    expect(noteCount()).toBe(1)
    const mozgasok = getSqlite()
      .prepare(`select count(*) as n from inventory_transactions where order_id = 'rend-n'`)
      .get() as { n: number }
    expect(mozgasok.n).toBe(0)
  })

  it('hiányzó rendelés → 404, ismeretlen mező a törzsben → 400 (strict)', async () => {
    const nincs = await issue({
      type: 'delivery', orderIds: ['nincs-ilyen'], issueDate: '2026-09-03', shipped: {},
    })
    expect(nincs.statusCode).toBe(404)

    const rossz = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03', shipped: {}, akarmi: 1,
    })
    expect(rossz.statusCode).toBe(400)
  })
})

describe('delivery-notes CRUD (gyár) + kiegészítők', () => {
  it('GET /delivery-notes: az örökölt (migrált) jegy is listázódik, a JSON-mezők parse-olva', async () => {
    getSqlite()
      .prepare(
        `insert into delivery_notes (id, type, sequence_number, customer, order_ids)
         values ('orokolt-1', 'delivery', 'SZL0003', 'Seidel', '["rend-a"]')`,
      )
      .run()
    const res = await app.inject({ method: 'GET', url: '/api/v1/delivery-notes' })
    expect(res.statusCode).toBe(200)
    const { items, total } = res.json() as { items: Array<Record<string, unknown>>; total: number }
    expect(total).toBe(1)
    expect(items[0].orderIds).toEqual(['rend-a'])
  })

  it('a jegy-PATCH TELJESEN zárva — a kiállított bizonylat egyetlen mezője sem írható át', async () => {
    // A dátum-zár korábban a PECSÉTHEZ volt kötve (`sequenceNumber !== ''`), a
    // pecsét viszont csak az ELSŐ NYOMTATÁSKOR születik: Chromium nélküli gépen
    // (PDF-motor 'off') a már készletet mozgatott jegy dátuma korlátlanul
    // írható maradt. A zár ezért a KIÁLLÍTÁSHOZ került. A kliens sosem
    // PATCH-elt jegyet (SzallitasPage: csak lista + törlés + kiállítás).
    const kiallitas = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 10 } },
    })
    const { note } = kiallitas.json() as { note: { id: string; updatedAt: string } }

    for (const payload of [
      { sequenceNumber: 'SZL9999' },
      { issueDate: '2019-05-05' },
      { fileName: '../../../HAMIS.pdf' },
    ]) {
      const res = await app.inject({
        method: 'PATCH', url: `/api/v1/delivery-notes/${note.id}`,
        headers: { 'x-if-unmodified-since': note.updatedAt },
        payload,
      })
      expect(res.statusCode).toBe(403)
    }
    expect(noteRow(note.id).issue_date).toBe('2026-09-03')
    expect(noteRow(note.id).file_name).toBe('')
  })

  it('DELETE lomtárba tesz; készletet NEM tölt vissza (kimondott v3-viselkedés)', async () => {
    const kiallitas = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 200 } },
    })
    const { note } = kiallitas.json() as { note: { id: string } }
    expect(itemQty('t-a')).toBe(300)

    const torles = await app.inject({ method: 'DELETE', url: `/api/v1/delivery-notes/${note.id}` })
    expect(torles.statusCode).toBe(204)
    expect(noteRow(note.id)).toBeUndefined()
    const lomtar = getSqlite()
      .prepare(`select count(*) as n from trash where entity_type = 'deliveryNote' and entity_id = ?`)
      .get(note.id) as { n: number }
    expect(lomtar.n).toBe(1)
    expect(itemQty('t-a')).toBe(300) // NEM töltődött vissza
  })

  it('GET /delivery-notes/shipped-summary: rendelésenkénti szállított összeg — örökölt jegy = amountPc, CMR kihagyva; a statikus útvonal nyer a /:id felett', async () => {
    // Örökölt jegy (shipped_quantities NULL) a rend-b-re.
    getSqlite()
      .prepare(
        `insert into delivery_notes (id, type, sequence_number, customer, order_ids)
         values (?, 'delivery', 'SZL0001', 'Seidel', '["rend-b"]')`,
      )
      .run(randomUUID())
    // Részjegy + CMR-pár a rend-a-ra.
    await issue({
      type: 'cmr', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 100 } },
    })
    const res = await app.inject({ method: 'GET', url: '/api/v1/delivery-notes/shipped-summary' })
    expect(res.statusCode).toBe(200) // nem a gyár 404-e — a statikus szegmens nyer
    const summary = res.json() as Record<string, number>
    expect(summary['rend-b']).toBe(500) // örökölt jegy = teljes szállítás
    expect(summary['rend-a']).toBe(100) // a kísérő SZL viszi; a CMR nem duplázza
  })
})

/* ========================================================================= *
 * BIZTONSÁGI FELMÉRÉS — bizonylat-hamisítás (F1, F2) és a selejt-rés (F3).
 * A lépéssorok a futó rendszeren mért támadásokból származnak.
 * ========================================================================= */

describe('BIZTONSÁG — a bizonylat-azonosság KIZÁRÓLAG a pecsételő úton születhet', () => {
  it('F1: POST /delivery-notes (nyers CRUD) hamis sorszámmal/pillanatképpel NEM hoz létre jegyet', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/delivery-notes',
      payload: {
        type: 'delivery',
        sequenceNumber: 'SZL0001',
        customer: 'HAMIS DUP',
        orderIds: '[]',
        issueDate: '2026-09-04',
        customerTaxNumber: '11111111-1-11',
        senderName: 'HAMIS FELADO',
        customerSnapshotAt: '2026-09-04T00:00:00.000Z',
      },
    })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.message).toMatch(/kiállítás/i)
    expect(noteCount()).toBe(0)
  })

  it('F1: a duplikált sorszám sem megy át — valódi jegy mellé nyers CRUD-dal ugyanaz a szám', async () => {
    const kiallitas = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 10 } },
    })
    expect(kiallitas.statusCode).toBe(201)
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/delivery-notes',
      payload: { type: 'cmr', sequenceNumber: 'CMR9999', customer: 'HAMIS', orderIds: '[]' },
    })
    expect(res.statusCode).toBe(403)
    expect(noteCount()).toBe(1)
  })

  it('F2: pecsételt jegy issueDate-je NEM írható át — visszadátumozás zárva', async () => {
    const kiallitas = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-04',
      shipped: { 'rend-a': { qtyPc: 10 } },
    })
    const { note } = kiallitas.json() as { note: { id: string } }
    // Pecsét: az EGYETLEN út, ahogy a jegy sorszámot kap (50. döntés).
    const seq = ensureSequenceStamped(note.id, 'delivery', { userId: null, userName: 'teszt', requestId: null }, true, null)
    expect(seq).toMatch(/^SZL\d{4,}$/)
    const stamped = noteRow(note.id)

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/delivery-notes/${note.id}`,
      headers: { 'x-if-unmodified-since': String(stamped.updated_at) },
      payload: { issueDate: '2019-05-05' },
    })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.message).toMatch(/nem módosítható/i)
    expect(noteRow(note.id).issue_date).toBe('2026-09-04')
    expect(noteRow(note.id).sequence_number).toBe(seq)
  })

  it('F3: a selejt NEM fogyasztja a szállítási plafont — a jegy a teljes mennyiséget levonja', async () => {
    // 1) gyártás 300 db (rend-a, amountPc = 300), készlet 500 → 800
    const shift1 = await app.inject({
      method: 'POST', url: '/api/v1/shifts',
      payload: { orderId: 'rend-a', date: '2026-09-01', shift: 'de', startShots: 0, endShots: 300 },
    })
    expect(shift1.statusCode).toBe(201)
    expect(itemQty('t-a')).toBe(800)

    // 2) selejt 100 db (a termékben ez az EGYETLEN út: shiftId nélkül)
    const selejt = await app.inject({
      method: 'POST', url: '/api/v1/defects',
      payload: { orderId: 'rend-a', quantity: 100, reason: 'törés' },
    })
    expect(selejt.statusCode).toBe(201)
    expect(itemQty('t-a')).toBe(700)

    // 3) pótló gyártás 100 db
    const shift2 = await app.inject({
      method: 'POST', url: '/api/v1/shifts',
      payload: { orderId: 'rend-a', date: '2026-09-02', shift: 'de', startShots: 0, endShots: 100 },
    })
    expect(shift2.statusCode).toBe(201)
    expect(itemQty('t-a')).toBe(800)

    // 4) a teljes rendelés kiszállítása — hiány NÉLKÜL, TELJES levonással
    const kiallitas = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-04',
      shipped: { 'rend-a': { qtyPc: 300 } },
    })
    expect(kiallitas.statusCode).toBe(201)
    expect((kiallitas.json() as { shortages: unknown[] }).shortages).toEqual([])
    // 800 − 300 = 500; a hibás plafon (300 − 100 selejt) csak 200-at vont volna.
    expect(itemQty('t-a')).toBe(500)
  })
})

/**
 * BIZTONSÁGI FELMÉRÉS — bizonylat F3: a CMR és a kísérő szállítólevél „vagy
 * mindkettő, vagy egyik sem" párját KIZÁRÓLAG a kiállítás-service tartotta; a
 * törlés (a gyár puha törlése) megkerülte, és lógó hivatkozású félpár maradt.
 */
describe('CMR–SZL pár integritása a törlésnél (bizonylat F3)', () => {
  async function parKiallitas(): Promise<{ cmr: string; szl: string }> {
    const res = await issue({
      type: 'cmr', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 10 } },
    })
    expect(res.statusCode).toBe(201)
    const { note, linkedNote } = res.json() as { note: { id: string }; linkedNote: { id: string } }
    return { cmr: note.id, szl: linkedNote.id }
  }

  function linkOf(id: string): string | null {
    return (getSqlite().prepare(`select linked_note_id from delivery_notes where id = ?`).get(id) as {
      linked_note_id: string | null
    }).linked_note_id
  }

  it('a pár egyik felének törlése után a másikon NEM marad lógó hivatkozás', async () => {
    const { cmr, szl } = await parKiallitas()
    expect(linkOf(cmr)).toBe(szl)

    expect((await app.inject({ method: 'DELETE', url: `/api/v1/delivery-notes/${szl}` })).statusCode).toBe(204)
    expect(noteRow(szl)).toBeUndefined()
    expect(linkOf(cmr)).toBeNull()
  })

  it('a lomtárból visszaállítva a pár ismét összeáll', async () => {
    const { cmr, szl } = await parKiallitas()
    await app.inject({ method: 'DELETE', url: `/api/v1/delivery-notes/${szl}` })
    const trashId = (
      getSqlite()
        .prepare(`select id from trash where entity_type = 'deliveryNote' and entity_id = ?`)
        .get(szl) as { id: string }
    ).id
    expect((await app.inject({ method: 'POST', url: `/api/v1/trash/${trashId}/restore` })).statusCode).toBe(200)
    expect(linkOf(cmr)).toBe(szl)
    expect(linkOf(szl)).toBe(cmr)
  })
})

/**
 * A tulajdonos kimondott szabálya: „ha törlöm a szállítót akkor a rendelés
 * státuszának vissza kell állni kész-re". A Kiszállítva-t az EMBER kattintja
 * (59. döntés), a jegy törlése viszont elvonja alóla a fedezetet — a papír,
 * amire hivatkozott, már nem létezik.
 */
describe('jegy-törlés után a rendelés állapota visszaáll Kész-re', () => {
  function allapotIr(orderId: string, status: string): void {
    getSqlite().prepare(`update orders set status = ? where id = ?`).run(status, orderId)
  }

  function auditSorok(orderId: string): Array<{ changes: string | null }> {
    return getSqlite()
      .prepare(`select changes from audit_log where entity_type = 'order' and entity_id = ? and action = 'update'`)
      .all(orderId) as Array<{ changes: string | null }>
  }

  it('a teljes szállítás jegyét törölve Kiszállítva → Kész, nyommal az auditban', async () => {
    const kiallitas = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 300 } },
    })
    const { note } = kiallitas.json() as { note: { id: string } }
    allapotIr('rend-a', 'Kiszállítva') // ezt kattintja az ember a felajánlásra

    expect((await app.inject({ method: 'DELETE', url: `/api/v1/delivery-notes/${note.id}` })).statusCode).toBe(204)
    expect(orderStatusOf('rend-a')).toBe('Kész')
    expect(auditSorok('rend-a').map((r) => r.changes).join('')).toContain('Kiszállítva')
  })

  it('ha MÁSIK jegy még fedezi a teljes mennyiséget, a Kiszállítva MARAD', async () => {
    // `rend-k`: kikapcsolt auto_update_inventory → nincs levonás, két teljes
    // jegy is kiállítható ugyanarra a 100 db-ra.
    const elso = await issue({
      type: 'delivery', orderIds: ['rend-k'], issueDate: '2026-09-03',
      shipped: { 'rend-k': { qtyPc: 100 } },
    })
    await issue({
      type: 'delivery', orderIds: ['rend-k'], issueDate: '2026-09-04',
      shipped: { 'rend-k': { qtyPc: 100 } },
    })
    const { note } = elso.json() as { note: { id: string } }
    allapotIr('rend-k', 'Kiszállítva')

    await app.inject({ method: 'DELETE', url: `/api/v1/delivery-notes/${note.id}` })
    expect(orderStatusOf('rend-k')).toBe('Kiszállítva')
  })

  it('a SZÁMLÁZVA rendeléshez nem nyúl — a jegy törlése nem von vissza számlát', async () => {
    const kiallitas = await issue({
      type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 300 } },
    })
    const { note } = kiallitas.json() as { note: { id: string } }
    allapotIr('rend-a', 'Számlázva')

    await app.inject({ method: 'DELETE', url: `/api/v1/delivery-notes/${note.id}` })
    expect(orderStatusOf('rend-a')).toBe('Számlázva')
  })
})
