/**
 * A Rendelések képernyő tiszta rétege (`rendelesSeged.ts`).
 *
 * A tárhelyet az `offlineQueue.test.ts` idiómájával adjuk meg — minimális
 * `localStorage` a `globalThis`-en, jsdom nélkül (a vitest jsdom-környezetében
 * a Node saját, `--localstorage-file` nélküli `localStorage`-a takarja el a
 * jsdom-ét, és az `.clear()` ott nem is létezik).
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  AKTIV_ALLAPOTOK,
  ALAP_NEZET,
  RENDELES_ALLAPOTOK,
  allapotokRendezve,
  datumMegjelenit,
  hatralek,
  isoDatum,
  nezetIr,
  nezetOlvas,
  termekCimke,
} from './rendelesSeged'

/** Működő tárhely. Visszaadja a mögöttes térképet, hogy be lehessen írni. */
function tarhelyetAd(kezdet: Record<string, string> = {}): Map<string, string> {
  const map = new Map(Object.entries(kezdet))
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

/** Privát mód / letiltott tárhely: MINDKÉT irány dob. */
function tiltottTarhelyetAd(): void {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('SecurityError')
      },
      removeItem: () => undefined,
      clear: () => undefined,
    },
  })
}

beforeEach(() => {
  tarhelyetAd()
})

describe('állapot-készlet és -sorrend (53. döntés)', () => {
  it('pontosan a hat állapot, munkafolyamat-sorrendben', () => {
    expect(RENDELES_ALLAPOTOK).toEqual([
      'Felvéve',
      'Gyártásban',
      'Kész',
      'Kiszállítva',
      'Számlázva',
      'Szünetel',
    ])
  })

  it('az aktív készlet a Kiszállítva és a Számlázva NÉLKÜL van (52. döntés)', () => {
    expect(AKTIV_ALLAPOTOK).toEqual(['Felvéve', 'Gyártásban', 'Kész', 'Szünetel'])
  })

  it('a kattintási sorrendtől függetlenül kanonikus sorrendet ad', () => {
    expect(allapotokRendezve(['Szünetel', 'Felvéve', 'Kész'])).toEqual([
      'Felvéve',
      'Kész',
      'Szünetel',
    ])
  })

  it('ismétlést kiejt (a `?status=` így nem duplázódik)', () => {
    expect(allapotokRendezve(['Kész', 'Kész'])).toEqual(['Kész'])
  })

  it('ismeretlen (pl. v3-örökség) állapotot eldob, nem ír át némán', () => {
    expect(allapotokRendezve(['Kiszállítva/Számlázva', 'Folyamatban', 'Kész'])).toEqual(['Kész'])
  })
})

describe('dátum', () => {
  it('a kötőjeles alakot változatlanul adja', () => {
    expect(isoDatum('2026-05-26')).toBe('2026-05-26')
  })

  it('a per-jeles v1-örökséget is átveszi (a 0004 migráció előtti mentésekhez)', () => {
    expect(isoDatum('2026/07/03')).toBe('2026-07-03')
  })

  it('üres és értelmezhetetlen értékre üres — a mező inkább üres, mint hibás', () => {
    expect(isoDatum('')).toBe('')
    expect(isoDatum(null)).toBe('')
    expect(isoDatum(undefined)).toBe('')
    expect(isoDatum('tegnap')).toBe('')
  })

  it('megjelenítés magyar alakban, hiányzó értékre gondolatjel', () => {
    expect(datumMegjelenit('2026/07/03')).toBe('2026. 07. 03.')
    expect(datumMegjelenit('')).toBe('—')
  })
})

describe('hátralék', () => {
  it('rendelt − szállított', () => {
    expect(hatralek(7250, 2000)).toBe(5250)
  })

  it('szállítás nélkül a teljes mennyiség hátralék', () => {
    expect(hatralek(500, 0)).toBe(500)
  })

  it('a túlszállítás nem negatív hátralék', () => {
    expect(hatralek(100, 130)).toBe(0)
  })
})

describe('termekCimke — a 14 névtelen termék nem lehet üres sor a választóban', () => {
  it('a nevet adja, ha van', () => {
    expect(termekCimke({ productName: 'Fedél', drawingNumber: 'R-12' })).toBe('Fedél')
  })

  it('üres név esetén a rajzszámra esik vissza', () => {
    expect(termekCimke({ productName: '', drawingNumber: 'R-12' })).toBe('R-12')
  })

  it('rajzszám nélkül a cikkszámra', () => {
    expect(termekCimke({ productName: '  ', drawingNumber: '', articleNumber: 'C-9' })).toBe('C-9')
  })

  it('ha semmi sincs, akkor is azonosítható feliratot ad', () => {
    expect(termekCimke({})).toBe('(névtelen termék)')
  })
})

describe('a nézet megjegyzése eszközönként (52. döntés)', () => {
  it('első nyitáskor az aktív állapotok, határidő szerint rendezve', () => {
    expect(nezetOlvas()).toEqual(ALAP_NEZET)
    expect(ALAP_NEZET.allapotok).toEqual(['Felvéve', 'Gyártásban', 'Kész', 'Szünetel'])
    expect(ALAP_NEZET.sort).toBe('requiredDate')
  })

  it('körbejár: amit kiírunk, azt olvassuk vissza', () => {
    const nezet = {
      q: 'M2611',
      allapotok: ['Számlázva' as const],
      vevoId: 'vevo-1',
      from: '2026-01-01',
      to: '2026-12-31',
      sort: '-requiredDate',
    }
    nezetIr(nezet)
    expect(nezetOlvas()).toEqual(nezet)
  })

  it('az ÜRES állapot-kijelölés érvényes mentés („minden állapot"), nem esik vissza', () => {
    nezetIr({ ...ALAP_NEZET, allapotok: [] })
    expect(nezetOlvas().allapotok).toEqual([])
  })

  it('sérült JSON-ra az alapnézet jön, nem hiba', () => {
    tarhelyetAd({ 'pp-rendelesek-nezet': '{ ez nem json' })
    expect(nezetOlvas()).toEqual(ALAP_NEZET)
  })

  it('a hibás mezők egyenként esnek vissza, a jók megmaradnak', () => {
    tarhelyetAd({
      'pp-rendelesek-nezet': JSON.stringify({
        q: 42,
        allapotok: 'Kész',
        vevoId: 'vevo-2',
        from: 'tegnap',
        to: '2026-12-31',
        sort: 'pos',
      }),
    })
    expect(nezetOlvas()).toEqual({
      q: '',
      // nem tömb → az alapértelmezett aktív készlet
      allapotok: ['Felvéve', 'Gyártásban', 'Kész', 'Szünetel'],
      vevoId: 'vevo-2',
      from: '',
      to: '2026-12-31',
      // 54. döntés: a `pos` NEM rendezhető mező — visszaesik az alapértékre
      sort: 'requiredDate',
    })
  })

  it('privát mód: az olvasás az alapnézetet adja, az írás nem dob', () => {
    tiltottTarhelyetAd()

    expect(nezetOlvas()).toEqual(ALAP_NEZET)
    expect(() => nezetIr({ ...ALAP_NEZET, q: 'akármi' })).not.toThrow()
  })
})
