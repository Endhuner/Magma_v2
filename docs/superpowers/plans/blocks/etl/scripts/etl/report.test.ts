import { describe, expect, it } from 'vitest'

import { createReporter, gateFailures, renderReport, type MigrationReport } from './report.js'

function reporter(overrides: Partial<{ acceptRaw: boolean }> = {}) {
  return createReporter({
    appVersion: '4.0.0-teszt',
    sourceFile: '/tmp/v3-masolat.sqlite',
    targetFile: '/tmp/produktivpro-v4.sqlite',
    dryRun: false,
    acceptRaw: overrides.acceptRaw ?? false,
  })
}

const jelentes = (): MigrationReport => {
  const r = reporter()
  r.count({ table: 'orders → orders', source: 32, expected: 32, target: 32 })
  return r.report
}

describe('gateFailures — az élesítési kapu', () => {
  it('egyező darabszámok és üres listák mellett átenged', () => {
    expect(gateFailures(jelentes())).toEqual([])
  })

  it('a darabszám-eltérés megbuktatja', () => {
    const r = reporter()
    r.count({ table: 'orders → orders', source: 32, expected: 32, target: 31 })
    expect(gateFailures(r.report)).toHaveLength(1)
    expect(gateFailures(r.report)[0]).toContain('Darabszám-eltérés')
  })

  it('a párosítatlan vevőnév megbuktatja', () => {
    const r = reporter()
    r.unmatchedCustomer({ table: 'orders', id: 'o1', value: 'Ismeretlen Kft.', reason: 'nincs ilyen nevű rekord' })
    expect(gateFailures(r.report)[0]).toContain('párosítatlan vevőnév')
  })

  it('a párosítatlan termék megbuktatja', () => {
    const r = reporter()
    r.unmatchedProduct({ orderId: 'o1', customerName: 'X', productName: 'Y', designation: '', reason: 'nincs' })
    expect(gateFailures(r.report)[0]).toContain('párosítatlan rendelés')
  })

  it('az eldöntetlen duplikált vevőnév megbuktatja, az eldöntött nem', () => {
    const r = reporter()
    r.report.duplicateNames = [{ key: 'systec', name: 'Systec', ids: ['a', 'b'], resolvedTo: null }]
    expect(gateFailures(r.report)[0]).toContain('Duplikált vevőnév eldöntetlen')

    r.report.duplicateNames = [{ key: 'systec', name: 'Systec', ids: ['a', 'b'], resolvedTo: 'b' }]
    expect(gateFailures(r.report)).toEqual([])
  })

  it('a konvertálhatatlan szám alapból buktat, a --nyers-elfogadasa mellett nem', () => {
    const r = reporter()
    r.unconvertible({ table: 'products', id: 'p1', column: 'weight_per_piece', raw: '—', reason: 'nem szám' })
    expect(gateFailures(r.report)).toHaveLength(1)

    const engedekeny = reporter({ acceptRaw: true })
    engedekeny.unconvertible({ table: 'products', id: 'p1', column: 'weight_per_piece', raw: '—', reason: 'nem szám' })
    expect(gateFailures(engedekeny.report)).toEqual([])
  })

  it('a séma-panasz mindig buktat', () => {
    const r = reporter()
    r.schemaIssue('orders.customer_id kötelező, de a migráció nem tölti ki.')
    expect(gateFailures(r.report)[0]).toContain('Séma-hiba')
  })

  it('a lemaradt forrás-séma NEM buktat — azt jelenteni kell, nem megakadályozni', () => {
    const r = reporter()
    r.count({ table: 'orders → orders', source: 32, expected: 32, target: 32 })
    r.report.missingFeatures = [{ table: 'tools', migration: '0026_tools', reason: 'szerszám-nyilvántartás' }]
    expect(gateFailures(r.report)).toEqual([])
  })
})

describe('createReporter', () => {
  it('a megegyező megjegyzéseket és séma-panaszokat egyszer sorolja fel', () => {
    const r = reporter()
    r.note('ugyanaz')
    r.note('ugyanaz')
    r.schemaIssue('szintén ugyanaz')
    r.schemaIssue('szintén ugyanaz')
    expect(r.report.notes).toEqual(['ugyanaz'])
    expect(r.report.schemaIssues).toEqual(['szintén ugyanaz'])
  })
})

describe('renderReport', () => {
  it('a kapu döntését és minden kötelező szakaszt tartalmazza', () => {
    const markdown = renderReport(jelentes())
    expect(markdown).toContain('**MEHET**')
    for (const heading of [
      '## Darabszámok táblánként',
      '## Lemaradt forrás-séma',
      '## Duplikált vevőnevek',
      '## Párosítatlan vevőnevek',
      '## Párosítatlan rendelés → termék',
      '## Konvertálhatatlan számértékek',
      '## Kihagyott táblák',
    ]) {
      expect(markdown).toContain(heading)
    }
  })

  it('elutasításkor felsorolja az okokat', () => {
    const r = reporter()
    r.count({ table: 'orders → orders', source: 32, expected: 32, target: 31 })
    const markdown = renderReport(r.report)
    expect(markdown).toContain('**ELUTASÍTVA**')
    expect(markdown).toContain('Darabszám-eltérés')
  })

  it('a nyers értékben lévő cső-karakter nem töri szét a táblázatot', () => {
    const r = reporter()
    r.unconvertible({ table: 'products', id: 'p1', column: 'x', raw: 'a|b', reason: 'nem szám' })
    expect(renderReport(r.report)).toContain('a\\|b')
  })
})
