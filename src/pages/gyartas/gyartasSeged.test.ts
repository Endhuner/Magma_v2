/**
 * Az Élő gyártás tiszta segédrétege — szekcióba sorolás, kereső-szűrés és a
 * nézet-mentés validáló mintája (52. döntés).
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  ELO_SZEKCIOK,
  ALAP_NEZET,
  nezetIr,
  nezetOlvas,
  szekciokba,
  szurtRendelesek,
} from './gyartasSeged'

const minta = [
  { id: 'a', status: 'Gyártásban', productName: 'Fedél', customerName: 'Fém Kft.', orderNumber: 'M-1', ownOrderNumber: 'S-1' },
  { id: 'b', status: 'Felvéve', productName: 'Persely', customerName: 'Acél Bt.', orderNumber: 'M-2', ownOrderNumber: '' },
  { id: 'c', status: 'Szünetel', productName: 'Ház', customerName: 'Fém Kft.', orderNumber: 'M-3', ownOrderNumber: '' },
  { id: 'd', status: 'Kész', productName: 'Fedél v2', customerName: 'Réz Zrt.', orderNumber: 'M-4', ownOrderNumber: '' },
]

describe('szekciokba', () => {
  it('a négy élő szekcióba sorol, a megadott sorrendben', () => {
    expect(ELO_SZEKCIOK).toEqual(['Gyártásban', 'Felvéve', 'Szünetel', 'Kész'])
    const s = szekciokba(minta)
    expect(s.Gyártásban.map((o) => o.id)).toEqual(['a'])
    expect(s.Felvéve.map((o) => o.id)).toEqual(['b'])
    expect(s.Szünetel.map((o) => o.id)).toEqual(['c'])
    expect(s.Kész.map((o) => o.id)).toEqual(['d'])
  })
})

describe('szurtRendelesek', () => {
  it('termékre, vevőre, rendelésszámra és saját számra szűr, kisbetű-érzéketlenül', () => {
    expect(szurtRendelesek(minta, 'fedél').map((o) => o.id)).toEqual(['a', 'd'])
    expect(szurtRendelesek(minta, 'FÉM').map((o) => o.id)).toEqual(['a', 'c'])
    expect(szurtRendelesek(minta, 'm-2').map((o) => o.id)).toEqual(['b'])
    expect(szurtRendelesek(minta, 's-1').map((o) => o.id)).toEqual(['a'])
    expect(szurtRendelesek(minta, '')).toEqual(minta)
  })
})

/** Működő tárhely a globálison — a rendelesSeged.test idiómája. */
function tarhelyetAd(): Map<string, string> {
  const map = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
    },
  })
  return map
}

describe('nézet-mentés (52. döntés, kulcs: pp-gyartas-nezet)', () => {
  let map: Map<string, string>
  beforeEach(() => {
    map = tarhelyetAd()
  })

  it('mentett nézet visszaolvasható; sérült érték az alapnézetre esik', () => {
    nezetIr({ q: 'fedél', szekciok: ['Gyártásban'] })
    expect(nezetOlvas()).toEqual({ q: 'fedél', szekciok: ['Gyártásban'] })

    map.set('pp-gyartas-nezet', '{nem json')
    expect(nezetOlvas()).toEqual(ALAP_NEZET)

    map.set('pp-gyartas-nezet', JSON.stringify({ q: 5, szekciok: ['Kamu', 'Kész'] }))
    expect(nezetOlvas()).toEqual({ q: '', szekciok: ['Kész'] })
  })
})
