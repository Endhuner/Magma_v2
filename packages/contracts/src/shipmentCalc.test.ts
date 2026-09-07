/**
 * Hátralék-mag (10. terv 3. feladat, 59. döntés) — tiszta függvények: a
 * szerver ÉS a kliens ugyanazt a képletet futtatja. A v3
 * `partialShipment.ts:12-32` hű portja.
 */
import { describe, expect, it } from 'vitest'
import {
  backlogForOrder,
  packagingForShipment,
  shippedForOrder,
  type ShipmentNoteLike,
} from './shipmentCalc.ts'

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

  it('a MENNYISÉGGEL kiállított jegyek összege NEM plafonozódik (a valós túlszállítás látszódjon)', () => {
    const ketto: ShipmentNoteLike[] = [
      { type: 'delivery', orderIds: ['r1'], shippedQuantities: { r1: { qtyPc: 400 } } },
      { type: 'delivery', orderIds: ['r1'], shippedQuantities: { r1: { qtyPc: 300 } } },
    ]
    expect(shippedForOrder(ketto, 'r1', 500)).toBe(700)
    expect(backlogForOrder(ketto, 'r1', 500)).toBe(0)
  })

  it('UGYANARRA a rendelésre TÖBB örökölt jegy: csak EGY számít teljes szállításnak', () => {
    // Éles adat (v3-ból migrált): a 4500105053 rendelésen HÁROM mennyiség
    // nélküli jegy ül (SZL0004/0008/0009) — a szorzás 250 000 db-ból 750 000
    // db „túlszállítást" gyártott, és a valós hátralékot 0-ra nyomta.
    const harom: ShipmentNoteLike[] = [
      { type: 'delivery', orderIds: ['r1'], shippedQuantities: null },
      { type: 'delivery', orderIds: ['r1'], shippedQuantities: null },
      { type: 'delivery', orderIds: ['r1'], shippedQuantities: null },
    ]
    expect(shippedForOrder(harom, 'r1', 500)).toBe(500)
    expect(backlogForOrder(harom, 'r1', 500)).toBe(0)
  })

  it('vegyes: örökölt jegy + mennyiséges jegy — az örökölt EGYSZER, a mennyiséges hozzáadódik', () => {
    const vegyes: ShipmentNoteLike[] = [
      { type: 'delivery', orderIds: ['r1'], shippedQuantities: null },
      { type: 'delivery', orderIds: ['r1'], shippedQuantities: null },
      { type: 'delivery', orderIds: ['r1'], shippedQuantities: { r1: { qtyPc: 120 } } },
    ]
    expect(shippedForOrder(vegyes, 'r1', 500)).toBe(620)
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

describe('packagingForShipment — a részszállítás papírja nem a teljes rendelésé', () => {
  const rendeles = {
    amountPc: 1000,
    boxesCount: 10,
    palletsCount: 2,
    grossWeightKg: 230,
    piecesPerBox: 100,
  }

  it('részmennyiség: a doboz a befagyasztott db/dobozból, a raklap és a súly arányosítva', () => {
    expect(packagingForShipment(rendeles, 200)).toEqual({
      boxes: 2,
      pallets: 1,
      grossWeightKg: 46,
    })
  })

  it('teljes (vagy annál nagyobb) szállítás: BÁJTRA a rendelés értéke', () => {
    expect(packagingForShipment(rendeles, 1000)).toEqual({ boxes: 10, pallets: 2, grossWeightKg: 230 })
    expect(packagingForShipment(rendeles, 1500)).toEqual({ boxes: 10, pallets: 2, grossWeightKg: 230 })
    expect(packagingForShipment(rendeles, 0)).toEqual({ boxes: 10, pallets: 2, grossWeightKg: 230 })
  })

  it('ismeretlen db/doboznál a dobozszám is arányosított, felfelé kerekítve', () => {
    expect(packagingForShipment({ ...rendeles, piecesPerBox: null }, 250)).toEqual({
      boxes: 3,
      pallets: 1,
      grossWeightKg: 57.5,
    })
  })

  it('üres rendelés-oszlopok nem gyártanak számot', () => {
    expect(
      packagingForShipment(
        { amountPc: 1000, boxesCount: null, palletsCount: null, grossWeightKg: null, piecesPerBox: null },
        200,
      ),
    ).toEqual({ boxes: 0, pallets: 0, grossWeightKg: 0 })
  })
})
