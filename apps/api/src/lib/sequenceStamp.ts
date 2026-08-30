/**
 * Sorszám-pecsételés (50. döntés): a szám az ENTITÁSÉ, nem a nyomtatásé.
 * Első generáláskor foglalás + pecsét EGY tranzakcióban; a render ezután,
 * a tranzakción KÍVÜL fut. Render-hiba nem adja vissza a számot — a
 * dokumentumnak már van száma, csak a PDF nem készült el.
 */
import { getSqlite } from '../db/connection.js'
import { NotFoundError, withBusyRetry } from './errors.js'
import { allocateSequence, type DocumentSequenceKind } from './sequenceService.js'
import { recordAudit, diffChanges, type AuditActor } from './auditService.js'
import { broadcast } from './sseBroadcaster.js'

export function ensureSequenceStamped(
  noteId: string,
  seqKind: DocumentSequenceKind,
  actor: AuditActor,
): string {
  const sqlite = getSqlite()
  let stampedNow = false
  const stamp = sqlite.transaction((): string => {
    const note = sqlite
      .prepare('SELECT id, sequence_number AS seq FROM delivery_notes WHERE id = ?')
      .get(noteId) as { id: string; seq: string | null } | undefined
    if (note === undefined) throw new NotFoundError('A szállítójegy nem található.')
    if (note.seq !== null && note.seq !== '') return note.seq // újranyomtatás: nem foglal

    const allocated = allocateSequence(seqKind, sqlite)
    sqlite
      .prepare('UPDATE delivery_notes SET sequence_number = ?, updated_at = ? WHERE id = ?')
      .run(allocated, new Date().toISOString(), noteId)
    recordAudit(
      {
        entityType: 'deliveryNote',
        entityId: noteId,
        entityName: allocated,
        action: 'update',
        changes: diffChanges('deliveryNote', { sequenceNumber: null }, { sequenceNumber: allocated }),
        actor,
      },
      sqlite,
    )
    stampedNow = true
    return allocated
  })
  // Házirend (errors.ts): a mutáló adatréteg MINDEN ága busy-retry mögött fut.
  // Újrapróbáláskor tiszta: rollback után a sequence_number üres marad, a
  // következő kör újra-allokál; a stampedNow értékadás-idempotens.
  const seq = withBusyRetry(() => stamp.immediate())
  // SZABÁLY (44. döntés): esemény csak sikeres commit UTÁN, és csak ha írtunk.
  if (stampedNow) broadcast('delivery-notes', 'update', noteId)
  return seq
}
