import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'

import {
  buildNameIndex,
  buildProductIndex,
  missingSourceFeatures,
  resolveByName,
  resolveProduct,
  tableColumns,
  tableCount,
  tableExists,
} from './inspect.js'

/** Lemaradt v3-másolat: nincs `tools` tábla és nincs `shipped_quantities` oszlop. */
function lemaradtForras() {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE delivery_notes (id TEXT PRIMARY KEY, type TEXT, sequence_number TEXT);
    INSERT INTO delivery_notes VALUES ('a', 'delivery', 'SZL0001');
  `)
  return db
}

describe('missingSourceFeatures — a lemaradt másolat felismerése', () => {
  it('jelenti a hiányzó táblát és oszlopot, de a tábla hiánya elnyeli az oszlopáét', () => {
    const db = lemaradtForras()
    const missing = missingSourceFeatures(db)
    expect(missing.map((f) => `${f.table}${f.column ? `.${f.column}` : ''}`)).toEqual([
      'tools',
      'delivery_notes.shipped_quantities',
    ])
    db.close()
  })

  it('a naprakész forrásra üres listát ad', () => {
    const db = lemaradtForras()
    db.exec(`
      ALTER TABLE delivery_notes ADD COLUMN shipped_quantities TEXT;
      CREATE TABLE tools (id TEXT PRIMARY KEY, currency TEXT);
    `)
    expect(missingSourceFeatures(db)).toEqual([])
    db.close()
  })

  it('a séma-segédfüggvények a valóságot mondják', () => {
    const db = lemaradtForras()
    expect(tableExists(db, 'delivery_notes')).toBe(true)
    expect(tableExists(db, 'tools')).toBe(false)
    expect(tableColumns(db, 'delivery_notes').map((c) => c.name)).toEqual(['id', 'type', 'sequence_number'])
    expect(tableCount(db, 'delivery_notes')).toBe(1)
    db.close()
  })
})

describe('buildNameIndex / resolveByName', () => {
  const rows = [
    { id: 'c1', name: 'Seidel Gmbh&co Kg' },
    { id: 'c2', name: 'Systec Pos-Technology Gmbh' },
    { id: 'c3', name: 'systec  pos-technology gmbh' },
    { id: 'c4', name: 'Elba Sa' },
  ]

  it('ékezet- és kisbetű-érzéketlenül, trimmelve párosít', () => {
    const index = buildNameIndex(rows)
    expect(resolveByName(index, '  seidel gmbh&co kg ')).toEqual({ ok: true, id: 'c1' })
  })

  it('kigyűjti a duplikált nevet', () => {
    const index = buildNameIndex(rows)
    expect(index.duplicates).toEqual([
      { key: 'systec pos-technology gmbh', name: 'Systec Pos-Technology Gmbh', ids: ['c2', 'c3'] },
    ])
  })

  it('duplikált névnél NEM választ magától — kézi döntés kell', () => {
    const index = buildNameIndex(rows)
    const result = resolveByName(index, 'Systec Pos-Technology Gmbh')
    expect(result.ok).toBe(false)
  })

  it('a kézi döntést elfogadja, az oda nem tartozó azonosítót elutasítja', () => {
    const index = buildNameIndex(rows)
    expect(resolveByName(index, 'Systec Pos-Technology Gmbh', { 'systec pos-technology gmbh': 'c3' })).toEqual({
      ok: true,
      id: 'c3',
    })
    expect(resolveByName(index, 'Systec Pos-Technology Gmbh', { 'systec pos-technology gmbh': 'c9' }).ok).toBe(false)
  })

  it('az ismeretlen és az üres név egyaránt hiba', () => {
    const index = buildNameIndex(rows)
    expect(resolveByName(index, 'Nincs Ilyen Kft.').ok).toBe(false)
    expect(resolveByName(index, '   ').ok).toBe(false)
  })
})

describe('resolveProduct', () => {
  const index = buildProductIndex([
    { id: 'p1', customerId: 'c1', productName: 'Fedél', drawingNumber: 'RJ-100' },
    { id: 'p2', customerId: 'c1', productName: 'Fogantyú', drawingNumber: 'RJ-200' },
    { id: 'p3', customerId: 'c2', productName: 'Fedél', drawingNumber: 'RJ-300' },
  ])

  it('elsődlegesen a meglévő product_id-t használja', () => {
    expect(
      resolveProduct(index, { productId: 'p2', customerId: 'c1', productName: '', designation: '' }),
    ).toEqual({ ok: true, id: 'p2' })
  })

  it('az árva product_id HIBA, nem esik vissza névre', () => {
    // A cél-oszlop NOT NULL: a néma névre-esés rossz terméket köthetne a rendeléshez.
    expect(
      resolveProduct(index, { productId: 'nincs', customerId: 'c1', productName: 'Fedél', designation: '' }).ok,
    ).toBe(false)
  })

  it('üres product_id esetén a vevő + név páros dönt', () => {
    expect(
      resolveProduct(index, { productId: '', customerId: 'c2', productName: 'Fedél', designation: '' }),
    ).toEqual({ ok: true, id: 'p3' })
    expect(
      resolveProduct(index, { productId: null, customerId: 'c1', productName: '', designation: 'RJ-200' }),
    ).toEqual({ ok: true, id: 'p2' })
  })

  it('párosítatlan rendelést jelent, nem talál ki terméket', () => {
    expect(
      resolveProduct(index, { productId: '', customerId: 'c9', productName: 'Fedél', designation: '' }).ok,
    ).toBe(false)
  })

  it('több illeszkedő terméknél megáll', () => {
    const ambiguous = buildProductIndex([
      { id: 'x1', customerId: 'c1', productName: 'Fedél', drawingNumber: '' },
      { id: 'x2', customerId: 'c1', productName: 'Fedél', drawingNumber: '' },
    ])
    expect(
      resolveProduct(ambiguous, { productId: '', customerId: 'c1', productName: 'Fedél', designation: '' }).ok,
    ).toBe(false)
  })
})
