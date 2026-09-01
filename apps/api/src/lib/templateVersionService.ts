/**
 * Sablon-verziótörténet (45. döntés). A crudFactory beforeUpdate horgából fut,
 * a frissítés TRANZAKCIÓJÁN BELÜL — a verzió és a mentés vagy együtt ér célba,
 * vagy együtt görged vissza.
 */
import { randomUUID } from 'node:crypto'
import { getSqlite } from '../db/connection.js'

type Row = Record<string, unknown>

/** Ezek változása képez verziót — az updatedAt-jellegű zaj nem. */
const CONTENT_FIELDS = ['name', 'body', 'styles', 'layout', 'translations'] as const

/**
 * Igaz, ha a (már szerializált) patch tartalmi mezőt VÁLTOZTAT. A layout és a
 * translations itt már string — a nyers sorral string-string összevetés megy.
 *
 * A JSON.stringify beszúrási sorrendet őriz — egy kulcssorrendet átrendező
 * kliens hamis-pozitív verziósort képez; ez pár KB ártalmatlan többlet
 * (a 45. döntés árazása), NEM ok kanonizáló gépezetre.
 */
export function isContentChange(before: Row, patch: Row): boolean {
  return CONTENT_FIELDS.some(
    (field) => field in patch && String(patch[field]) !== String(before[field] ?? ''),
  )
}

/**
 * A RÉGI állapot eltevése. A hívó felel érte, hogy tranzakción belül fusson.
 * A kiosztott verziószámot adja vissza — a bizonylat-pecsét (sequenceStamp)
 * erre köti a jegyet.
 */
export function recordTemplateVersion(before: Row, savedBy: string): number {
  const sqlite = getSqlite()
  const { next } = sqlite
    .prepare(
      'SELECT COALESCE(MAX(version), 0) + 1 AS next FROM document_template_versions WHERE template_id = ?',
    )
    .get(String(before.id)) as { next: number }
  sqlite
    .prepare(
      `INSERT INTO document_template_versions
         (id, template_id, version, name, body, styles, layout, translations, supports_items, saved_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      String(before.id),
      next,
      String(before.name ?? ''),
      String(before.body ?? ''),
      String(before.styles ?? ''),
      String(before.layout ?? '{}'),
      String(before.translations ?? '{}'),
      before.supportsItems ? 1 : 0,
      savedBy,
    )
  return next
}
