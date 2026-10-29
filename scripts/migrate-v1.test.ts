import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import Database from 'better-sqlite3'
import { getTableName, is } from 'drizzle-orm'
import { SQLiteTable, getTableConfig } from 'drizzle-orm/sqlite-core'
import { afterEach, describe, expect, it } from 'vitest'

import * as schema from '../apps/api/src/db/schema.js'
import { PLANS, SKIPPED_TABLES, businessFieldDiff, main, readOptions, templateKindFromBinding } from './migrate-v1.js'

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

  it('cél nélküli próbafuttatásnál a riportnak nincs kijelölt helye — nem a munkakönyvtárba kerül', () => {
    expect(readOptions(['--forras', '/tmp/v3.sqlite', '--dry-run']).reportFile).toBeNull()
  })

  it('a lomtár-retenció kapcsolóval hangolható, alapból az app 30 napja', () => {
    const alap = ['--forras', '/tmp/v3.sqlite', '--dry-run']
    expect(readOptions(alap).trashRetentionDays).toBe(30)
    expect(readOptions([...alap, '--lomtar-napok', '365']).trashRetentionDays).toBe(365)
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

// ----------------------------------------------------------------------
// Végponttól végpontig: szintetikus forrás → riport + kapu
// ----------------------------------------------------------------------

const temps: string[] = []
afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

/**
 * A legkisebb forrás, amin az ETL végigfut: csak azt a négy táblát tartalmazza,
 * amit a szkript a tervciklustól függetlenül is lekérdez. Mind üres, így a
 * kapunak alapból át kell engednie — bármi, ami elbukik, a vizsgált eset.
 */
function syntheticSource(extraSql = ''): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-etl-teszt-'))
  temps.push(dir)
  const file = path.join(dir, 'v3.sqlite')
  const db = new Database(file)
  db.exec(`
    CREATE TABLE customers (id TEXT PRIMARY KEY, name TEXT, created_at TEXT, updated_at TEXT,
      delivery_template_id TEXT, cmr_template_id TEXT, label_template_id TEXT);
    CREATE TABLE products (id TEXT PRIMARY KEY, customer TEXT, product_name TEXT, drawing_number TEXT,
      label_template_id TEXT, created_at TEXT);
    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE delivery_notes (id TEXT PRIMARY KEY, type TEXT, sequence_number TEXT, created_at TEXT);
    -- egyedi lépés viszi át (nincs PLANS-bejegyzése): nem szabad, hogy megbuktassa a kaput
    CREATE TABLE machine_maintenance (id TEXT PRIMARY KEY, machine_id TEXT, created_at TEXT);
    ${extraSql}
  `)
  db.close()
  return file
}

function futtat(sourceFile: string): { code: number; report: string; target: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-etl-cel-'))
  temps.push(dir)
  const reportFile = path.join(dir, 'migration-report.md')
  const target = path.join(dir, 'v4.sqlite')
  const code = main(['--forras', sourceFile, '--cel', target, '--riport', reportFile])
  return { code, report: fs.readFileSync(reportFile, 'utf8'), target }
}

describe('a terveken kívüli forrás-tábla', () => {
  it('MEGBUKTATJA a kaput, és a riport megnevezi a táblát a sorszámával', () => {
    // A tábla neve SZÁNDÉKOSAN kitalált. Korábban itt `tools` állt, és a teszt
    // eltört abban a pillanatban, amikor a tools VALÓDI tervet kapott — a
    // premisszája ettől érvénytelen lett, nem a kód. Egy olyan névvel, ami
    // soha nem lesz igazi v3-tábla, a teszt azt méri, amit mérni akar: hogy a
    // kapu megbuktat MINDEN olyan forrás-táblát, amiről egyetlen terv sem szól.
    const source = syntheticSource(`
      CREATE TABLE sosem_letezo_tabla (id TEXT PRIMARY KEY, name TEXT);
      INSERT INTO sosem_letezo_tabla (id, name) VALUES ('t1','Egy'), ('t2','Kettő'), ('t3','Három');
    `)
    const { code, report } = futtat(source)
    expect(code).toBe(1)
    expect(report).toContain('**ELUTASÍTVA**')
    expect(report).toContain('sosem_letezo_tabla')
    expect(report).toContain('3 sor')
  })

  it('csak tervezett táblák mellett továbbra is MEHET', () => {
    const { code, report } = futtat(syntheticSource())
    expect(report).toContain('**MEHET**')
    expect(code).toBe(0)
  })

  it('a tudatosan kihagyott tábla NEM buktat', () => {
    const source = syntheticSource(`CREATE TABLE employees (id TEXT PRIMARY KEY);`)
    expect(futtat(source).report).toContain('**MEHET**')
  })
})

describe('customers.language — kis-nagybetűtől független feloldás (ETL)', () => {
  it('a valós adaton talált EN/HU/Magyar alakok kanonikus kóddá képződnek, a riport a bontást is közli', () => {
    const source = syntheticSource(`
      ALTER TABLE customers ADD COLUMN language TEXT;
      INSERT INTO customers (id, name, language, created_at, updated_at) VALUES
        ('c1','Cust EN 1','EN','t','t'),
        ('c2','Cust EN 2','EN','t','t'),
        ('c3','Cust HU 1','HU','t','t'),
        ('c4','Cust HU 2','HU','t','t'),
        ('c5','Cust Magyar','Magyar','t','t');
    `)
    const { code, report, target } = futtat(source)
    expect(code).toBe(0)
    expect(report).toContain('**MEHET**')
    expect(report).toContain('customers.language képzés: EN → en — 2 sor')
    expect(report).toContain('customers.language képzés: HU → hu — 2 sor')
    expect(report).toContain('customers.language képzés: Magyar → hu — 1 sor')

    const db = new Database(target, { readonly: true })
    try {
      const rows = db.prepare('SELECT id, language FROM customers ORDER BY id').all() as {
        id: string
        language: string
      }[]
      expect(rows).toEqual([
        { id: 'c1', language: 'en' },
        { id: 'c2', language: 'en' },
        { id: 'c3', language: 'hu' },
        { id: 'c4', language: 'hu' },
        { id: 'c5', language: 'hu' },
      ])
    } finally {
      db.close()
    }
  })

  it('az üres nyelv üres marad — ez a "nincs beállítva" állapot, nem hiba', () => {
    const source = syntheticSource(`
      ALTER TABLE customers ADD COLUMN language TEXT;
      INSERT INTO customers (id, name, language, created_at, updated_at) VALUES ('c1','Cust','','t','t');
    `)
    const { code, report, target } = futtat(source)
    expect(code).toBe(0)
    expect(report).toContain('customers.language képzés: (üres) → (üres) — 1 sor')
    expect(report).not.toContain('Séma-hiba')

    const db = new Database(target, { readonly: true })
    try {
      expect((db.prepare('SELECT language FROM customers WHERE id = ?').get('c1') as { language: string }).language).toBe(
        '',
      )
    } finally {
      db.close()
    }
  })

  it('ismeretlen nyelv-kód → séma-panasz névvel, a kapu ELUTASÍTJA, nincs néma hu-ra esés', () => {
    const source = syntheticSource(`
      ALTER TABLE customers ADD COLUMN language TEXT;
      INSERT INTO customers (id, name, language, created_at, updated_at) VALUES ('c1','Cust','Francia','t','t');
    `)
    const { code, report } = futtat(source)
    expect(code).toBe(1)
    expect(report).toContain('**ELUTASÍTVA**')
    expect(report).toContain('customers.language')
    expect(report).toContain('"Francia"')
    expect(report).toContain('c1')
  })
})

describe('lomtár-figyelmeztetés', () => {
  it('a retenciónál régebbi sorokat megszámolja, és jelzi, hogy az első indítás VÉGLEG törli őket', () => {
    const regi = new Date(Date.now() - 90 * 86_400_000).toISOString()
    const uj = new Date().toISOString()
    const source = syntheticSource(`
      CREATE TABLE trash (id TEXT PRIMARY KEY, entity_type TEXT, entity_id TEXT, payload TEXT, deleted_at TEXT);
      INSERT INTO trash VALUES ('a','order','o1','{}','${regi}'), ('b','order','o2','{}','${regi}'), ('c','order','o3','{}','${uj}');
    `)
    const { report } = futtat(source)
    expect(report).toMatch(/Lomtár: 2 sor/)
    expect(report).toContain('TRASH_RETENTION_DAYS')
  })

  it('nem szól, ha minden lomtár-sor a retención belül van', () => {
    const source = syntheticSource(`
      CREATE TABLE trash (id TEXT PRIMARY KEY, entity_type TEXT, entity_id TEXT, payload TEXT, deleted_at TEXT);
      INSERT INTO trash VALUES ('a','order','o1','{}','${new Date().toISOString()}');
    `)
    expect(futtat(source).report).not.toContain('Lomtár:')
  })
})
