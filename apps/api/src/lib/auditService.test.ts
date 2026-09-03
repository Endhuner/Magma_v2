import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppError } from './errors.js'
import { type AuditActor, diffChanges, recordAudit } from './auditService.js'

const AUDIT_DDL = `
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
  CREATE TABLE termekek (id TEXT PRIMARY KEY, nev TEXT NOT NULL);
`

const ACTOR: AuditActor = { userId: 'u1', userName: 'Teszt Elek', requestId: 'req-1' }

let sqlite: Database.Database

beforeEach(() => {
  sqlite = new Database(':memory:')
  sqlite.exec(AUDIT_DDL)
})

afterEach(() => {
  sqlite.close()
})

function auditCount(): number {
  return (sqlite.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number }).n
}

function termekCount(): number {
  return (sqlite.prepare('SELECT COUNT(*) AS n FROM termekek').get() as { n: number }).n
}

describe('recordAudit', () => {
  it('bejegyzést ír, és visszaadja az azonosítót', () => {
    const id = recordAudit(
      { entityType: 'product', entityId: 'p1', entityName: 'Fedél', action: 'create', actor: ACTOR },
      sqlite,
    )

    expect(id).not.toBeNull()
    const row = sqlite.prepare('SELECT * FROM audit_log WHERE id = ?').get(id) as Record<
      string,
      unknown
    >
    expect(row.entity_type).toBe('product')
    expect(row.user_name).toBe('Teszt Elek')
    expect(row.request_id).toBe('req-1')
  })

  it('üres `update`-nél NEM logol', () => {
    expect(recordAudit({ entityType: 'product', entityId: 'p1', action: 'update', actor: ACTOR }, sqlite)).toBeNull()
    expect(recordAudit({ entityType: 'product', entityId: 'p1', action: 'update', changes: [], actor: ACTOR }, sqlite)).toBeNull()
    expect(auditCount()).toBe(0)
  })

  it('tartalmas `update`-nél logol, és a változásokat JSON-ként tárolja', () => {
    const changes = diffChanges('product', { productName: 'Régi' }, { productName: 'Új' })
    recordAudit({ entityType: 'product', entityId: 'p1', action: 'update', changes, actor: ACTOR }, sqlite)

    const row = sqlite.prepare('SELECT changes FROM audit_log').get() as { changes: string }
    expect(JSON.parse(row.changes)).toEqual([
      { field: 'productName', label: 'Termék', before: 'Régi', after: 'Új' },
    ])
  })

  /**
   * A KEMÉNY INVARIÁNS: ha nem tudunk auditálni, adatot sem írunk.
   * A v3.5.1-ben ez a helyzet `console.error`-t adott a sikeres 201 mellett.
   */
  it('az audit-írás hibája VISSZAGÖRGETI a fő műveletet', () => {
    sqlite.exec('DROP TABLE audit_log')

    const tx = sqlite.transaction(() => {
      sqlite.prepare('INSERT INTO termekek (id, nev) VALUES (?, ?)').run('p1', 'Fedél')
      recordAudit({ entityType: 'product', entityId: 'p1', action: 'create', actor: ACTOR }, sqlite)
    })

    expect(() => tx.immediate()).toThrow(AppError)
    expect(termekCount()).toBe(0)
  })

  it('a sikeres audit-írás mellett a fő művelet is megmarad', () => {
    const tx = sqlite.transaction(() => {
      sqlite.prepare('INSERT INTO termekek (id, nev) VALUES (?, ?)').run('p1', 'Fedél')
      recordAudit({ entityType: 'product', entityId: 'p1', action: 'create', actor: ACTOR }, sqlite)
    })
    tx.immediate()

    expect(termekCount()).toBe(1)
    expect(auditCount()).toBe(1)
  })
})

describe('diffChanges', () => {
  it('kihagyja az id/createdAt/updatedAt mezőket', () => {
    const changes = diffChanges(
      'product',
      { id: 'a', updatedAt: '1', createdAt: '1', nestCount: 2 },
      { id: 'b', updatedAt: '2', createdAt: '2', nestCount: 4 },
    )
    expect(changes.map((c) => c.field)).toEqual(['nestCount'])
    expect(changes[0]?.label).toBe('Fészekszám')
  })

  it('a szám és a szöveg alakú ugyanaz nem változás', () => {
    expect(diffChanges('product', { nestCount: 2 }, { nestCount: '2' })).toEqual([])
  })

  it('a hiányzó értéket „—" jelöli', () => {
    const [change] = diffChanges('customer', { city: 'Győr' }, { city: null })
    expect(change).toEqual({ field: 'city', label: 'Város', before: 'Győr', after: '—' })
  })

  it('a rendelés rögzített db/doboza magyar címkét kap, nem a nyers mezőnevet (4.3.1)', () => {
    const [change] = diffChanges('order', { piecesPerBox: 350 }, { piecesPerBox: 700 })
    expect(change?.label).toBe('Db / doboz')
  })

  /**
   * A szállítójegy címke-térképe a v3 mezőneveire volt írva (`number`, `kind`,
   * `customerId`) — olyan oszlopokra, amiket a v4 nem ír. Emiatt a sorszám-
   * pecsételés (`ensureSequenceStamped`) `sequenceNumber` mezője NYERS ANGOL
   * néven jelent meg a Változásnaplóban. Ez a teszt a MA ÍRT mezőket méri.
   */
  it('a szállítójegy mezői magyar címkét kapnak (pecsét, pillanatkép, sablon-kötés)', () => {
    const cimke = (mezo: string): string | undefined =>
      diffChanges('deliveryNote', { [mezo]: null }, { [mezo]: 'x' })[0]?.label

    // A pecsét — ez volt a bejelentett hiba.
    expect(cimke('sequenceNumber')).toBe('Sorszám')
    // A PATCH-elhető mezők (`deliveryNotes.ts` updateSchema).
    expect(cimke('fileName')).toBe('Fájlnév')
    // A pecséttel egy tranzakcióban írt pillanatkép, feladó és sablon-kötés.
    for (const mezo of [
      'customer',
      'customerAddress',
      'customerCity',
      'customerCountry',
      'customerTaxNumber',
      'customerLanguage',
      'customerSnapshotAt',
      'senderName',
      'senderAddress',
      'senderCity',
      'senderCountry',
      'senderTaxNumber',
      'templateId',
      'templateVersion',
      'type',
      'orderIds',
      'shippedQuantities',
      'linkedNoteId',
    ]) {
      expect(cimke(mezo), `„${mezo}" nyers angol néven jelenne meg a naplóban`).not.toBe(mezo)
    }
  })
})
