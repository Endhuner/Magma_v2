/**
 * Hátralék-mag (10. terv 3. feladat, 59. döntés) — tiszta függvények: a
 * szerver ÉS a kliens ugyanazt a képletet futtatja. A v3
 * `partialShipment.ts:12-32` hű portja.
 */
import { describe, expect, it } from 'vitest'
import { backlogForOrder, shippedForOrder, type ShipmentNoteLike } from './shipmentCalc.ts'

const notes: ShipmentNoteLike[] = [
  // örökölt jegy: nincs shippedQuantities → TELJES szállításnak számít
  // (v3-kompatibilitás — 30 ilyen él a valós adatban)
  { type: 'delivery', orderIds: ['r1'], shippedQuantities: null },
  // részjegy: a tárolt qtyPc számít
  {
    type: 'delivery',
    orderIds: ['r2', 'r3'],
    shippedQuantities: { r2: { qtyPc: 100 }, r3: { qtyPc: 50 } },
  },
  // CMR: KIMARAD (a kísérő SZL viszi a mennyiséget — különben duplázna)
  { type: 'cmr', orderIds: ['r2'], shippedQuantities: { r2: { qtyPc: 100 } } },
]

describe('shippedForOrder / backlogForOrder', () => {
  it('örökölt (shippedQuantities nélküli) jegy = teljes szállítás', () => {
    expect(shippedForOrder(notes, 'r1', 500)).toBe(500)
  })

  it('részjegy: a jegyenkénti qtyPc kumulálódik; a CMR kimarad', () => {
    expect(shippedForOrder(notes, 'r2', 500)).toBe(100)
    expect(shippedForOrder(notes, 'r3', 500)).toBe(50)
  })

  it('hátralék = rendelt − szállított, sosem negatív', () => {
    expect(backlogForOrder(notes, 'r2', 500)).toBe(400)
    expect(backlogForOrder(notes, 'r1', 500)).toBe(0)
    expect(backlogForOrder([], 'rX', 300)).toBe(300)
  })

  it('az összeg NEM plafonozódik (a túlszállítás látszódjon) — a hátralékot a max(0,…) védi', () => {
    const ketto: ShipmentNoteLike[] = [
      notes[0],
      { type: 'delivery', orderIds: ['r1'], shippedQuantities: null },
    ]
    expect(shippedForOrder(ketto, 'r1', 500)).toBe(1000) // két örökölt jegy = 2 × amountPc
    expect(backlogForOrder(ketto, 'r1', 500)).toBe(0)
  })

  it('shippedQuantities LÉTEZIK, de a rendeléshez nincs bejegyzés → amountPc (v3-viselkedés)', () => {
    const vegyes: ShipmentNoteLike[] = [
      { type: 'delivery', orderIds: ['r1', 'r9'], shippedQuantities: { r1: { qtyPc: 10 } } },
    ]
    expect(shippedForOrder(vegyes, 'r9', 200)).toBe(200)
  })

  it('a más rendelésre szóló jegy nem számít bele', () => {
    expect(shippedForOrder(notes, 'r9', 400)).toBe(0)
    expect(backlogForOrder(notes, 'r9', 400)).toBe(400)
  })
})
