import { describe, expect, it, beforeEach } from 'vitest'
import { randomUUID } from 'node:crypto'
import { buildTestApp } from '../test/helpers.js'
import { getSqlite } from '../db/connection.js'
import { systemActor } from './auditService.js'
import { ensureSequenceStamped } from './sequenceStamp.js'

function seedNote(): string {
  const id = randomUUID()
  getSqlite()
    .prepare(`INSERT INTO delivery_notes (id, type, order_ids) VALUES (?, 'delivery', '[]')`)
    .run(id)
  return id
}

describe('ensureSequenceStamped — a szám az entitásé (50. döntés)', () => {
  beforeEach(async () => { await buildTestApp() })

  it('első hívás: foglal ÉS pecsétel, egy tranzakcióban', () => {
    const noteId = seedNote()
    const seq = ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    expect(seq).toMatch(/^SZL\d{4,}$/)
    const row = getSqlite()
      .prepare('SELECT sequence_number AS s FROM delivery_notes WHERE id = ?')
      .get(noteId) as { s: string }
    expect(row.s).toBe(seq)
  })

  it('második hívás: NEM foglal újat — a számláló sem mozdul', () => {
    const noteId = seedNote()
    const first = ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    const counterBefore = getSqlite()
      .prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`)
      .get() as { next: number }
    const second = ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    expect(second).toBe(first)
    const counterAfter = getSqlite()
      .prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`)
      .get() as { next: number }
    expect(counterAfter.next).toBe(counterBefore.next)
  })

  it('nem létező jegy → 404-es tipizált hiba', () => {
    expect(() => ensureSequenceStamped('nincs', 'delivery', systemActor(), true)).toThrow(/nem található/i)
  })

  it('a pecsételésről audit-sor születik', () => {
    const noteId = seedNote()
    ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    const n = getSqlite()
      .prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE entity_type = 'deliveryNote' AND entity_id = ?`)
      .get(noteId) as { n: number }
    expect(n.n).toBe(1)
  })
})

/**
 * A pecsét ÍRÁS — a `mayAllocate: false` a hívó olvasó-jogát jelenti
 * (biztonsági vizsgálat, F2). A route-szintű mérés a `pdfEntity.test.ts`-ben van.
 */
describe('mayAllocate — foglalhat-e egyáltalán a hívó', () => {
  beforeEach(async () => { await buildTestApp() })

  it('pecsételetlen jegy + false → dobás, és a számláló SEM mozdul', () => {
    const noteId = seedNote()
    expect(() => ensureSequenceStamped(noteId, 'delivery', systemActor(), false)).toThrow(/írási jog/i)
    const counter = getSqlite()
      .prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`)
      .get() as { next: number } | undefined
    expect(counter?.next ?? 1).toBe(1)
    const row = getSqlite()
      .prepare('SELECT sequence_number AS s FROM delivery_notes WHERE id = ?')
      .get(noteId) as { s: string }
    expect(row.s).toBe('')
  })

  it('MÁR pecsételt jegy + false → visszaadja a meglévő számot (újranyomtatás)', () => {
    const noteId = seedNote()
    const seq = ensureSequenceStamped(noteId, 'delivery', systemActor(), true)
    expect(ensureSequenceStamped(noteId, 'delivery', systemActor(), false)).toBe(seq)
  })
})
