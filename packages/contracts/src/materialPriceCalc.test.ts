import { describe, expect, it } from 'vitest'
import {
  buildProductIndex,
  calcPriceListItem,
  customerMatchesList,
  dedupePriceListItems,
  normKey,
  priceListItemSchema,
  pricesForOrder,
  resolveItemSource,
} from './materialPriceCalc.ts'

describe('calcPriceListItem — az Ela-Excel értékeivel', () => {
  const params = { burnRate: 0.06, mpbEurPerKg: 2.33, currentMpEurPerKg: 3.435 }
  const item = { weightG: 14.85, basePricePer100Eur: 20.89 }
  const r = calcPriceListItem(item, params)

  it('különbözet €/kg = MP − MPB = 1,105', () => {
    expect(r.diffPerKg).toBeCloseTo(1.105, 6)
  })
  it('leégéses különbözet = ×1,06 = 1,1713', () => {
    expect(r.diffWithBurnPerKg).toBeCloseTo(1.1713, 6)
  })
  it('árkorrekció/100 db = súly × diff / 10 = 1,7393805', () => {
    expect(r.correctionPer100Eur).toBeCloseTo(1.7393805, 6)
  })
  it('aktuális ár = alapár + korrekció = 22,6293805 €/100 db és 0,226293805 €/db', () => {
    expect(r.currentPricePer100Eur).toBeCloseTo(22.6293805, 6)
    expect(r.currentPricePerPieceEur).toBeCloseTo(0.226293805, 8)
  })
  it('MP = MPB → a korrekció NULLA, az ár az alapár', () => {
    const same = calcPriceListItem(item, { ...params, currentMpEurPerKg: 2.33 })
    expect(same.correctionPer100Eur).toBe(0)
    expect(same.currentPricePer100Eur).toBeCloseTo(20.89, 6)
  })
  it('MP < MPB → NEGATÍV korrekció, az ár csökken', () => {
    const lower = calcPriceListItem(item, { ...params, currentMpEurPerKg: 2.0 })
    expect(lower.correctionPer100Eur).toBeLessThan(0)
  })
})

// KÖTELEZŐ INVARIÁNS — a spec 10.7 Excel-tesztje, ÉLES adaton igazolva.
describe('munkadíj = anyagár nélküli ár (a képlet MP = 0-val)', () => {
  it('Ela 90ZA-B001-06: 0,172223 €/db — a ténylegesen tárolt MP-től FÜGGETLENÜL', () => {
    const item = { weightG: 14.85, basePricePer100Eur: 20.89 }
    // A `mp` paraméter SZÁNDÉKOSAN kihasználatlan: pont azt bizonyítja, hogy a
    // munkadíj a tárolt anyagártól független (a képlet MP = 0-val fut).
    const munkadij = (_mp: number) =>
      calcPriceListItem(item, { burnRate: 0.06, mpbEurPerKg: 2.33, currentMpEurPerKg: 0 })
        .currentPricePerPieceEur
    // 20,89 − 14,85 × (0 − 2,33) × 1,06 / 10 = 17,2223470 €/100 db
    expect(munkadij(3.35)).toBeCloseTo(0.17222347, 8)
    expect(munkadij(9.99)).toBeCloseTo(0.17222347, 8)
  })
  it('az ÉLŐ Ela-paraméterrel (MP 3,35) a darabár 0,22495582 €/db', () => {
    expect(
      calcPriceListItem(
        { weightG: 14.85, basePricePer100Eur: 20.89 },
        { burnRate: 0.06, mpbEurPerKg: 2.33, currentMpEurPerKg: 3.35 },
      ).currentPricePerPieceEur,
    ).toBeCloseTo(0.22495582, 8)
  })
})

describe('normKey', () => {
  it('nagybetűs, whitespace-mentes; null/undefined → üres', () => {
    expect(normKey(' 90za-b001-06 ')).toBe('90ZA-B001-06')
    expect(normKey('6.50.10.00.20-W1L+R')).toBe('6.50.10.00.20-W1L+R')
    expect(normKey(null)).toBe('')
    expect(normKey(undefined)).toBe('')
  })
})

describe('resolveItemSource — terméktörzs-kapcsolat', () => {
  const products = [
    {
      id: 'p1',
      customerNameSnapshot: 'Ela Solutions Kft.',
      drawingNumber: '90ZA-B001-06',
      productName: 'zárbetét - 3mm',
      weightPerPiece: 14.85,
    },
    {
      id: 'p2',
      customerNameSnapshot: 'Seidel Gmbh&co Kg',
      drawingNumber: 'M66',
      productName: 'RING ZAMAK 50 ML',
      weightPerPiece: 34,
    },
    {
      id: 'p3',
      customerNameSnapshot: 'Systec Pos-Technology Gmbh',
      drawingNumber: 'M66',
      productName: 'Systec M66',
      weightPerPiece: 10.5,
    },
  ]
  const index = buildProductIndex(products)

  it('egyező rajzszám → a törzs neve és súlya, linked = true', () => {
    const r = resolveItemSource(
      { partNumber: '90za-b001-06', name: 'régi név', weightG: 1 },
      'Ela',
      index,
    )
    expect(r).toMatchObject({ name: 'zárbetét - 3mm', weightG: 14.85, linked: true, productId: 'p1' })
  })
  it('több jelöltnél a VEVŐ-NÉV részhalmaz dönt (a törzsben hosszabb a név)', () => {
    expect(resolveItemSource({ partNumber: 'M66' }, 'Seidel', index).productId).toBe('p2')
    expect(resolveItemSource({ partNumber: 'M66' }, 'Systec', index).productId).toBe('p3')
  })
  it('nincs egyezés → a TÁROLT név és súly, linked = false', () => {
    expect(
      resolveItemSource({ partNumber: 'NINCS-ILYEN', name: 'tárolt', weightG: 7 }, 'Ela', index),
    ).toEqual({ name: 'tárolt', weightG: 7, linked: false })
  })
  it('üres cikkszám SOHA nem találat (a Systec 2 üres sora nem párosulhat)', () => {
    expect(
      resolveItemSource({ partNumber: '', name: 'VARIL/3DURAL2', weightG: 29.25 }, 'Systec', index)
        .linked,
    ).toBe(false)
  })
  it('a törzsben NULL a súly → a tárolt súly marad (weight_per_piece_raw-os termék)', () => {
    const nullos = buildProductIndex([
      { id: 'p9', drawingNumber: 'X1', productName: 'X', weightPerPiece: null },
    ])
    expect(
      resolveItemSource({ partNumber: 'X1', name: 'tárolt', weightG: 3 }, 'V', nullos),
    ).toMatchObject({ name: 'X', weightG: 3, linked: true })
  })
})

describe('pricesForOrder — rendelés → árlista párosítás', () => {
  const listak = [
    {
      customerName: 'Ela',
      burnRate: 0.06,
      mpbEurPerKg: 2.33,
      currentMpEurPerKg: 3.35,
      items: [
        {
          partNumber: '90ZA-B001-06',
          name: 'zárbetét - 3mm',
          weightG: 14.85,
          basePricePer100Eur: 20.89,
        },
      ],
    },
  ]
  const index = buildProductIndex([])

  it('vevőnév-RÉSZHALMAZ + rajzszám → darabár és munkadíj', () => {
    const r = pricesForOrder(
      { customerNameSnapshot: 'Ela Solutions Kft.', productName: '90ZA-B001-06' },
      listak,
      index,
    )
    expect(r?.currentPerPiece).toBeCloseTo(0.22495582, 8)
    expect(r?.laborPerPiece).toBeCloseTo(0.17222347, 8)
  })
  it('más vevő ugyanazzal a rajzszámmal → null (nem szivárog át az árlista)', () => {
    expect(
      pricesForOrder(
        { customerNameSnapshot: 'Seidel Gmbh&co Kg', productName: '90ZA-B001-06' },
        listak,
        index,
      ),
    ).toBeNull()
  })
  it('üres rajzszámú rendelés → null, NEM az első tétel', () => {
    expect(
      pricesForOrder({ customerNameSnapshot: 'Ela Solutions Kft.', productName: '' }, listak, index),
    ).toBeNull()
  })
  it('nulla súlyú tétel → null (nem 0 Ft-os ár)', () => {
    const nullas = [{ ...listak[0], items: [{ ...listak[0].items[0], weightG: 0 }] }]
    expect(
      pricesForOrder({ customerNameSnapshot: 'Ela Kft.', productName: '90ZA-B001-06' }, nullas, index),
    ).toBeNull()
  })
  it('hiányzó alapár → null', () => {
    const ures = [{ ...listak[0], items: [{ ...listak[0].items[0], basePricePer100Eur: null }] }]
    expect(
      pricesForOrder({ customerNameSnapshot: 'Ela Kft.', productName: '90ZA-B001-06' }, ures, index),
    ).toBeNull()
  })

  /*
   * BIZTONSÁGI FELMÉRÉS — keszlet-pénz F4. A részhalmaz-párosítást a 68.
   * döntés rögzíti, tehát a SZABÁLY marad; ami hiányzott, az a SORREND: több
   * egyező listánál az ELSŐ nyert (tömb-sorrend), tehát egy „Ela" nevű árlista
   * szerződéses árát megkaphatta az „Elastic Metal Kft." rendelése is, akár egy
   * pontosan a nevére szóló lista mellett. Az alábbi két teszt a
   * FAJSÚLY-sorrendet rögzíti: pontos név > hosszabb (fajsúlyosabb) rövid név.
   * A párosuló rendelések HALMAZA nem szűkül — csak az dől el, MELYIK lista
   * nyer, ha több is illik.
   */
  const elastic = {
    customerName: 'Elastic Metal Kft.',
    burnRate: 0.06,
    mpbEurPerKg: 2.33,
    currentMpEurPerKg: 3.35,
    items: [{ partNumber: '90ZA-B001-06', name: 'saját', weightG: 14.85, basePricePer100Eur: 40 }],
  }

  it('a PONTOS vevőnév-egyezés erősebb a részhalmaznál (a sorrendtől függetlenül)', () => {
    const rendeles = { customerNameSnapshot: 'Elastic Metal Kft.', productName: '90ZA-B001-06' }
    for (const sorrend of [[...listak, elastic], [elastic, ...listak]]) {
      const r = pricesForOrder(rendeles, sorrend, index)
      // A saját, 40 €/100 db-os alapárú listája nyer, nem az „Ela" 20,89-e.
      expect(r?.currentPerPiece).toBeGreaterThan(0.4)
    }
  })

  it('pontos egyezés híján a HOSSZABB (fajsúlyosabb) rövid név nyer', () => {
    const elaMetal = { ...elastic, customerName: 'Elastic Metal' }
    const rendeles = { customerNameSnapshot: 'Elastic Metal Kft.', productName: '90ZA-B001-06' }
    for (const sorrend of [[...listak, elaMetal], [elaMetal, ...listak]]) {
      expect(pricesForOrder(rendeles, sorrend, index)?.currentPerPiece).toBeGreaterThan(0.4)
    }
  })

  it('a párosuló rendelések HALMAZA nem szűkül: ha csak a rövid név illik, az nyer', () => {
    const r = pricesForOrder(
      { customerNameSnapshot: 'Ela Solutions Kft.', productName: '90ZA-B001-06' },
      [...listak, elastic],
      index,
    )
    expect(r?.currentPerPiece).toBeCloseTo(0.22495582, 8)
  })

  it('a fajsúlyosabb lista sem nyel el találatot: ha nincs benne a rajzszám, a következő jelölt jön', () => {
    // A jelölteknek MINDKETTŐNEK jogosan kell illeszkedniük — „Ela Solutions"
    // és „Ela" is szóhatáron illik az „Ela Solutions Kft." vevőre. A fajsúlyos
    // (hosszabb) üres, tehát a rövidebbnek kell nyernie.
    const uresHosszu = { ...elastic, customerName: 'Ela Solutions', items: [] }
    const r = pricesForOrder(
      { customerNameSnapshot: 'Ela Solutions Kft.', productName: '90ZA-B001-06' },
      [...listak, uresHosszu],
      index,
    )
    expect(r?.currentPerPiece).toBeCloseTo(0.22495582, 8)
  })

  /**
   * A RÉS ZÁRÁSA (F4). A `normKey` a szóközöket is kidobta, ezért a puszta
   * `includes` szó KÖZEPÉN is illeszkedett: az „Elastic Metal Kft." megkapta az
   * „Ela" lista SZERZŐDÉSES árát, holott semmi köze hozzá. Az éles adaton mérve
   * a szabály-csere NEM szűkít: 21 rendelés párosult előtte, 21 utána.
   */
  it('IDEGEN vevő nem kapja meg a rövid nevű lista árát, ha csak szó KÖZEPÉN illik', () => {
    const r = pricesForOrder(
      { customerNameSnapshot: 'Elastic Metal Kft.', productName: '90ZA-B001-06' },
      listak, // csak az „Ela"/„Seidel"/„Systec" — saját listája NINCS
      index,
    )
    expect(r).toBeNull()
  })

  it('a válasz megmondja, MELYIK árlistából jött az ár', () => {
    const r = pricesForOrder(
      { customerNameSnapshot: 'Ela Solutions Kft.', productName: '90ZA-B001-06' },
      listak,
      index,
    )
    expect(r?.sourceList).toBe('Ela')
  })

  it('a szóhatár-illeszkedés a záró írásjelet és a kis/nagybetűt tűri', () => {
    expect(customerMatchesList('Ela Solutions Kft.', 'ela')).toBe(true)
    expect(customerMatchesList('Ela Solutions Kft.', 'Ela Solutions')).toBe(true)
    expect(customerMatchesList('Seidel Gmbh&co Kg', 'Seidel')).toBe(true)
    // …de a szó közepe NEM elég, és az üres név SOHA nem találat.
    expect(customerMatchesList('Elastic Metal Kft.', 'Ela')).toBe(false)
    expect(customerMatchesList('Elba Sa', 'Ela')).toBe(false)
    expect(customerMatchesList('Bármi', '')).toBe(false)
  })
})

describe('dedupePriceListItems — a 68. döntés adattisztítása', () => {
  it('BÁJTRA azonos tételt egyet hagy, az ELSŐ előfordulás helyén', () => {
    const t = { partNumber: 'M66', name: 'RING', weightG: 34, basePricePer100Eur: 15.99788 }
    const r = dedupePriceListItems([t, { partNumber: 'A' }, { ...t }, { ...t }])
    expect(r.items).toEqual([t, { partNumber: 'A' }])
    expect(r.removed).toBe(2)
  })
  it('ELTÉRŐ árút SOHA nem töröl, akkor sem, ha a cikkszám azonos', () => {
    const a = { partNumber: 'X', name: 'X', weightG: 10, basePricePer100Eur: 5 }
    expect(dedupePriceListItems([a, { ...a, basePricePer100Eur: 6 }]).removed).toBe(0)
  })
  it('ELTÉRŐ NEVŰT sem töröl — a Systec „(31410201)" utótagos párja MARAD', () => {
    const a = {
      partNumber: '6.50.00.00.04-2-a1',
      name: 'Smartstop-2 Kamm-125-2 (31410201)',
      weightG: 35,
      basePricePer100Eur: 16.3,
    }
    const b = { ...a, name: 'Smartstop-2 Kamm-125-2' }
    expect(dedupePriceListItems([a, b, b]).items).toEqual([a, b])
  })
  it('a mezők SORRENDJE nem számít (JSON-kulcssorrend-független)', () => {
    expect(dedupePriceListItems([{ a: 1, b: 2 }, { b: 2, a: 1 }]).removed).toBe(1)
  })
})

describe('priceListItemSchema — a NEGYEDIK árképző szám is zárva', () => {
  const jo = { partNumber: 'ZF-1', name: 'próba', weightG: 10, basePricePer100Eur: 12.5 }

  it('a negatív alapár nem menthető (a súly, a leégés és a két anyagár mintájára)', () => {
    expect(priceListItemSchema.safeParse(jo).success).toBe(true)
    expect(priceListItemSchema.safeParse({ ...jo, basePricePer100Eur: -999 }).success).toBe(false)
  })

  it('a null alapár TOVÁBBRA is jó — az élő adatban van ár nélküli tétel', () => {
    expect(priceListItemSchema.safeParse({ ...jo, basePricePer100Eur: null }).success).toBe(true)
    expect(priceListItemSchema.safeParse({ partNumber: 'ZF-2' }).success).toBe(true)
  })
})
