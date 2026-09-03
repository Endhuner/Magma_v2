import { describe, expect, it } from 'vitest'
import { mohuHianyzoMezok, okmanyszamValasztek } from './urlapokSeged'

const jegyek = [
  { type: 'delivery', sequenceNumber: 'SZL0023', customer: 'Seidel', createdAt: '2026-09-02T08:00:00.000Z' },
  { type: 'delivery', sequenceNumber: 'SZL0011', customer: 'Gustav', createdAt: '2026-08-20T08:00:00.000Z' }, // 14 napja — kiesik
  { type: 'cmr', sequenceNumber: 'CMR0007', customer: 'Seidel', createdAt: '2026-09-02T08:00:00.000Z' }, // CMR — kiesik
  { type: 'delivery', sequenceNumber: '', customer: 'Névtelen', createdAt: '2026-09-03T08:00:00.000Z' }, // pecsételetlen — kiesik
] as const

describe('okmányszám-datalist (10 nap, csak SZL, csak pecsételt)', () => {
  it('csak a friss, sorszámozott szállítóleveleket kínálja, legfrissebb elöl', () => {
    const lista = okmanyszamValasztek([...jegyek], '2026-09-03')
    expect(lista).toEqual([
      { ertek: 'SZL0023', felirat: 'SZL0023 · Seidel · 2026. 09. 02.' },
    ])
  })

  it('pontosan 10 napos jegy még benne van, a 11 napos már nem', () => {
    const hatar = [
      { type: 'delivery' as const, sequenceNumber: 'SZL-10', customer: 'A', createdAt: '2026-08-24T23:00:00.000Z' },
      { type: 'delivery' as const, sequenceNumber: 'SZL-11', customer: 'B', createdAt: '2026-08-23T23:00:00.000Z' },
    ]
    const lista = okmanyszamValasztek(hatar, '2026-09-03')
    expect(lista.map((s) => s.ertek)).toEqual(['SZL-10'])
  })

  it('üres jegy-lista (nincs delivery-notes jog) → üres választék, nem hibázik', () => {
    expect(okmanyszamValasztek([], '2026-09-03')).toEqual([])
  })
})

describe('MOHU kötelező mezők', () => {
  it('dátum és szállítás módja nélkül nem küldhető', () => {
    expect(mohuHianyzoMezok({ date: '', transportMode: 'Begyűjtés' })).toEqual(['Dátum'])
    expect(mohuHianyzoMezok({ date: '2026-09-03', transportMode: '' })).toEqual(['Szállítás módja'])
    expect(mohuHianyzoMezok({ date: '', transportMode: '' })).toEqual(['Dátum', 'Szállítás módja'])
    expect(mohuHianyzoMezok({ date: '2026-09-03', transportMode: 'Áttárolás' })).toEqual([])
  })
})
