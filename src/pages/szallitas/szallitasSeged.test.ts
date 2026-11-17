/**
 * A /szallitas tiszta segédrétegének tesztjei (10. terv 4. feladat, 1. lépés).
 */
import { describe, expect, it } from 'vitest'
import {
  keszElore,
  csomagolasElotoltes,
  NINCS_SORSZAM,
  gyorsTartomany,
  hatralekCella,
  jegyElotoltesDb,
  nezetOlvas,
  orokolt,
  sorszamFelirat,
  statisztika,
  szurtJegyek,
  tuligenyles,
  type SzurhetoJegy,
} from './szallitasSeged'

// 30 „valós" jegy mintájára: 21 SZL + 9 CMR, mind örökölt.
function jegy(reszlet: Partial<SzurhetoJegy>): SzurhetoJegy {
  return {
    type: 'delivery',
    sequenceNumber: '',
    customer: '',
    fileName: '',
    issueDate: null,
    createdAt: '2026-05-01T10:00:00.000Z',
    ...reszlet,
  }
}

const minta: SzurhetoJegy[] = [
  ...Array.from({ length: 20 }, (_, i) =>
    jegy({ sequenceNumber: `SZL00${i + 1}`, customer: 'Seidel', issueDate: '2026-05-10' }),
  ),
  jegy({ sequenceNumber: 'SZL0021', customer: 'Metálvill', issueDate: '2026-06-01', fileName: 'kulon.pdf' }),
  ...Array.from({ length: 9 }, (_, i) =>
    jegy({ type: 'cmr', sequenceNumber: `CMR000${i + 1}`, customer: 'Seidel', issueDate: '2026-05-12' }),
  ),
]

describe('szurtJegyek', () => {
  it('szűrés: típus (mind/SZL/CMR), dátumtartomány, szabadszöveg (sorszám/vevő/fájlnév)', () => {
    const sorok = szurtJegyek(minta, { tipus: 'cmr', szoveg: 'seidel' })
    expect(sorok).toHaveLength(9)
    expect(sorok.every((j) => j.type === 'cmr')).toBe(true)

    // Típus: mind — a szöveg-szűrő ékezet-érzéketlen, fájlnévre is illeszkedik.
    expect(szurtJegyek(minta, { szoveg: 'metalvill' })).toHaveLength(1)
    expect(szurtJegyek(minta, { szoveg: 'kulon' })).toHaveLength(1)
    expect(szurtJegyek(minta, { szoveg: 'szl0021' })).toHaveLength(1)

    // Dátumtartomány (zárt): csak a júniusi jegy esik bele.
    expect(szurtJegyek(minta, { tol: '2026-06-01', ig: '2026-06-30' })).toHaveLength(1)
    expect(szurtJegyek(minta, { tol: '2026-05-12', ig: '2026-05-12' })).toHaveLength(9)
  })

  it('üres issueDate-nél a createdAt napja számít (9 örökölt jegyen üres a dátum)', () => {
    const nincsDatum = jegy({ issueDate: null, createdAt: '2026-04-02T08:00:00.000Z' })
    expect(szurtJegyek([nincsDatum], { tol: '2026-04-01', ig: '2026-04-03' })).toHaveLength(1)
    expect(szurtJegyek([nincsDatum], { tol: '2026-04-03', ig: '' })).toHaveLength(0)
  })
})

describe('statisztika', () => {
  it('statisztika a SZŰRT halmazra: össz jegy, SZL, CMR, e havi darab', () => {
    expect(statisztika(minta, '2026-09')).toEqual({ ossz: 30, szl: 21, cmr: 9, eHavi: 0 })
    expect(statisztika(minta, '2026-06')).toEqual({ ossz: 30, szl: 21, cmr: 9, eHavi: 1 })
  })
})

describe('orokolt', () => {
  it('örökölt-jelző: customerSnapshotAt üres → örökölt (a 30 migrált jegy mind az)', () => {
    expect(orokolt({ customerSnapshotAt: '', sequenceNumber: 'SZL0001' })).toBe(true)
    expect(orokolt({ customerSnapshotAt: '2026-09-03T10:00:00Z', sequenceNumber: 'SZL0022' })).toBe(false)
  })

  it('friss, még nem nyomtatott v4-jegy (nincs sorszám, nincs pillanatkép) NEM örökölt', () => {
    expect(orokolt({ customerSnapshotAt: '', sequenceNumber: '' })).toBe(false)
  })
})

describe('tuligenyles', () => {
  it('túligénylés-jelzés: kért > hátralék → figyelmeztetés-szöveg, de nem tiltás (7.4)', () => {
    expect(tuligenyles(250, 200)).toContain('túl')
    expect(tuligenyles(200, 200)).toBeNull()
    expect(tuligenyles(0, 200)).toBeNull()
  })
})

describe('sorszamFelirat', () => {
  it('sorszám nélküli jegy felirata: „(nincs sorszám — az első nyomtatás adja)"', () => {
    expect(sorszamFelirat('')).toBe(NINCS_SORSZAM)
    expect(NINCS_SORSZAM).toBe('(nincs sorszám — az első nyomtatás adja)')
    expect(sorszamFelirat('SZL0021')).toBe('SZL0021')
  })
})

describe('gyorsTartomany', () => {
  it('ma / 7 nap / 30 nap zárt tartományt ad; a mind üreset', () => {
    expect(gyorsTartomany('ma', '2026-09-03')).toEqual({ tol: '2026-09-03', ig: '2026-09-03' })
    expect(gyorsTartomany('7nap', '2026-09-03')).toEqual({ tol: '2026-08-28', ig: '2026-09-03' })
    expect(gyorsTartomany('30nap', '2026-09-03')).toEqual({ tol: '2026-08-05', ig: '2026-09-03' })
    expect(gyorsTartomany('mind', '2026-09-03')).toEqual({ tol: '', ig: '' })
  })

  it('hónapfordulón is jó (dátum-only, zóna-csúszás nélkül)', () => {
    expect(gyorsTartomany('7nap', '2026-03-02')).toEqual({ tol: '2026-02-24', ig: '2026-03-02' })
  })
})

describe('nezetOlvas', () => {
  it('tárhely nélkül (node-környezet) az alapnézetet adja', () => {
    expect(nezetOlvas()).toEqual({ szoveg: '', tipus: 'mind', gyors: 'mind', tol: '', ig: '' })
  })
})

describe('csomagolasElotoltes — a részszállítás nem a teljes rendelés csomagolásával megy ki', () => {
  const rendeles = {
    amountPc: 1000,
    boxesCount: 10,
    palletsCount: 2,
    grossWeightKg: 230,
    piecesPerBox: 100,
  }

  it('részmennyiségre arányosít (a db/dobozból pontos dobozszám)', () => {
    expect(csomagolasElotoltes(rendeles, 200)).toEqual({ boxes: '2', pallets: '1', suly: '46' })
  })

  it('a teljes hátralékra a rendelés értékei maradnak', () => {
    expect(csomagolasElotoltes(rendeles, 1000)).toEqual({ boxes: '10', pallets: '2', suly: '230' })
  })

  it('a kitöltetlen rendelés-oszlop üres mező marad, nem 0', () => {
    expect(
      csomagolasElotoltes(
        { amountPc: 1000, boxesCount: null, palletsCount: null, grossWeightKg: null, piecesPerBox: 100 },
        200,
      ),
    ).toEqual({ boxes: '', pallets: '', suly: '' })
  })
})

describe('keszElore — a zöldek elöl', () => {
  /** A szerver `orderNumber` szerint adja a listát; ezt utánozzuk. */
  const LISTA = [
    { id: '1', status: 'Felvéve', orderNumber: 'M-001' },
    { id: '2', status: 'Kész', orderNumber: 'M-002' },
    { id: '3', status: 'Gyártásban', orderNumber: 'M-003' },
    { id: '4', status: 'Kész', orderNumber: 'M-004' },
    { id: '5', status: 'Szünetel', orderNumber: 'M-005' },
  ]

  it('a KÉSZ sorok előre kerülnek', () => {
    expect(keszElore(LISTA).map((r) => r.id)).toEqual(['2', '4', '1', '3', '5'])
  })

  it('a csoportokon BELÜL megmarad a rendelésszám szerinti sorrend (stabil)', () => {
    const sorrend = keszElore(LISTA).map((r) => r.orderNumber)
    expect(sorrend.slice(0, 2)).toEqual(['M-002', 'M-004'])
    expect(sorrend.slice(2)).toEqual(['M-001', 'M-003', 'M-005'])
  })

  it('NEM mutálja a bemenetet — a szerver-gyorsítótár tömbjét kapja', () => {
    const eredeti = LISTA.map((r) => r.id)
    keszElore(LISTA)
    expect(LISTA.map((r) => r.id)).toEqual(eredeti)
  })

  it('üres listán és csupa-Kész listán sem borul', () => {
    expect(keszElore([])).toEqual([])
    const csakKesz = [
      { status: 'Kész', id: 'a' },
      { status: 'Kész', id: 'b' },
    ]
    expect(keszElore(csakKesz).map((r) => r.id)).toEqual(['a', 'b'])
  })
})

describe('hatralekCella — a hátralék csak részszállítás után jelent valamit', () => {
  // A tulajdonos szava (2026-11-10): „A Hátralék nem tudom mit takar, de a
  // rendelt mennyiségnek ott kellene lennie előtte hogy lássuk. A hátralék
  // csak akkor lehet ha már részszállítást csináltunk."
  it('szállítás ELŐTT kötőjel — nem a rendelt mennyiség megismétlése', () => {
    expect(hatralekCella(1500, 0)).toBe('—')
  })

  it('részszállítás UTÁN a maradék', () => {
    expect(hatralekCella(1500, 500)).toBe('1000')
  })

  it('teljesen leszállítva: nulla, nem kötőjel — ez valódi információ', () => {
    expect(hatralekCella(1500, 1500)).toBe('0')
  })

  it('túlszállítás nem megy negatívba', () => {
    expect(hatralekCella(1500, 1800)).toBe('0')
  })
})

describe('jegyElotoltesDb — a MÁSODIK szállítólevél mennyisége (SZL0056-lánc)', () => {
  it('még van hátralék → a hátralék', () => {
    expect(jegyElotoltesDb(1000, 0)).toBe(1000)
    expect(jegyElotoltesDb(1000, 400)).toBe(600)
  })

  it('NULLA hátralék → a teljes rendelt mennyiség, nem 0', () => {
    // Ez fagyasztott be `qtyPc: 0`-t a pillanatképbe, és ettől nyomtatódott a
    // mennyiség helyére `0` a második papíron.
    expect(jegyElotoltesDb(1000, 1000)).toBe(1000)
    expect(jegyElotoltesDb(1000, 1200)).toBe(1000)
  })

  it('nulla RENDELT mennyiségnél marad a 0 — nincs mit felülírni', () => {
    expect(jegyElotoltesDb(0, 0)).toBe(0)
  })
})
