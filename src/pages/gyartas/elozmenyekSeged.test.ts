/**
 * Az Előzmények tiszta segédrétege — memóriában szűrünk (55 sor), az
 * összesítő a SZŰRT halmazra számol (9. terv 3. feladat).
 */
import { describe, expect, it } from 'vitest'
import { osszesito, rendezettSorok, szurtSorok } from './elozmenyekSeged'

const minta = [
  {
    id: 'a',
    date: '2026-05-10',
    shift: 'de',
    machineId: 'agrati',
    machineName: 'Agrati',
    customerName: 'Fém Kft.',
    productName: 'Fedél',
    designation: 'RJ-101',
    orderNumber: 'M-1',
    ownOrderNumber: 'S-1',
    notes: '',
    shotsCount: 100,
    producedQuantity: 200,
  },
  {
    id: 'b',
    date: '2026-05-20',
    shift: 'du',
    machineId: 'agrati',
    machineName: 'Agrati',
    customerName: 'Acél Bt.',
    productName: 'Fedél v2',
    designation: '',
    orderNumber: 'M-2',
    ownOrderNumber: '',
    notes: '',
    shotsCount: 300,
    producedQuantity: 600,
  },
  {
    id: 'c',
    date: '2026-06-02',
    shift: 'de',
    machineId: 'idra',
    machineName: 'Idra',
    customerName: 'Fém Kft.',
    productName: 'Fedél',
    designation: 'RJ-101',
    orderNumber: 'M-3',
    ownOrderNumber: '',
    notes: 'éles szerszám',
    shotsCount: 50,
    producedQuantity: 100,
  },
  {
    // Gép nélküli migrált sor — 16 ilyen él a valós adatban.
    id: 'd',
    date: '2026-05-15',
    shift: 'de',
    machineId: null,
    machineName: '',
    customerName: 'Réz Zrt.',
    productName: 'Persely',
    designation: '',
    orderNumber: 'M-4',
    ownOrderNumber: '',
    notes: '',
    shotsCount: 10,
    producedQuantity: 10,
  },
]

describe('szurtSorok', () => {
  it('a szűrés dátumtartományra, gépre, vevőre és szabadszövegre szűkít', () => {
    const sorok = szurtSorok(minta, {
      tol: '2026-05-01',
      ig: '2026-05-31',
      gepId: 'agrati',
      szoveg: 'fedél',
    })
    expect(sorok.length).toBeGreaterThan(0)
    expect(sorok.every((s) => s.date <= '2026-05-31' && s.machineId === 'agrati')).toBe(true)
  })

  it('a vevő-szűrő a vevő nevére szűkít, a szabadszöveg a megjegyzésben is keres', () => {
    expect(szurtSorok(minta, { vevo: 'Fém Kft.' }).map((s) => s.id)).toEqual(['a', 'c'])
    expect(szurtSorok(minta, { szoveg: 'éles' }).map((s) => s.id)).toEqual(['c'])
    expect(szurtSorok(minta, {})).toEqual(minta)
  })

  it('gép nélküli sor a szűretlen listában marad, gép-szűrőnél kiesik', () => {
    expect(szurtSorok(minta, {}).some((s) => s.id === 'd')).toBe(true)
    expect(szurtSorok(minta, { gepId: 'agrati' }).some((s) => s.id === 'd')).toBe(false)
  })
})

describe('osszesito', () => {
  it('az összesítő a SZŰRT halmazra számol: műszak, lövés, darab, átlag lövés/műszak', () => {
    expect(
      osszesito([
        { shotsCount: 100, producedQuantity: 200 },
        { shotsCount: 300, producedQuantity: 600 },
      ]),
    ).toEqual({ muszak: 2, loves: 400, darab: 800, atlagLoves: 200 })
  })

  it('üres halmazon nem oszt nullával', () => {
    expect(osszesito([])).toEqual({ muszak: 0, loves: 0, darab: 0, atlagLoves: 0 })
  })
})

describe('rendezettSorok', () => {
  it('dátum+műszak: azonos napon a de megelőzi a du-t; a "-" előtag fordít', () => {
    const azonosNap = [
      { date: '2026-05-10', shift: 'du', shotsCount: 1, producedQuantity: 1 },
      { date: '2026-05-10', shift: 'de', shotsCount: 2, producedQuantity: 2 },
      { date: '2026-05-09', shift: 'du', shotsCount: 3, producedQuantity: 3 },
    ]
    expect(rendezettSorok(azonosNap, 'datum').map((s) => s.shotsCount)).toEqual([3, 2, 1])
    expect(rendezettSorok(azonosNap, '-datum').map((s) => s.shotsCount)).toEqual([1, 2, 3])
  })

  it('lövés és darab szerint számmal rendez, az eredetit nem írja át', () => {
    const sorok = rendezettSorok(minta, '-loves')
    expect(sorok.map((s) => s.shotsCount)).toEqual([300, 100, 50, 10])
    expect(rendezettSorok(minta, 'darab').map((s) => s.producedQuantity)).toEqual([10, 100, 200, 600])
    expect(minta[0].id).toBe('a')
  })
})
