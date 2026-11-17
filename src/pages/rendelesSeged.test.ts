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
  ALAP_OSZLOPOK,
  ALAP_OSZLOP_NEZET,
  OSZLOPOK,
  RENDELES_ALLAPOTOK,
  RENDEZHETO,
  allapotokRendezve,
  allomanyOsszesites,
  datumMegjelenit,
  evTartomany,
  evekHataridobol,
  hatralek,
  isoDatum,
  nezetIr,
  nezetOlvas,
  csonkolasUzenet,
  osszesito,
  oszlopokIr,
  oszlopokOlvas,
  oszlopokRendezve,
  oszlopVegosszeg,
  rendelesTermek,
  rendeltErtek,
  rendezesiMezo,
  szarmaztatott,
  termekAzonosito,
  termekCimke,
  termekMellek,
  valasztottEv,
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

describe('termekCimke — ELŐSZÖR a rajzszám (a tulajdonos szabálya)', () => {
  // „Utána már a rajzszámot kell mindenhova beírni nem a megnevezést. Ha
  // nincsen rajzszám akkor lehet a megnevezés." A v3 ugyanígy azonosított:
  // `const ident = p.drawingNumber || p.productName`.
  it('a RAJZSZÁMOT adja akkor is, ha van név', () => {
    expect(termekCimke({ productName: 'Fedél', drawingNumber: 'R-12' })).toBe('R-12')
  })

  it('rajzszám nélkül a névre esik vissza', () => {
    expect(termekCimke({ productName: 'Fedél', drawingNumber: '' })).toBe('Fedél')
  })

  it('a csupa szóköz nem rajzszám', () => {
    expect(termekCimke({ productName: 'Fedél', drawingNumber: '   ' })).toBe('Fedél')
  })

  it('név és rajzszám nélkül a cikkszámra', () => {
    expect(termekCimke({ productName: '  ', drawingNumber: '', articleNumber: 'C-9' })).toBe('C-9')
  })

  it('ha semmi sincs, akkor is azonosítható feliratot ad', () => {
    expect(termekCimke({})).toBe('(névtelen termék)')
  })
})

describe('termekAzonosito — ami a rendelésbe MENTŐDIK', () => {
  it('a rajzszámot menti, ha van', () => {
    expect(termekAzonosito({ productName: 'Fedél', drawingNumber: 'R-12' })).toBe('R-12')
  })

  it('rajzszám nélkül a nevet', () => {
    expect(termekAzonosito({ productName: 'Fedél', drawingNumber: '' })).toBe('Fedél')
  })

  it('SOHA nem menti a „(névtelen termék)" feliratot — az papírra kerülne', () => {
    // A `termekCimke` ezt adná; a mentett mező inkább maradjon ÜRES.
    expect(termekCimke({})).toBe('(névtelen termék)')
    expect(termekAzonosito({})).toBe('')
  })
})

describe('termekMellek — a megnevezés a rajzszám MELLÉ kerül', () => {
  it('a nevet adja, ha az nem maga a fő felirat', () => {
    expect(termekMellek({ productName: 'Fedél', drawingNumber: 'R-12' })).toBe('Fedél')
  })

  it('üres, ha a név MAGA a fő felirat — nem írjuk ki kétszer', () => {
    expect(termekMellek({ productName: 'Fedél', drawingNumber: '' })).toBe('')
  })

  it('üres, ha nincs név (a 14 névtelen termék)', () => {
    expect(termekMellek({ productName: '', drawingNumber: 'R-12' })).toBe('')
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

describe('oszlop-készletek (8. terv, 4. pont)', () => {
  it('kanonikus sorrendbe rakja a bejelölés sorrendjétől függetlenül', () => {
    expect(oszlopokRendezve(['notes', 'status', 'amountPc'])).toEqual([
      'status',
      'amountPc',
      'notes',
    ])
  })

  it('ismétlést és ismeretlen oszlopnevet kiejt', () => {
    expect(oszlopokRendezve(['status', 'status', 'surfaceTreatment', 'pos', 42])).toEqual([
      'status',
    ])
  })

  it('első nyitáskor a mai nyolc oszlop — a Szállított benne (59. döntés), a kivezetett szállítólevél/CMR héj-oszlop nem', () => {
    expect(oszlopokOlvas()).toEqual(ALAP_OSZLOP_NEZET)
    expect(ALAP_OSZLOPOK).toHaveLength(8)
    expect(ALAP_OSZLOPOK).toContain('szallitott')
  })

  it('körbejár: amit kiírunk, azt olvassuk vissza', () => {
    const nezet = {
      oszlopok: ['status' as const, 'boxesCount' as const, 'requiredMaterialKg' as const],
      keszletek: [
        {
          id: 'k1',
          nev: 'Alapanyag-kalkuláció',
          oszlopok: ['product' as const, 'requiredMaterialKg' as const],
        },
      ],
    }
    oszlopokIr(nezet)
    expect(oszlopokOlvas()).toEqual(nezet)
  })

  it('az ÜRES oszlop-lista nem érvényes nézet — oszlop nélkül nincs táblázat', () => {
    oszlopokIr({ oszlopok: [], keszletek: [] })
    expect(oszlopokOlvas().oszlopok).toEqual([...ALAP_OSZLOPOK])
  })

  it('a látható oszlopokból az ismeretlen kiesik, a többi marad', () => {
    tarhelyetAd({
      'pp-rendelesek-oszlopok': JSON.stringify({
        // A `cmr` egy RÉGEBBI verzió oszlopa volt (kivezetve) — pont úgy esik
        // ki, mint bármelyik ismeretlen név, a mentett nézet többi része él.
        oszlopok: ['cmr', 'notes', 'surfaceTreatment', 'status'],
        keszletek: [],
      }),
    })
    expect(oszlopokOlvas().oszlopok).toEqual(['status', 'notes'])
  })

  it('a névtelen, azonosító nélküli és üres készlet kiesik, a jó marad', () => {
    tarhelyetAd({
      'pp-rendelesek-oszlopok': JSON.stringify({
        oszlopok: ['status'],
        keszletek: [
          { id: 'a', nev: '  ', oszlopok: ['status'] },
          { id: '', nev: 'Névtelen id', oszlopok: ['status'] },
          { id: 'c', nev: 'Csupa ismeretlen', oszlopok: ['pos', 'invoiced'] },
          { id: 'd', nev: 'Jó', oszlopok: ['notes', 'status', 'pos'] },
          'nem is objektum',
        ],
      }),
    })
    expect(oszlopokOlvas().keszletek).toEqual([
      { id: 'd', nev: 'Jó', oszlopok: ['status', 'notes'] },
    ])
  })

  it('a nem-tömb készlet-lista üresre esik vissza, nem dob', () => {
    tarhelyetAd({
      'pp-rendelesek-oszlopok': JSON.stringify({ oszlopok: ['status'], keszletek: 'egy' }),
    })
    expect(oszlopokOlvas()).toEqual({ oszlopok: ['status'], keszletek: [] })
  })

  it('sérült JSON-ra az alapértelmezett jön, nem hiba', () => {
    tarhelyetAd({ 'pp-rendelesek-oszlopok': '{{{' })
    expect(oszlopokOlvas()).toEqual(ALAP_OSZLOP_NEZET)
  })

  it('privát mód: az olvasás az alapértelmezettet adja, az írás nem dob', () => {
    tiltottTarhelyetAd()
    expect(oszlopokOlvas()).toEqual(ALAP_OSZLOP_NEZET)
    expect(() => oszlopokIr(ALAP_OSZLOP_NEZET)).not.toThrow()
  })
})

describe('összesítő (8. terv, 5. pont)', () => {
  const SOROK = [
    { status: 'Gyártásban', amountPc: 1000, boxesCount: 4, requiredMaterialKg: 12.1 },
    { status: 'Gyártásban', amountPc: 250, boxesCount: 1, requiredMaterialKg: 0.2 },
    { status: 'Kész', amountPc: 500, boxesCount: null, requiredMaterialKg: 3.3 },
    { status: 'Felvéve', amountPc: 0, boxesCount: 9, requiredMaterialKg: null },
  ]

  it('állapotonként darabszám és mennyiség, munkafolyamat-sorrendben', () => {
    const eredmeny = osszesito(SOROK, ALAP_OSZLOPOK)
    expect(eredmeny.soronkent.map((s) => [s.allapot, s.db, s.mennyiseg])).toEqual([
      ['Felvéve', 1, 0],
      ['Gyártásban', 2, 1250],
      ['Kész', 1, 500],
    ])
  })

  it('üres állapot-csoport nem foglal helyet', () => {
    expect(osszesito(SOROK, ALAP_OSZLOPOK).soronkent.map((s) => s.allapot)).not.toContain(
      'Számlázva',
    )
  })

  it('végösszeg a TELJES átadott halmazra', () => {
    expect(osszesito(SOROK, ALAP_OSZLOPOK).osszesen).toEqual({
      db: 4,
      mennyiseg: 1750,
      extrak: [],
    })
  })

  it('csak a LÁTHATÓ kalkulációs oszlopokat összegzi, azok sorrendjében', () => {
    const eredmeny = osszesito(SOROK, ['status', 'requiredMaterialKg', 'boxesCount'])
    expect(eredmeny.extraOszlopok.map((o) => o.id)).toEqual(['boxesCount', 'requiredMaterialKg'])
    expect(eredmeny.osszesen.extrak).toEqual([14, 15.6])
  })

  it('a lebegőpontos szemetet levágja (12.1 + 0.2 + 3.3 nem 15.600000000000001)', () => {
    const kg = osszesito(SOROK, ['requiredMaterialKg']).osszesen.extrak[0]
    expect(kg).toBe(15.6)
    expect(String(kg)).toBe('15.6')
  })

  it('a hiányzó (null) érték nullaként számít, nem NaN-ként', () => {
    expect(osszesito(SOROK, ['boxesCount']).soronkent[2].extrak).toEqual([0])
  })

  it('üres — szűrésre nem illő — halmazra nulla, nem hiba', () => {
    expect(osszesito([], ['boxesCount'])).toEqual({
      extraOszlopok: [{ id: 'boxesCount', cimke: 'Dobozok' }],
      soronkent: [],
      osszesen: { db: 0, mennyiseg: 0, extrak: [0] },
    })
  })

  it('a SZŰRT halmazra számol: kevesebb sor → kisebb összeg', () => {
    const szurt = SOROK.filter((s) => s.status === 'Gyártásban')
    expect(osszesito(szurt, ALAP_OSZLOPOK).osszesen.mennyiseg).toBe(1250)
  })
})

describe('év-szűrés (8. terv, 7. pont)', () => {
  it('a határidőkből gyűjti az éveket, csökkenő sorrendben, ismétlés nélkül', () => {
    expect(
      evekHataridobol([
        { requiredDate: '2026-05-26' },
        { requiredDate: '2025/12/01' },
        { requiredDate: '2026-01-02' },
      ]),
    ).toEqual(['2026', '2025'])
  })

  it('a hiányzó és értelmezhetetlen dátum nem ad évet', () => {
    expect(evekHataridobol([{ requiredDate: '' }, { requiredDate: null }, {}])).toEqual([])
  })

  it('az év a SZERVER `?from=&to=` tartományává alakul (jan. 1. – dec. 31.)', () => {
    expect(evTartomany('2026')).toEqual({ from: '2026-01-01', to: '2026-12-31' })
  })

  it('a „Minden év" üres tartomány — a szerver ilyenkor nem szűr dátumra', () => {
    expect(evTartomany('')).toEqual({ from: '', to: '' })
    expect(evTartomany('idén')).toEqual({ from: '', to: '' })
  })

  it('a tartományból visszaolvasható az év — de csak ha PONTOSAN egy teljes évet fed', () => {
    expect(valasztottEv('2026-01-01', '2026-12-31')).toBe('2026')
    expect(valasztottEv('2026-01-01', '2026-06-30')).toBe('')
    expect(valasztottEv('', '')).toBe('')
  })
})

/**
 * Csonkolás-figyelmeztetés (4. visszajelzési pont).
 *
 * A lista `limit: 500`-zal kérdez, a szerver `MAX_LIMIT`-je is 500. Az 501.
 * rendeléstől az összesítő a MEGVÁGOTT halmazt összegezné — és a felhasználó
 * pont az ANYAGMENNYISÉG alapján rendel alapanyagot. Némán csonkolni tilos.
 */
describe('csonkolás-figyelmeztetés', () => {
  it('501 rendelésnél megmondja, hány sor maradt ki', () => {
    expect(csonkolasUzenet(500, 501)).toBe(
      'FIGYELEM: csak az első 500 rendelés van betöltve, 1 sor kimaradt az összesítőből. ' +
        'Szűkíts a szűrőkkel (év, állapot, vevő, keresés), hogy a mennyiségek teljesek legyenek.',
    )
  })

  it('a nagy számokat magyarul tagolja', () => {
    expect(csonkolasUzenet(500, 1834)).toContain('1334 sor kimaradt')
    expect(csonkolasUzenet(500, 12500)).toContain('12\u00a0000 sor kimaradt')
  })

  it('nincs figyelmeztetés, amíg minden sor benne van', () => {
    expect(csonkolasUzenet(32, 32)).toBeNull()
    expect(csonkolasUzenet(500, 500)).toBeNull()
    // Védekezés: a `total` sosem lehet kisebb a betöltöttnél, de ha mégis, nem hazudunk.
    expect(csonkolasUzenet(500, 0)).toBeNull()
  })
})

describe('szarmaztatott — a kalkulált rendelés-mezők (9. terv, 2. pont)', () => {
  /**
   * A képletek NEM találgatások: a 2026-08-31-i éles adatmásolat sorain
   * vezettük le őket. Ez a táblázat ugyanabból a másolatból vett VALÓDI
   * rendelés-sorokat tartalmaz (rendelésszám, darab, termékadatok, és a
   * ténylegesen TÁROLT dobozszám/raklapszám/anyagigény). Ha egy képlet
   * elmozdul, ez a teszt mondja meg, melyik éles soron hazudna.
   */
  const ELES_SOROK = [
    // ord,        darab,  ppb,   bpp, wpp,   doboz, raklap, anyag, bruttó
    ['0027508', 10000, 625, 120, 15.03, 16, 1, 150.3, 170.3],
    ['25/00646', 7250, 10000, null, 3.5, 1, null, 25.4, 25.4],
    ['25/00646', 30000, 20000, null, 1.1, 2, null, 33.0, 33.0],
    ['4500104683', 1, 450, 30, 12.07, 1, 1, 0.0, 20.0],
    ['4500104683', 500, 450, 30, 12.07, 2, 1, 6.0, 26.0],
    ['4500105052', 50000, 350, 72, 17.0, 143, 2, 850.0, 890.0],
    ['4500105053', 250000, 500, 90, 10.5, 500, 6, 2625.0, 2745.0],
    ['4500105243', 150000, 350, 30, 28.52, 429, 15, 4278.0, 4578.0],
    ['4500105578', 56250, 150, 45, 65.3, 375, 9, 3673.1, 3853.1],
    ['4500105771', 50000, 1000, 120, 8.0, 50, 1, 400.0, 420.0],
    ['4500105948', 70000, 350, 72, 17.0, 200, 3, 1190.0, 1250.0],
    ['4500106127', 100000, 350, 72, 17.0, 286, 4, 1700.0, 1780.0],
    ['4500106371', 12000, 450, 30, 12.07, 27, 1, 144.8, 164.8],
    ['4500106543', 101250, 150, 45, 65.3, 675, 15, 6611.6, 6911.6],
    ['4500107068', 55000, 1000, 120, 8.0, 55, 1, 440.0, 460.0],
    ['260094', 0, null, null, 10.0, null, null, 0.0, 0.0],
  ] as const

  it.each(ELES_SOROK)(
    '%s — a képlet visszaadja a TÁROLT értéket',
    (_ord, darab, ppb, bpp, wpp, doboz, raklap, anyag, brutto) => {
      const eredmeny = szarmaztatott(darab, {
        piecesPerBox: ppb,
        boxesPerPallet: bpp,
        weightPerPiece: wpp,
      })
      if (doboz !== null) expect(eredmeny.boxesCount).toBe(doboz)
      if (raklap !== null) expect(eredmeny.palletsCount).toBe(raklap)
      expect(eredmeny.requiredMaterialKg).toBe(anyag)
      expect(eredmeny.grossWeightKg).toBe(brutto)
    },
  )

  it('hiányzó termékadatból NEM gyárt nullát — a mező ismeretlen marad', () => {
    expect(szarmaztatott(1000, null)).toEqual({
      boxesCount: null,
      palletsCount: null,
      requiredMaterialKg: null,
      grossWeightKg: null,
    })
    // Darabsúly nélkül a BRUTTÓ sem számolható — az SZL0056 `0.00 kg`-ja pont
    // ez volt: üres mező, amiből a jegy nullát fagyasztott be.
    expect(szarmaztatott(1000, { piecesPerBox: 100, boxesPerPallet: 3 }).grossWeightKg).toBeNull()
    // 0 db/doboz nem osztó: ugyanaz, mintha nem is volna megadva
    expect(szarmaztatott(1000, { piecesPerBox: 0 }).boxesCount).toBeNull()
  })

  it('KÉZI dobozszám mellett a raklapszám ARRA kerekít, nem a képlet szerintire', () => {
    // 70 000 db / 350 db-doboz = 200 doboz → 3 raklap; de ha a felhasználó
    // 999 dobozt írt be, a papíron 999 doboz nem fér 3 raklapra.
    const termek = { piecesPerBox: 350, boxesPerPallet: 72, weightPerPiece: 17 }
    expect(szarmaztatott(70000, termek).palletsCount).toBe(3)
    expect(szarmaztatott(70000, termek, 999).palletsCount).toBe(14)
    // a dobozszám-képlet maga változatlan marad
    expect(szarmaztatott(70000, termek, 999).boxesCount).toBe(200)
  })

  it('KÉZI raklapszám mellett a bruttó súly ARRA számol önsúlyt', () => {
    const termek = { piecesPerBox: 350, boxesPerPallet: 72, weightPerPiece: 17 }
    // 70 000 db → 1190 kg anyag, 3 raklap → 1190 + 60 = 1250 kg (éles sor)
    expect(szarmaztatott(70000, termek).grossWeightKg).toBe(1250)
    // 5 raklapra átírva 5 × 20 kg önsúly jön, nem a képlet szerinti 3
    expect(szarmaztatott(70000, termek, null, 5).grossWeightKg).toBe(1290)
  })

  it('a raklapszám a DOBOZSZÁMBÓL jön, nem a darabszámból', () => {
    // 1000 db, 100 db/doboz → 10 doboz; 3 doboz/raklap → 4 raklap (nem 1000/300)
    expect(
      szarmaztatott(1000, { piecesPerBox: 100, boxesPerPallet: 3 }).palletsCount,
    ).toBe(4)
  })
})

describe('rendelesTermek — meglévő rendelésnél a RÖGZÍTETT db/doboz számol', () => {
  // A MÉRT hiba (4.3.1): a termék db/doboza 350→700-ra nőtt, a rendelésen a
  // rögzített érték 350 maradt — az űrlap mégis a MAI 700-ból számolt, ezért a
  // tárolt 143 dobozt (= felkerekít(50050 ÷ 350)) KÉZI értéknek nézte, és a
  // 100 000 db-ra átírt rendelésen is 143 doboz maradt állva. A címke közben a
  // rögzített 350-ből nyomtatott — két külön igazság ugyanarról a papírról.
  const termek = { piecesPerBox: 700, boxesPerPallet: 72, weightPerPiece: 17 }

  it('a rögzített érték NYER a termék mai értékével szemben — ahogy a címkén is', () => {
    expect(szarmaztatott(50050, rendelesTermek(termek, 350)).boxesCount).toBe(143)
    expect(szarmaztatott(100000, rendelesTermek(termek, 350)).boxesCount).toBe(286)
  })

  it('rögzített érték híján a termék MAI adata a tartalék (a 0005 által üresen hagyott 10 sor)', () => {
    expect(szarmaztatott(50050, rendelesTermek(termek, null)).boxesCount).toBe(72)
  })

  it('a többi termékadat (doboz/raklap, darabsúly) érintetlenül átjön', () => {
    const hatalyos = rendelesTermek(termek, 350)
    expect(hatalyos?.boxesPerPallet).toBe(72)
    expect(hatalyos?.weightPerPiece).toBe(17)
  })

  it('termék nélkül is számolható a doboz, ha a rendelésen ott a rögzített érték', () => {
    expect(szarmaztatott(700, rendelesTermek(undefined, 350)).boxesCount).toBe(2)
  })

  it('a 0 vagy negatív rögzített érték nem osztó — a termékre esik vissza', () => {
    expect(szarmaztatott(1400, rendelesTermek(termek, 0)).boxesCount).toBe(2)
    expect(szarmaztatott(1400, rendelesTermek(termek, -5)).boxesCount).toBe(2)
  })
})

/* ------------------------------------------------------------------ *
 * Ár-oszlopok (11. terv 2. feladat, 68. döntés)
 * ------------------------------------------------------------------ */

describe('ár-oszlopok (68. döntés)', () => {
  const ARAK = { r1: { currentPerPiece: 0.2, laborPerPiece: 0.15 } }
  const AR_SOROK = [
    { id: 'r1', status: 'Felvéve', amountPc: 1000 },
    { id: 'r2', status: 'Felvéve', amountPc: 500 },
  ]

  it('a két ár-oszlop választható, de NEM alapértelmezett (pénzügyi adat — kérni kell)', () => {
    expect(OSZLOPOK.map((o) => o.id)).toContain('darabar')
    expect(OSZLOPOK.map((o) => o.id)).toContain('munkadij')
    expect(ALAP_OSZLOPOK).not.toContain('darabar')
    expect(ALAP_OSZLOPOK).not.toContain('munkadij')
  })

  it('mentett készlet ismeretlen oszlopnévvel: az ár-oszlop marad, a szemét kiesik', () => {
    expect(oszlopokRendezve(['darabar', 'nincs-ilyen', 'status'])).toEqual(['status', 'darabar'])
  })

  it('a rendelt ÉRTÉK csak akkor születik meg, ha a darabár-oszlop látszik', () => {
    expect(osszesito(AR_SOROK, ['amountPc'], ARAK).ertek).toBeUndefined()
    expect(osszesito(AR_SOROK, ['amountPc', 'darabar'], ARAK).ertek).toEqual({
      osszeg: 200,
      munkadij: 150,
      parositott: 1,
      parositatlan: 1,
    })
  })

  it('a munkadíj-oszlop önmagában is megszüli az értéket (a kettő egy tő)', () => {
    expect(osszesito(AR_SOROK, ['munkadij'], ARAK).ertek?.osszeg).toBe(200)
  })

  it('ár-térkép nélkül nincs érték — a látható oszlop önmagában nem elég', () => {
    expect(osszesito(AR_SOROK, ['darabar']).ertek).toBeUndefined()
  })

  it('a PÁROSULÓ sorokra összegez; a párosítatlan NEM megy bele 0 értékkel', () => {
    // Ha 0-val menne bele, az `osszeg` ugyanaz lenne — a `parositatlan`
    // számláló az, ami elárulja, hogy a szám nem a teljes halmazé.
    const csakParos = osszesito([AR_SOROK[0]], ['darabar'], ARAK).ertek
    const mindketto = osszesito(AR_SOROK, ['darabar'], ARAK).ertek
    expect(mindketto?.osszeg).toBe(csakParos?.osszeg)
    expect(csakParos?.parositatlan).toBe(0)
    expect(mindketto?.parositatlan).toBe(1)
  })

  it('a lebegőpontos szemetet itt is levágja (0,172223 × 3 sor)', () => {
    const arak = { a: { currentPerPiece: 0.224956, laborPerPiece: 0.172223 } }
    const ertek = osszesito([{ id: 'a', status: 'Kész', amountPc: 3 }], ['darabar'], arak).ertek
    expect(ertek?.munkadij).toBe(0.52)
  })

  it('hiányzó mennyiség nem NaN-t, hanem nullát ad', () => {
    const ertek = osszesito([{ id: 'r1', status: 'Kész' }], ['darabar'], ARAK).ertek
    expect(ertek).toEqual({ osszeg: 0, munkadij: 0, parositott: 1, parositatlan: 0 })
  })
})

describe('rendezesiMezo — melyik fejlécre lehet rendezni', () => {
  // A tulajdonos szava (2026-11-10): „A rendeléseket sorrendjét nem lehet
  // változtatni." A lista tizenhét oszlopot mutat, de csak NÉGY fejléc volt
  // kattintható — a többi néma szöveg, holmi tárolt oszlopot mutatva.
  it('a tárolt oszlopokra lehet rendezni', () => {
    expect(rendezesiMezo('amountPc')).toBe('amountPc')
    expect(rendezesiMezo('requiredDate')).toBe('requiredDate')
    expect(rendezesiMezo('pickupDate')).toBe('pickupDate')
    expect(rendezesiMezo('grossWeightKg')).toBe('grossWeightKg')
  })

  it('a Vevő és a Termék a BEFAGYASZTOTT mezőre rendez, nem a törzsadatra', () => {
    // A cella a rendeléskori nevet mutatja; a vevőtörzs mai sora más
    // sorrendet adna, mint amit a képernyő mutat.
    expect(rendezesiMezo('customer')).toBe('customerNameSnapshot')
    expect(rendezesiMezo('product')).toBe('productName')
  })

  it('ami NEM szerver-mező, arra nincs rendezés', () => {
    // Szállított: a shipped-summary-ból; darabár/munkadíj: az árlistából.
    expect(rendezesiMezo('szallitott')).toBeNull()
    expect(rendezesiMezo('darabar')).toBeNull()
    expect(rendezesiMezo('munkadij')).toBeNull()
  })

  it('MINDEN rendezhető oszlop a szerver `sortable` készletéből jön', () => {
    for (const { id } of OSZLOPOK) {
      const mezo = rendezesiMezo(id)
      if (mezo !== null) expect(RENDEZHETO as readonly string[]).toContain(mezo)
    }
  })
})

describe('összesítő — a MENNYISÉG mellett a SÚLY és a többi szám is', () => {
  // A tulajdonos hiánya (2026-11-10): „A v3-ban a rendelések alján volt egy
  // összesítés ahol a megrendelt termékek mennyiségét, súlyát és egyebeket
  // mérte, számolta." A v4 összesítője a dobozt, a raklapot és az anyagigényt
  // adta össze — a BRUTTÓ SÚLY és a TERVEZETT ÓRA kimaradt belőle.
  const SOROK = [
    { status: 'Gyártásban', amountPc: 2400, boxesCount: 24, grossWeightKg: 384, plannedProductionHours: 12.5 },
    { status: 'Kész', amountPc: 500, boxesCount: 10, grossWeightKg: 160, plannedProductionHours: null },
    { status: 'Felvéve', amountPc: 1200, boxesCount: 12, grossWeightKg: 192.4, plannedProductionHours: 6 },
  ]

  it('a bruttó súlyt és a tervezett órát is összegzi', () => {
    const e = osszesito(SOROK, ['status', 'amountPc', 'grossWeightKg', 'plannedProductionHours'])
    expect(e.extraOszlopok.map((o) => o.id)).toEqual(['grossWeightKg', 'plannedProductionHours'])
    expect(e.osszesen.extrak).toEqual([736.4, 18.5])
  })

})

describe('allomanyOsszesites — a v3 „Összesítés" sávja a lista alján', () => {
  // A v3 `OrdersTable.tsx` hat száma, elolvasva a forrásból (a tulajdonos
  // engedélyével, 2026-11-10): összes darab, dobozok, raklapok, bruttó súly,
  // szükséges anyag, gyártási idő.
  const SOROK = [
    {
      status: 'Gyártásban', amountPc: 2400, boxesCount: 24, palletsCount: 2,
      grossWeightKg: 384, requiredMaterialKg: 312, plannedProductionHours: 18.5,
    },
    {
      status: 'Kész', amountPc: 500, boxesCount: 10, palletsCount: 1,
      grossWeightKg: 160, requiredMaterialKg: 130, plannedProductionHours: null,
    },
    {
      status: 'Felvéve', amountPc: 1200, boxesCount: null, palletsCount: 1,
      grossWeightKg: 192.4, requiredMaterialKg: null, plannedProductionHours: 6,
    },
  ]

  it('mind a hat szám, a TELJES átadott halmazra', () => {
    expect(allomanyOsszesites(SOROK)).toEqual({
      db: 3,
      darab: 4100,
      dobozok: 34,
      raklapok: 4,
      bruttoSulyKg: 736.4,
      szuksegesAnyagKg: 442,
      tervezettOra: 24.5,
    })
  })

  it('NEM függ attól, mely oszlopok látszanak — ez a lényegi eltérés az állapot-paneltől', () => {
    // Az `osszesito()` csak a LÁTHATÓ kalkulációs oszlopokat adja össze; a sáv
    // a v3 szerint mindig mind a hatot. Ugyanazok a sorok, nulla oszloppal:
    expect(osszesito(SOROK, []).osszesen.extrak).toEqual([])
    expect(allomanyOsszesites(SOROK).bruttoSulyKg).toBe(736.4)
  })

  it('a hiányzó érték nulla, nem NaN — a v3 üres sztringnél is 0-t adott', () => {
    expect(allomanyOsszesites([{ status: 'Felvéve' }])).toEqual({
      db: 1, darab: 0, dobozok: 0, raklapok: 0,
      bruttoSulyKg: 0, szuksegesAnyagKg: 0, tervezettOra: 0,
    })
  })

  it('üres listára nulla, nem hiba', () => {
    expect(allomanyOsszesites([]).db).toBe(0)
  })

  it('a RENDELT ÉRTÉK a sávban nem függ a darabár-oszloptól', () => {
    // A tulajdonos kérése (2026-11-10): „egyedül az árat hiányolom az
    // összesítésből." A panel ága oszlophoz kötött marad (lenti teszt), a sávé
    // nem — ahogy a sáv többi hat száma sem az.
    const sorok = [
      { id: 'r1', status: 'Felvéve', amountPc: 1000 },
      { id: 'r2', status: 'Felvéve', amountPc: 500 },
    ]
    const arak = { r1: { currentPerPiece: 0.2, laborPerPiece: 0.15 } }
    expect(osszesito(sorok, ['amountPc'], arak).ertek).toBeUndefined()
    expect(rendeltErtek(sorok, arak)).toEqual({
      osszeg: 200,
      munkadij: 150,
      // A „8/10 áras" felirat két száma: ami párosult, és ami nem.
      parositott: 1,
      parositatlan: 1,
    })
  })

  it('a lebegőpontos szemetet levágja', () => {
    const sav = allomanyOsszesites([
      { status: 'Kész', grossWeightKg: 12.1 },
      { status: 'Kész', grossWeightKg: 0.2 },
      { status: 'Kész', grossWeightKg: 3.3 },
    ])
    expect(String(sav.bruttoSulyKg)).toBe('15.6')
  })
})

describe('oszlopVegosszeg — a végösszeg-sor a táblázat lábában', () => {
  const SOROK = [
    { status: 'Gyártásban', amountPc: 2400, grossWeightKg: 384 },
    { status: 'Kész', amountPc: 500, grossWeightKg: 160 },
    { status: 'Felvéve', amountPc: 1200, grossWeightKg: 192.4 },
  ]

  it('a látható szám-oszlop alá az összeg kerül', () => {
    const e = osszesito(SOROK, ['status', 'requiredDate', 'amountPc', 'grossWeightKg'])
    expect(oszlopVegosszeg('amountPc', e)).toBe(4100)
    expect(oszlopVegosszeg('grossWeightKg', e)).toBe(736.4)
  })

  it('amit nem lehet összeadni, ott a cella ÜRES marad — nem nulla', () => {
    const e = osszesito(SOROK, ['status', 'requiredDate', 'amountPc'])
    expect(oszlopVegosszeg('status', e)).toBeNull()
    expect(oszlopVegosszeg('requiredDate', e)).toBeNull()
  })

  it('a REJTETT oszlopnak nincs összege — a láb a képernyőn lévő oszlopokról szól', () => {
    const e = osszesito(SOROK, ['status', 'amountPc'])
    expect(oszlopVegosszeg('grossWeightKg', e)).toBeNull()
    // Ami MINDIG kell, az a sávban van — az nem függ az oszlopoktól.
    expect(allomanyOsszesites(SOROK).bruttoSulyKg).toBe(736.4)
  })
})
