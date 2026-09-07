/**
 * deliveryService — a kiállítás EGY szerver-tranzakciójának (60. döntés)
 * service-szintű tesztjei. A HTTP-szintű mérések a
 * `routes/deliveryNotes.test.ts`-ben élnek; itt az van, ami route nélkül
 * pontosabb: a nettó-levonás képlete, a minden-vagy-semmi visszagörgetés és a
 * remaining-map (két rendelés ugyanarra a tételre).
 */
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { getSqlite } from '../db/connection.js'
import type { AuditActor } from './auditService.js'
import { buildTestApp } from '../test/helpers.js'
import { ShortageNeedsConfirmation, issueDeliveryNote } from './deliveryService.js'
import { netDeductedForOrder } from './inventoryService.js'

const actor: AuditActor = { userId: 'user-1', userName: 'Teszt Elek', requestId: null }

function seed(): void {
  const c = getSqlite()
  c.prepare(`insert into customers (id, name) values ('vevo-1', 'Seidel')`).run()
  c.prepare(`insert into users (id, name, role, active) values ('user-1', 'Teszt Elek', 'operator', 1)`).run()
  c.prepare(
    `insert into products (id, customer_id, customer_name_snapshot, product_name, drawing_number, nest_count)
     values ('termek-1', 'vevo-1', 'Seidel', 'Fedél', 'RSZ-1', 4)`,
  ).run()
  const rendeles = c.prepare(
    `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name, order_number, amount_pc)
     values (?, 'vevo-1', 'Seidel', 'termek-1', 'Fedél', ?, ?)`,
  )
  rendeles.run('rend-a', 'MEGR-A', 300)
  rendeles.run('rend-b', 'MEGR-B', 100)
  c.prepare(
    `insert into inventory_items
       (id, product_id, product_name, drawing_number, customer_id, customer_name_snapshot, quantity, total_shots, item_type)
     values ('t-a', 'termek-1', 'Fedél', 'RSZ-1', 'vevo-1', 'Seidel', 100, 0, 'termek')`,
  ).run()
}

function tx(itemId: string, quantity: number, type: string, orderId: string | null, shiftId: string | null): void {
  getSqlite()
    .prepare(
      `insert into inventory_transactions (id, inventory_item_id, type, quantity, order_id, shift_id, notes)
       values (?, ?, ?, ?, ?, ?, '')`,
    )
    .run(randomUUID(), itemId, type, quantity, orderId, shiftId)
}

function itemQty(id: string): number {
  return (getSqlite().prepare(`select quantity from inventory_items where id = ?`).get(id) as { quantity: number })
    .quantity
}

beforeEach(async () => {
  await buildTestApp()
  seed()
})

describe('netDeductedForOrder — a v3 partialShipment képlete', () => {
  it('csak a műszak NÉLKÜLI (shift_id IS NULL) tranzakciók out−in összege, alul 0-ra vágva', () => {
    tx('t-a', 200, 'out', 'rend-a', null) // szállítás-forrás
    tx('t-a', 50, 'in', 'rend-a', null) // visszatöltés
    tx('t-a', 100, 'out', 'rend-a', 'muszak-1') // műszakos — NEM számít
    tx('t-a', 30, 'out', 'rend-b', null) // másik rendelés — nem számít
    expect(netDeductedForOrder('rend-a')).toBe(150)
    expect(netDeductedForOrder('rend-b')).toBe(30)
    expect(netDeductedForOrder('rend-nincs')).toBe(0)
  })

  it('az árva (törölt tételre mutató) sor BELESZÁMÍT — a plafon csak kisebb lehet', () => {
    tx('nincs-ilyen-tetel', 40, 'out', 'rend-a', null)
    expect(netDeductedForOrder('rend-a')).toBe(40)
  })

  it('több in mint out → 0 (nem negatív)', () => {
    tx('t-a', 50, 'in', 'rend-a', null)
    expect(netDeductedForOrder('rend-a')).toBe(0)
  })
})

describe('issueDeliveryNote — service-szintű élek', () => {
  it('minden-vagy-semmi: kényszerített audit-hiba esetén jegy és készlet-mozgás SEM születik', () => {
    // A kényszerített hiba: az audit_log.user_id idegenkulcsa nem létező
    // felhasználóra mutat — a recordAudit INSERT-je a tranzakción BELÜL bukik.
    const rosszActor: AuditActor = { userId: 'nincs-ilyen-user', userName: 'szellem', requestId: null }
    expect(() =>
      issueDeliveryNote(
        { type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03', shipped: { 'rend-a': { qtyPc: 50 } } },
        rosszActor,
      ),
    ).toThrow()
    const jegyek = getSqlite().prepare(`select count(*) as n from delivery_notes`).get() as { n: number }
    expect(jegyek.n).toBe(0)
    expect(itemQty('t-a')).toBe(100)
    const mozgasok = getSqlite()
      .prepare(`select count(*) as n from inventory_transactions where order_id = 'rend-a'`)
      .get() as { n: number }
    expect(mozgasok.n).toBe(0)
  })

  it('remaining-map: két rendelés ugyanarra a tételre nem ígéri el kétszer ugyanazt a készletet', () => {
    // Mindkét rendelés a termek-1 tételére fut (t-a, 100 db). 80+80 kérés:
    // az első 80-at kap, a másodiknak már csak 20 marad → hiány 60.
    let hiba: unknown
    try {
      issueDeliveryNote(
        {
          type: 'delivery',
          orderIds: ['rend-a', 'rend-b'],
          issueDate: '2026-09-03',
          shipped: { 'rend-a': { qtyPc: 80 }, 'rend-b': { qtyPc: 80 } },
        },
        actor,
      )
    } catch (err) {
      hiba = err
    }
    expect(hiba).toBeInstanceOf(ShortageNeedsConfirmation)
    const shortages = (hiba as ShortageNeedsConfirmation).shortages
    expect(shortages).toEqual([
      expect.objectContaining({ orderId: 'rend-b', requested: 80, available: 20, shortage: 60 }),
    ])
    expect(itemQty('t-a')).toBe(100) // semmi nem commitolódott

    // Megerősítve: részleges levonás — 80 + 20, a tétel 0-ra fut.
    const result = issueDeliveryNote(
      {
        type: 'delivery',
        orderIds: ['rend-a', 'rend-b'],
        issueDate: '2026-09-03',
        shipped: { 'rend-a': { qtyPc: 80 }, 'rend-b': { qtyPc: 80 } },
        confirmShortage: true,
      },
      actor,
    )
    expect(itemQty('t-a')).toBe(0)
    expect(result.shortages).toHaveLength(1)
  })
})

/**
 * BIZTONSÁGI FELMÉRÉS — a kiállítás két maradék éle.
 */
describe('issueDeliveryNote — biztonsági élek', () => {
  it('ÖRÖKÖLT negatív polcnál a hiány-sor nem ad értelmetlen számot (keszlet-pénz F1)', () => {
    // A `bookInventory` őre óta negatív polc már nem KELETKEZHET, de a v3-ból
    // örökölt adatban lehet ilyen sor. Az `available` alul 0-ra vágva: a
    // dialógus „kért 0 / készleten −50 / hiány 50" sora értelmetlen volt.
    getSqlite().prepare(`update inventory_items set quantity = -50 where id = 't-a'`).run()
    // A rendelésre a teljes 300 már le van vonva → a nettó plafon 0-ra vág.
    tx('t-a', 300, 'out', 'rend-a', null)

    const result = issueDeliveryNote(
      { type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03', shipped: { 'rend-a': { qtyPc: 10 } } },
      actor,
    )
    expect(result.shortages).toEqual([])
    expect(itemQty('t-a')).toBe(-50) // a jegy nem nyúlt hozzá
  })

  it('a MEGISMÉTELT (dupla kattintás / hálózati retry) kiállítás nem gyárt második jegyet (keszlet-pénz F5)', () => {
    const input = {
      type: 'delivery' as const,
      orderIds: ['rend-a'],
      issueDate: '2026-09-03',
      shipped: { 'rend-a': { qtyPc: 40 } },
    }
    const elso = issueDeliveryNote(input, actor)
    const masodik = issueDeliveryNote(input, actor)

    expect(masodik.note.id).toBe(elso.note.id)
    const jegyek = getSqlite().prepare(`select count(*) as n from delivery_notes`).get() as { n: number }
    expect(jegyek.n).toBe(1)
    expect(itemQty('t-a')).toBe(60) // EGYSZER vontunk le, nem kétszer nulláztunk
  })

  it('…de a SZÁNDÉKOS második részszállítás (más mennyiség) továbbra is új jegy', () => {
    const elso = issueDeliveryNote(
      { type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03', shipped: { 'rend-a': { qtyPc: 40 } } },
      actor,
    )
    const masodik = issueDeliveryNote(
      { type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-03', shipped: { 'rend-a': { qtyPc: 30 } } },
      actor,
    )
    expect(masodik.note.id).not.toBe(elso.note.id)
    expect(itemQty('t-a')).toBe(30)
  })

  it('a KÉSZLETMOZGÁS NÉLKÜL kiállított jegy nem megy át némán (keszlet-pénz F5 gyökere)', () => {
    // A nettó-plafon helyesen véd a kétszeres levonástól — de emiatt egy MÁR
    // TELJESEN LEVONT rendelésre a `deduct` 0, a `shortage` szintén 0, tehát
    // eddig SEMMI nem jelezte, hogy a papír mennyiséget állít, a polc viszont
    // nem mozdult. Nem tiltjuk (pótló/helyesbítő bizonylat jogos), de kimondjuk.
    tx('t-a', 300, 'out', 'rend-a', null) // a rendelés teljes 300-a már levonva

    const result = issueDeliveryNote(
      { type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-04', shipped: { 'rend-a': { qtyPc: 120 } } },
      actor,
    )

    expect(result.shortages).toEqual([]) // NEM hiány — a plafon szándékosan 0
    expect(result.noStockMovement).toEqual([
      expect.objectContaining({
        orderId: 'rend-a',
        shipNow: 120,
        alreadyDeducted: 300,
        amountPc: 300,
      }),
    ])
    expect(itemQty('t-a')).toBe(100) // a polc tényleg nem mozdult

    // …és a napló őrzi (42. döntés: az audit nem törölhető).
    const naplo = getSqlite()
      .prepare(
        `select changes from audit_log where entity_type = 'deliveryNote' and entity_id = ?`,
      )
      .get(result.note.id) as { changes: string }
    expect(naplo.changes).toContain('noStockMovement')
    expect(naplo.changes).toContain('120')
  })

  it('TÖRÖLT jegy ÚJRAKIÁLLÍTÁSA nem von le másodszor (lánc-3)', () => {
    // A rendszer SAJÁT javítási útja: a jegy nem PATCH-elhető, „hibás jegyet
    // törölni és újat kiállítani kell". A törlés a sort a LOMTÁRBA teszi (a
    // delivery_notes-ból kikerül), a készletet SZÁNDÉKOSAN nem tölti vissza —
    // az újrakiállítás viszont a rendelt mennyiséghez mért plafonba ütközött
    // csak, nem a MÁR KIÁLLÍTOTT papírokhoz, így némán másodszor is levont.
    const elso = issueDeliveryNote(
      { type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-04', shipped: { 'rend-a': { qtyPc: 40 } } },
      actor,
    )
    expect(itemQty('t-a')).toBe(60)

    getSqlite().prepare(`delete from delivery_notes where id = ?`).run(elso.note.id)

    const ujra = issueDeliveryNote(
      { type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-04', shipped: { 'rend-a': { qtyPc: 40 } } },
      actor,
    )
    expect(itemQty('t-a')).toBe(60) // EGY fizikai szállítmány = EGY levonás
    expect(ujra.noStockMovement).toEqual([
      expect.objectContaining({ orderId: 'rend-a', shipNow: 40, alreadyDeducted: 40 }),
    ])
  })

  it('a MÁSODIK, valódi részszállítás továbbra is levon (a papír-plafon nem zár be)', () => {
    issueDeliveryNote(
      { type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-04', shipped: { 'rend-a': { qtyPc: 40 } } },
      actor,
    )
    const masodik = issueDeliveryNote(
      { type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-05', shipped: { 'rend-a': { qtyPc: 30 } } },
      actor,
    )
    expect(itemQty('t-a')).toBe(30)
    expect(masodik.noStockMovement).toEqual([])
  })

  it('a NORMÁL részszállítás nem kap készletmozgás-jelzést', () => {
    const result = issueDeliveryNote(
      { type: 'delivery', orderIds: ['rend-a'], issueDate: '2026-09-04', shipped: { 'rend-a': { qtyPc: 40 } } },
      actor,
    )
    expect(result.noStockMovement).toEqual([])
    expect(itemQty('t-a')).toBe(60)
  })
})
