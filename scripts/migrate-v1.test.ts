import { getTableName, is } from 'drizzle-orm'
import { SQLiteTable, getTableConfig } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'

import * as schema from '../apps/api/src/db/schema.js'
import { PLANS, SKIPPED_TABLES, businessFieldDiff, readOptions, templateKindFromBinding } from './migrate-v1.js'

/** A cél-séma oszlopnevei tábla szerint — közvetlenül a schema.ts-ből. */
const targetColumns = new Map<string, Set<string>>()
for (const value of Object.values(schema)) {
  if (!is(value, SQLiteTable)) continue
  targetColumns.set(getTableName(value), new Set(getTableConfig(value).columns.map((c) => c.name)))
}

describe('40. rés — a PLANS cél-mezői és a séma oszlopai', () => {
  it('minden terv cél-táblája létezik a sémában', () => {
    const ismeretlen = PLANS.filter((plan) => !targetColumns.has(plan.target)).map((plan) => plan.target)
    expect(ismeretlen).toEqual([])
  })

  it('minden átnevezés cél-oszlopa létezik a cél-táblában', () => {
    const hibak: string[] = []
    for (const plan of PLANS) {
      const columns = targetColumns.get(plan.target)
      if (!columns) continue
      for (const [from, to] of Object.entries(plan.rename ?? {})) {
        if (!columns.has(to)) hibak.push(`${plan.source}.${from} → ${plan.target}.${to}`)
      }
    }
    expect(hibak).toEqual([])
  })

  it('minden szám-konverzió cél-oszlopa és *_raw párja létezik', () => {
    const hibak: string[] = []
    for (const plan of PLANS) {
      const columns = targetColumns.get(plan.target)
      if (!columns) continue
      for (const column of Object.keys(plan.numbers ?? {})) {
        const to = plan.rename?.[column] ?? column
        if (!columns.has(to)) hibak.push(`${plan.target}.${to} hiányzik`)
        if (!columns.has(`${to}_raw`)) hibak.push(`${plan.target}.${to}_raw hiányzik`)
      }
    }
    expect(hibak).toEqual([])
  })

  it('a szándékosan elhagyott forrás-oszlopok nincsenek a cél-táblában (különben néma adatvesztés volna)', () => {
    const hibak: string[] = []
    for (const plan of PLANS) {
      const columns = targetColumns.get(plan.target)
      if (!columns) continue
      for (const column of Object.keys(plan.drop ?? {})) {
        if (columns.has(column)) hibak.push(`${plan.target}.${column} létezik, mégis elhagyjuk`)
      }
    }
    expect(hibak).toEqual([])
  })

  it('a kihagyott táblák egyike sem szerepel a tervekben', () => {
    const tervezett = new Set(PLANS.map((plan) => plan.source))
    const utkozes = Object.keys(SKIPPED_TABLES).filter((table) => tervezett.has(table))
    expect(utkozes).toEqual([])
  })
})

describe('readOptions — a szkript SOSEM ír magától egy futó rendszer adatbázisába', () => {
  it('a --forras kötelező', () => {
    expect(() => readOptions(['--dry-run'])).toThrow(/--forras/)
  })

  it('éles futtatáshoz a --cel kötelező: NINCS alapértelmezett cél-útvonal', () => {
    expect(() => readOptions(['--forras', '/tmp/v3.sqlite'])).toThrow(/--cel/)
  })

  it('próbafuttatásnál cél nélkül is elindul (eldobható mappába épít)', () => {
    expect(readOptions(['--forras', '/tmp/v3.sqlite', '--dry-run']).targetFile).toBeNull()
  })

  it('a felülírás csak kifejezett --felulir kapcsolóval engedélyezett', () => {
    const alap = ['--forras', '/tmp/v3.sqlite', '--cel', '/tmp/v4.sqlite']
    expect(readOptions(alap).overwrite).toBe(false)
    expect(readOptions([...alap, '--felulir']).overwrite).toBe(true)
  })

  it('a riport alapból a cél mellé kerül, nem a repóba', () => {
    expect(readOptions(['--forras', '/tmp/v3.sqlite', '--cel', '/tmp/ki/v4.sqlite']).reportFile).toBe(
      '/tmp/ki/migration-report.md',
    )
  })
})

describe('businessFieldDiff — a duplikátum-azonosság vizsgálata', () => {
  const alap = { id: 'a', name: 'Systec', city: 'Puchheim', updated_at: '2026-05-04T11:39:45.085Z' }

  it('az id és az updated_at eltérése NEM tesz különbözővé', () => {
    expect(businessFieldDiff(alap, { ...alap, id: 'b', updated_at: '2026-05-04T11:39:45.145Z' })).toEqual([])
  })

  it('bármely üzleti mező eltérése különbözővé tesz', () => {
    expect(businessFieldDiff(alap, { ...alap, id: 'b', city: 'München' })).toEqual(['city'])
  })

  it('a csak az egyik oldalon meglévő mezőt is eltérésnek látja', () => {
    expect(businessFieldDiff(alap, { ...alap, email: 'x@y.hu' })).toEqual(['email'])
  })
})

describe('templateKindFromBinding — a kind a kötés helyéből jön', () => {
  it('az active-templates kulcsait leképezi', () => {
    expect(templateKindFromBinding('pallet')).toBe('pallet-label')
    expect(templateKindFromBinding('box-label')).toBe('box-label')
    expect(templateKindFromBinding('delivery')).toBe('delivery')
    expect(templateKindFromBinding('cmr')).toBe('cmr')
  })

  it('az ismeretlen kulcsra null-t ad, nem tippel', () => {
    expect(templateKindFromBinding('valami-uj')).toBeNull()
  })
})
