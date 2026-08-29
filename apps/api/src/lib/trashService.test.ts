import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { IntegrityError } from './errors.js'
import type { AuditActor } from './auditService.js'
import {
  listTrash,
  moveToTrash,
  purgeExpiredTrash,
  purgeTrashItem,
  registerTrashable,
  resetTrashRegistry,
  restoreFromTrash,
} from './trashService.js'

const DDL = `
  CREATE TABLE audit_log (
    id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    entity_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    changes TEXT,
    notes TEXT,
    user_id TEXT,
    user_name TEXT NOT NULL DEFAULT '',
    request_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE trash (
    id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    entity_name TEXT NOT NULL DEFAULT '',
    payload TEXT NOT NULL,
    deleted_by TEXT,
    deleted_by_name TEXT NOT NULL DEFAULT '',
    deleted_at TEXT NOT NULL
  );
  CREATE TABLE products (
    id TEXT PRIMARY KEY,
    product_name TEXT NOT NULL,
    nest_count INTEGER NOT NULL DEFAULT 1
  );
`

const ACTOR: AuditActor = { userId: 'u1', userName: 'Teszt Elek', requestId: 'req-1' }

let sqlite: Database.Database

function seedProduct(id: string, name = 'Fedél'): void {
  sqlite.prepare('INSERT INTO products (id, product_name, nest_count) VALUES (?, ?, ?)').run(id, name, 4)
}

function productCount(): number {
  return (sqlite.prepare('SELECT COUNT(*) AS n FROM products').get() as { n: number }).n
}

function auditActions(): string[] {
  return (
    sqlite.prepare('SELECT action FROM audit_log ORDER BY created_at, rowid').all() as Array<{
      action: string
    }>
  ).map((r) => r.action)
}

beforeEach(() => {
  sqlite = new Database(':memory:')
  sqlite.exec(DDL)
  resetTrashRegistry()
  registerTrashable('product', { table: 'products', nameColumn: 'product_name' })
})

afterEach(() => {
  sqlite.close()
  resetTrashRegistry()
})

describe('registerTrashable', () => {
  it('elutasítja a nem azonosító alakú tábla- és oszlopnevet', () => {
    expect(() => registerTrashable('order', { table: 'orders; DROP TABLE users', nameColumn: 'id' })).toThrow()
    expect(() => registerTrashable('order', { table: 'orders', nameColumn: 'a b' })).toThrow()
  })
})

describe('moveToTrash', () => {
  it('egy tranzakcióban törli a sort, lomtárba teszi és auditálja', () => {
    seedProduct('p1')
    const item = moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)

    expect(productCount()).toBe(0)
    expect(item.entityName).toBe('Fedél')
    expect(item.entityLabel).toBe('Termék')
    expect(listTrash({}, sqlite).total).toBe(1)
    expect(auditActions()).toEqual(['delete'])
  })

  it('nem létező elemre NOT_FOUND, és semmit nem ír', () => {
    expect(() => moveToTrash({ entityType: 'product', entityId: 'nincs', actor: ACTOR }, sqlite)).toThrow()
    expect(listTrash({}, sqlite).total).toBe(0)
    expect(auditActions()).toEqual([])
  })

  it('a lomtár-lista NEM adja ki a payloadot', () => {
    seedProduct('p1')
    moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)

    const [item] = listTrash({}, sqlite).items
    expect(item).toBeDefined()
    expect(Object.keys(item as object)).not.toContain('payload')
  })
})

describe('restoreFromTrash', () => {
  it('visszateszi a sort minden oszlopával, és `restore`-t auditál', () => {
    seedProduct('p1')
    const item = moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)

    const result = restoreFromTrash(item.id, ACTOR, sqlite)

    expect(result.ok).toBe(true)
    const row = sqlite.prepare('SELECT * FROM products WHERE id = ?').get('p1') as Record<string, unknown>
    expect(row).toEqual({ id: 'p1', product_name: 'Fedél', nest_count: 4 })
    expect(listTrash({}, sqlite).total).toBe(0)
    expect(auditActions()).toEqual(['delete', 'restore'])
  })

  it('ismeretlen lomtár-azonosítóra `not-found`', () => {
    expect(restoreFromTrash('nincs-ilyen', ACTOR, sqlite)).toEqual({ ok: false, reason: 'not-found' })
  })

  it('nem regisztrált entitástípusra `unknown-type`', () => {
    seedProduct('p1')
    const item = moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)
    resetTrashRegistry()

    expect(restoreFromTrash(item.id, ACTOR, sqlite)).toEqual({ ok: false, reason: 'unknown-type' })
  })

  /** A kötelező eset: az eredeti id közben ÚJRA létezik. */
  it('`conflict`, ha az eredeti azonosító időközben újra létrejött', () => {
    seedProduct('p1', 'Fedél')
    const item = moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)
    seedProduct('p1', 'Másik fedél')

    expect(restoreFromTrash(item.id, ACTOR, sqlite)).toEqual({ ok: false, reason: 'conflict' })

    // Az ütközés SEMMIT nem írt felül és semmit nem törölt.
    const row = sqlite.prepare('SELECT product_name FROM products WHERE id = ?').get('p1') as {
      product_name: string
    }
    expect(row.product_name).toBe('Másik fedél')
    expect(listTrash({}, sqlite).total).toBe(1)
    expect(auditActions()).toEqual(['delete'])
  })

  it('sérült payloadra INTEGRITY hibát dob', () => {
    seedProduct('p1')
    const item = moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)
    sqlite.prepare('UPDATE trash SET payload = ? WHERE id = ?').run('{nem json', item.id)

    expect(() => restoreFromTrash(item.id, ACTOR, sqlite)).toThrow(IntegrityError)
  })
})

describe('purgeTrashItem', () => {
  it('véglegesen töröl, és a `trash` entitásra auditál', () => {
    seedProduct('p1')
    const item = moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)

    expect(purgeTrashItem(item.id, ACTOR, sqlite)).toBe(true)
    expect(listTrash({}, sqlite).total).toBe(0)

    const last = sqlite
      .prepare('SELECT entity_type, entity_name FROM audit_log ORDER BY rowid DESC LIMIT 1')
      .get() as { entity_type: string; entity_name: string }
    expect(last.entity_type).toBe('trash')
    expect(last.entity_name).toBe('Termék — Fedél')
  })

  it('nem létező elemre `false`, audit nélkül', () => {
    expect(purgeTrashItem('nincs', ACTOR, sqlite)).toBe(false)
    expect(auditActions()).toEqual([])
  })
})

describe('purgeExpiredTrash', () => {
  it('csak a megőrzési ablaknál régebbi elemeket törli, és auditálja', () => {
    seedProduct('regi', 'Régi')
    seedProduct('uj', 'Új')
    const regi = moveToTrash({ entityType: 'product', entityId: 'regi', actor: ACTOR }, sqlite)
    moveToTrash({ entityType: 'product', entityId: 'uj', actor: ACTOR }, sqlite)

    const negyvenNapja = new Date(Date.now() - 40 * 86_400_000).toISOString()
    sqlite.prepare('UPDATE trash SET deleted_at = ? WHERE id = ?').run(negyvenNapja, regi.id)

    expect(purgeExpiredTrash(30, ACTOR, sqlite)).toBe(1)
    expect(listTrash({}, sqlite).items.map((i) => i.entityId)).toEqual(['uj'])
    expect(auditActions()).toEqual(['delete', 'delete', 'delete'])
  })

  it('nincs lejárt elem → 0, és nem születik audit-bejegyzés', () => {
    seedProduct('p1')
    moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)

    expect(purgeExpiredTrash(30, ACTOR, sqlite)).toBe(0)
    expect(auditActions()).toEqual(['delete'])
  })
})
