/**
 * Sablonok és kötések (45–47. döntés).
 *
 *   GET/POST/PATCH/DELETE /api/v1/document-templates            (CRUD-gyár)
 *   GET                   /api/v1/document-templates/:id/versions
 *   GET                   /api/v1/document-templates/:id/versions/:version
 *   GET/POST/PATCH/DELETE /api/v1/template-bindings              (CRUD-gyár)
 *
 * Visszaállítás: NINCS külön végpont — a kliens a verzió tartalmát PATCH-eli
 * vissza (428/409, audit és automatikus verzió-mentés ingyen).
 *
 * Jogosultság: olvasás bejelentkezéssel; minden mutáció admin. (Ha a spec 5.5
 * mátrixa mást mond, AZ nyer — itt a szigorúbb alap áll.)
 */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  documentTemplateInsertSchema,
  templateBindingInsertSchema,
  deriveSupportsItems,
  validateTemplateBody,
  type TemplateKind,
} from '@produktivpro/contracts'
import { getSqlite } from '../db/connection.js'
import { documentTemplates, templateBindings } from '../db/schema.js'
import { requireAuth } from '../lib/authGuards.js'
import { registerCrudRoutes } from '../lib/crudFactory.js'
import { requirePermission } from '../lib/permissions.js'
import { InternalError, NotFoundError, ValidationError } from '../lib/errors.js'
import { isContentChange, recordTemplateVersion } from '../lib/templateVersionService.js'

type Row = Record<string, unknown>

const translationsSchema = z.record(z.string(), z.record(z.string(), z.string()))

/** A (szerializált) sorból/patch-ből: szótár-objektum. */
function parseTranslations(value: unknown): Record<string, Record<string, string>> {
  if (typeof value !== 'string' || value === '') return {}
  try {
    return translationsSchema.parse(JSON.parse(value))
  } catch (err) {
    // A friss create/patch-út Zod-validált, ide csak a DB-ből olvasott sérült
    // érték juthat — arról nem a kliens tehet: őszinte 500, nem 400.
    throw new InternalError('Sérült translations-JSON az adatbázisban.', {
      context: { value },
      cause: err,
    })
  }
}

function throwIfInvalid(kind: TemplateKind, body: string, translations: Record<string, Record<string, string>>): void {
  const issues = validateTemplateBody(kind, body, translations)
  if (issues.length > 0) {
    throw new ValidationError('A sablon érvénytelen helyőrzőt tartalmaz.', {
      fields: Object.fromEntries(issues.map((i) => [i.placeholder, i.message])),
    })
  }
}

const templateBase = documentTemplateInsertSchema
  .omit({ id: true, createdAt: true, updatedAt: true, supportsItems: true })
  .extend({
    layout: z.record(z.string(), z.unknown()).default({}),
    translations: translationsSchema.default({}),
  })

/**
 * Create: a helyőrző-validálás NEM itt, hanem a beforeCreate horogban fut —
 * így a hiba fields-térképe MINDKÉT ágon helyőrző-kulcsos (47. döntés, és a
 * 3. terv 7. feladata erre a "mezőnév = helyőrző" alakra épít).
 */
const templateInsert = templateBase
  .transform((v) => ({ ...v, supportsItems: deriveSupportsItems(v.body ?? '') }))

/**
 * Update: a kind NEM módosítható (egy szállítólevél-sablon sosem lesz CMR), és
 * a validáláshoz a SOR kind-ja kell — az a beforeUpdate horogban érhető el.
 */
const templateUpdate = templateBase
  .omit({ kind: true })
  .partial()
  .transform((v) => (v.body === undefined ? v : { ...v, supportsItems: deriveSupportsItems(v.body) }))

const versionsParams = z.object({ id: z.string().min(1).max(64) })
const versionParams = versionsParams.extend({ version: z.coerce.number().int().min(1) })

const ADMIN_ONLY = { create: ['admin'], update: ['admin'], delete: ['admin'] } as const

export async function templatesRoutes(app: FastifyInstance): Promise<void> {
  registerCrudRoutes(app, {
    resource: 'document-templates',
    table: documentTemplates,
    insertSchema: templateInsert,
    updateSchema: templateUpdate,
    auditEntity: 'documentTemplate',
    nameField: 'name',
    jsonFields: ['layout', 'translations'],
    searchFields: ['name'],
    statusField: 'kind',
    sortable: ['name', 'kind', 'updatedAt'],
    defaultSort: 'name',
    permissions: ADMIN_ONLY,
    permissionResource: 'templates',
    /**
     * TÖRLÉS-ŐR. A `template_bindings.template_id` idegen kulcs a sablonra, és
     * NINCS rajta `onDelete` — tehát egy kötésben lévő sablon törlését az
     * SQLite nyers idegenkulcs-hibával utasítaná el, amiből a felhasználó nem
     * tud mit kezdeni. Itt EMBERI mondatot adunk helyette, és megmondjuk, mit
     * kell előbb elvégeznie.
     *
     * SZÁNDÉKOSAN NEM TÖRLI A KÖTÉSEKET IS. Egy kötés azt jelenti, hogy egy
     * VEVŐ vagy egy TERMÉK ezt a sablont használja a nyomtatáshoz (vagy ez a
     * fajta alapértelmezettje). Ha a sablon törlése magával vinné őket, egy
     * kattintással csendben átállna, melyik papírt nyomtatjuk a vevőnek — ez
     * pont az a fajta néma adatváltozás, amit ebben a rendszerben kerülünk.
     * A kötéseket a Sablonok képernyőn külön lehet bontani, ott látszik is,
     * melyik vevőről van szó.
     */
    beforeDelete: (before) => {
      const sorok = getSqlite()
        .prepare(
          `SELECT scope, COUNT(*) AS db FROM template_bindings
            WHERE template_id = ? GROUP BY scope ORDER BY scope`,
        )
        .all(String(before.id)) as Array<{ scope: string; db: number }>
      if (sorok.length === 0) return
      const SZAVAK: Record<string, string> = {
        default: 'alapértelmezett',
        customer: 'vevőhöz kötve',
        product: 'termékhez kötve',
      }
      const reszek = sorok.map((r) => `${SZAVAK[r.scope] ?? r.scope}: ${r.db}`)
      const osszes = sorok.reduce((o, r) => o + r.db, 0)
      throw new ValidationError(
        `Ez a sablon HASZNÁLATBAN van (${osszes} hozzárendelés — ${reszek.join(', ')}), ezért nem törölhető. ` +
          `Előbb a Sablonok képernyőn bontsd a hozzárendeléseket, utána törölhető.`,
      )
    },
    beforeCreate: (row) => {
      // A row itt már szerializált (a translations string) — a parseTranslations kezeli.
      throwIfInvalid(
        row.kind as TemplateKind,
        String(row.body ?? ''),
        parseTranslations(row.translations),
      )
    },
    beforeUpdate: (before, patch, actor) => {
      // 1) validálás a SOR kind-ja szerint (a patch már szerializált).
      const body = typeof patch.body === 'string' ? patch.body : String(before.body ?? '')
      const translations = parseTranslations(
        typeof patch.translations === 'string' ? patch.translations : before.translations,
      )
      throwIfInvalid(before.kind as TemplateKind, body, translations)
      // 2) tartalmi változásnál a RÉGI állapot eltevése (45. döntés).
      if (isContentChange(before, patch)) {
        recordTemplateVersion(before, actorName(actor))
      }
    },
  })

  registerCrudRoutes(app, {
    resource: 'template-bindings',
    table: templateBindings,
    insertSchema: templateBindingInsertSchema.omit({ id: true, createdAt: true, updatedAt: true }),
    updateSchema: templateBindingInsertSchema
      .omit({ id: true, createdAt: true, updatedAt: true })
      .partial(),
    auditEntity: 'templateBinding',
    permissions: ADMIN_ONLY,
    permissionResource: 'templates',
    beforeCreate: (values) =>
      assertBindingValid(values.kind, values.templateId, values.scope, values.scopeId),
    beforeUpdate: (before, patch) =>
      assertBindingValid(
        patch.kind ?? before.kind,
        patch.templateId ?? before.templateId,
        patch.scope ?? before.scope,
        patch.scopeId ?? before.scopeId,
      ),
  })

  const olvasas = { preHandler: [requireAuth, requirePermission('templates')] }

  app.get('/document-templates/:id/versions', olvasas, (req) => {
    const { id } = versionsParams.parse(req.params)
    const items = getSqlite()
      .prepare(
        `SELECT id, template_id AS templateId, version, name, saved_by AS savedBy, created_at AS createdAt
           FROM document_template_versions WHERE template_id = ? ORDER BY version DESC`,
      )
      .all(id)
    return { items, total: items.length }
  })

  app.get('/document-templates/:id/versions/:version', olvasas, (req) => {
    const p = versionParams.parse(req.params)
    const row = getSqlite()
      .prepare(
        `SELECT id, template_id AS templateId, version, name, body, styles, layout, translations,
                supports_items AS supportsItems, saved_by AS savedBy, created_at AS createdAt
           FROM document_template_versions WHERE template_id = ? AND version = ?`,
      )
      .get(p.id, p.version) as Row | undefined
    if (row === undefined) throw new NotFoundError('A keresett verzió nem található.')
    return {
      ...row,
      supportsItems: Boolean(row.supportsItems),
      layout: JSON.parse(String(row.layout ?? '{}')) as unknown,
      translations: JSON.parse(String(row.translations ?? '{}')) as unknown,
    }
  })
}

/** A horog-aktor olvasható neve — az auditService aktor-alakját követi. */
function actorName(actor: unknown): string {
  if (actor !== null && typeof actor === 'object') {
    const a = actor as { userName?: unknown; userId?: unknown }
    if (typeof a.userName === 'string' && a.userName !== '') return a.userName
    if (typeof a.userId === 'string') return a.userId
  }
  return ''
}

function assertBindingValid(kind: unknown, templateId: unknown, scope: unknown, scopeId: unknown): void {
  // Vevő-/termék-szintű kötéshez KELL azonosító — az üres string is tiltott,
  // különben a feloldás `= ''` egyezéssel eltéríthető lenne (scope_id-eltérítés).
  if (scope !== 'default' && (scopeId === null || scopeId === undefined || scopeId === '')) {
    throw new ValidationError('A vevő- vagy termék-szintű kötéshez azonosító kell.', {
      fields: { scopeId: 'Kötelező mező' },
    })
  }
  const t = getSqlite()
    .prepare('SELECT kind FROM document_templates WHERE id = ?')
    .get(String(templateId)) as { kind?: string } | undefined
  if (t === undefined) {
    throw new ValidationError('A hivatkozott sablon nem létezik.', {
      fields: { templateId: 'Nem létező sablon' },
    })
  }
  if (t.kind !== kind) {
    throw new ValidationError('A kötés és a sablon fajtája nem egyezik.', {
      fields: { templateId: `A sablon fajtája ${String(t.kind)}, a kötésé ${String(kind)}` },
    })
  }
}
