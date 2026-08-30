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
    const seq = ensureSequenceStamped(noteId, 'delivery', systemActor())
    expect(seq).toMatch(/^SZL\d{4,}$/)
    const row = getSqlite()
      .prepare('SELECT sequence_number AS s FROM delivery_notes WHERE id = ?')
      .get(noteId) as { s: string }
    expect(row.s).toBe(seq)
  })

  it('második hívás: NEM foglal újat — a számláló sem mozdul', () => {
    const noteId = seedNote()
    const first = ensureSequenceStamped(noteId, 'delivery', systemActor())
    const counterBefore = getSqlite()
      .prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`)
      .get() as { next: number }
    const second = ensureSequenceStamped(noteId, 'delivery', systemActor())
    expect(second).toBe(first)
    const counterAfter = getSqlite()
      .prepare(`SELECT next FROM document_sequences WHERE kind = 'delivery'`)
      .get() as { next: number }
    expect(counterAfter.next).toBe(counterBefore.next)
  })

  it('nem létező jegy → 404-es tipizált hiba', () => {
    expect(() => ensureSequenceStamped('nincs', 'delivery', systemActor())).toThrow(/nem található/i)
  })

  it('a pecsételésről audit-sor születik', () => {
    const noteId = seedNote()
    ensureSequenceStamped(noteId, 'delivery', systemActor())
    const n = getSqlite()
      .prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE entity_type = 'deliveryNote' AND entity_id = ?`)
      .get(noteId) as { n: number }
    expect(n.n).toBe(1)
  })
})
