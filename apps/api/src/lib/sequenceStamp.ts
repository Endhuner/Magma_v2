/**
 * Sorszám-pecsételés (50. döntés): a szám az ENTITÁSÉ, nem a nyomtatásé.
 * Első generáláskor foglalás + pecsét EGY tranzakcióban; a render ezután,
 * a tranzakción KÍVÜL fut. Render-hiba nem adja vissza a számot — a
 * dokumentumnak már van száma, csak a PDF nem készült el.
 *
 * SZABÁLY (biztonsági vizsgálat, F2): az ELSŐ pecsét VISSZAFORDÍTHATATLAN
 * ÍRÁS — sorszámot foglal (a számláló nem tekerhető vissza), átírja a jegyet,
 * auditál és eseményt ad ki. Ezért a `mayAllocate` KÖTELEZŐ paraméter, nem
 * opció alapértékkel: minden hívónak ki kell mondania, van-e a hívójának
 * írás-joga. Az ÚJRANYOMTATÁS (már pecsételt jegy) nem foglal semmit, azt a
 * `mayAllocate: false` is átengedi.
 */
import { getSqlite } from '../db/connection.js'
import { ForbiddenError, NotFoundError, withBusyRetry } from './errors.js'
import { allocateSequence, type DocumentSequenceKind } from './sequenceService.js'
import { recordAudit, diffChanges, type AuditActor } from './auditService.js'
import { recordTemplateVersion } from './templateVersionService.js'
import { companyInfo } from './templateRender.js'
import { broadcast } from './sseBroadcaster.js'

/** A jegyre fagyasztott vevő-oszlopok — a SELECT és az UPDATE közös listája. */
const SNAPSHOT_COLUMNS = [
  'customer',
  'customer_address',
  'customer_city',
  'customer_country',
  'customer_tax_number',
  'customer_language',
] as const

/**
 * A KIÁLLÍTÁSKORI vevőadat befagyasztása a jegyre — a pecséttel EGY
 * tranzakcióban, mert ez ugyanaz a pillanat: a jegy akkor válik bizonylattá,
 * amikor sorszámot kap.
 *
 * CSAK az ÜRES mezőket tölti fel. Aki korábban (a jegy létrehozásakor, vagy
 * kézzel egyedi címzettként) beírt egy értéket, az a kiállításnál nem KÉSŐBBI
 * adat — nem írjuk felül a törzs mai sorával.
 *
 * Rendelés nélküli jegynél (egyedi, `recipient`-alapú jegy) nincs vevő, amiből
 * másolni lehetne: ilyenkor nem történik semmi, a pecsét attól még megvan.
 */
function freezeCustomerSnapshot(sqlite: ReturnType<typeof getSqlite>, noteId: string): void {
  const note = sqlite
    .prepare(
      `SELECT order_ids AS orderIds, ${SNAPSHOT_COLUMNS.join(', ')} FROM delivery_notes WHERE id = ?`,
    )
    .get(noteId) as Record<string, string> | undefined
  if (note === undefined) return

  let orderIds: unknown[] = []
  try {
    orderIds = JSON.parse(note.orderIds || '[]') as unknown[]
  } catch {
    // ponytail: szándékos — a v3-ból örökölt sérült JSON ne buktassa a pecsétet.
    // A pillanatkép elmarad, a nyomtatás a vevőtörzsre esik vissza.
    return
  }
  if (orderIds.length === 0) return

  const customer = sqlite
    .prepare(
      `SELECT c.name, c.full_address AS address, c.city, c.country,
              c.tax_number AS taxNumber, c.language
         FROM orders o JOIN customers c ON c.id = o.customer_id
        WHERE o.id = ?`,
    )
    .get(String(orderIds[0])) as Record<string, string | null> | undefined
  if (customer === undefined) return

  const ertekek: Record<(typeof SNAPSHOT_COLUMNS)[number], string> = {
    customer: customer.name ?? '',
    customer_address: customer.address ?? '',
    customer_city: customer.city ?? '',
    customer_country: customer.country ?? '',
    customer_tax_number: customer.taxNumber ?? '',
    customer_language: customer.language ?? '',
  }
  const toltendo = SNAPSHOT_COLUMNS.filter((col) => note[col] === '' && ertekek[col] !== '')
  if (toltendo.length === 0) return
  sqlite
    .prepare(
      `UPDATE delivery_notes SET ${toltendo.map((col) => `${col} = ?`).join(', ')} WHERE id = ?`,
    )
    .run(...toltendo.map((col) => ertekek[col]), noteId)
}

/**
 * A KIÁLLÍTÁSKORI sablon-állapot elrakása és a kiosztott verziószám.
 *
 * A verziótörténet minden tartalmi mentés ELŐTT a régi állapotot teszi el —
 * a sablon MAI tartalma tehát nincs benne, csak a leváltott állapotok. A pecsét
 * ezért maga teszi el a mai állapotot (recordTemplateVersion), és arra köti a
 * jegyet. Ha a legfrissebb verziósor MÁR pontosan ez az állapot (egy korábbi
 * pecsét tette el, és azóta nem nyúltak a sablonhoz), újrahasznosítjuk —
 * jegyenként nem duplikálunk azonos tartalmú sorokat.
 *
 * `null` = nincs mit kötni (a sablon időközben eltűnt) — a jegy kötetlen
 * marad, a betöltő a mai feloldásra esik vissza.
 */
function frozenTemplateVersion(
  sqlite: ReturnType<typeof getSqlite>,
  templateId: string,
  savedBy: string,
): number | null {
  const current = sqlite
    .prepare(
      `SELECT id, name, body, styles, layout, translations, supports_items AS supportsItems
         FROM document_templates WHERE id = ?`,
    )
    .get(templateId) as Record<string, unknown> | undefined
  if (current === undefined) return null
  const latest = sqlite
    .prepare(
      `SELECT version, name, body, styles, layout, translations, supports_items AS supportsItems
         FROM document_template_versions WHERE template_id = ? ORDER BY version DESC LIMIT 1`,
    )
    .get(templateId) as Record<string, unknown> | undefined
  const azonos =
    latest !== undefined &&
    (['name', 'body', 'styles', 'layout', 'translations'] as const).every(
      (mezo) => String(latest[mezo] ?? '') === String(current[mezo] ?? ''),
    ) &&
    Boolean(latest.supportsItems) === Boolean(current.supportsItems)
  if (azonos) return Number(latest?.version)
  return recordTemplateVersion(current, savedBy)
}

export function ensureSequenceStamped(
  noteId: string,
  seqKind: DocumentSequenceKind,
  actor: AuditActor,
  mayAllocate: boolean,
  /**
   * A kiállításkor FELOLDOTT sablon azonosítója (`resolveTemplate` eredménye)
   * — a pecsét erre és az aktuális állapotának eltett verziójára köti a
   * jegyet. `null` = nincs kötés (a jegy a mai feloldásra esik vissza).
   * KÖTELEZŐ paraméter, mint a `mayAllocate`: minden hívó mondja ki.
   */
  templateId: string | null,
): string {
  const sqlite = getSqlite()
  let stampedNow = false
  const stamp = sqlite.transaction((): string => {
    const note = sqlite
      .prepare('SELECT id, sequence_number AS seq FROM delivery_notes WHERE id = ?')
      .get(noteId) as { id: string; seq: string | null } | undefined
    if (note === undefined) throw new NotFoundError('A szállítójegy nem található.')
    if (note.seq !== null && note.seq !== '') return note.seq // újranyomtatás: nem foglal
    // Innentől ÍRUNK. A dobás a tranzakciót is visszagörgeti, de ide már
    // úgysem jutott írás — a lényeg, hogy a számláló ne mozduljon.
    if (!mayAllocate) {
      throw new ForbiddenError(
        'A dokumentum első nyomtatása sorszámot foglal — ehhez a rendelésekre írási jog kell.',
      )
    }

    const allocated = allocateSequence(seqKind, sqlite)
    // A vevő-pillanatkép a pecséttel EGY tranzakcióban: a bizonylat SOHA nem
    // létezhet szám nélkül, és szám sem létezhet befagyasztott vevő nélkül.
    freezeCustomerSnapshot(sqlite, noteId)
    // A SABLON is a kiállításkor kötődik (4.3.1, P2): a jegy a sablon AKKORI,
    // verziótörténetbe eltett állapotára mutat — egy későbbi sablon-szerkesztés
    // nem írhatja át a kiadott bizonylat újranyomtatását.
    const templateVersion =
      templateId === null ? null : frozenTemplateVersion(sqlite, templateId, `pecsét: ${allocated}`)
    // A FELADÓ (saját cég) is a kiállításkor fagy a jegyre (0008) — ugyanabban
    // a pillanatban és ugyanazon jelölő alatt, mint a vevő: egy későbbi
    // székhely- vagy adószám-váltás nem írhatja át a kiadott bizonylatot.
    // Rendelés nélküli jegynél is jár: a feladó nem a vevőtől függ.
    const felado = companyInfo()
    sqlite
      .prepare(
        `UPDATE delivery_notes
            SET sequence_number = ?, customer_snapshot_at = ?,
                sender_name = ?, sender_address = ?, sender_city = ?,
                sender_country = ?, sender_tax_number = ?,
                template_id = ?, template_version = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(
        allocated,
        // A pillanatkép-jelölő: innentől a jegy vevő- és feladó-mezői — az
        // üresek is — a kiállításkori igazságot mondják, a betöltő nem esik
        // a törzsre / a mai beállításra.
        new Date().toISOString(),
        felado.name,
        felado.address,
        felado.city,
        felado.country,
        felado.taxNumber,
        templateVersion === null ? '' : templateId,
        templateVersion,
        new Date().toISOString(),
        noteId,
      )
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
