/**
 * A mutáló adatréteg — a rendszer EGYETLEN CRUD-mintája.
 *
 *   GET    /api/v1/<resource>?q=&from=&to=&status=&sort=&limit=&offset=  → { items, total }
 *   GET    /api/v1/<resource>/:id
 *   POST   /api/v1/<resource>
 *   PATCH  /api/v1/<resource>/:id      ← KÖTELEZŐ verzió-fejléc
 *   PUT    /api/v1/<resource>/:id      ← KÖTELEZŐ verzió-fejléc
 *   DELETE /api/v1/<resource>/:id      ← lomtárba, nem véglegesen
 *
 * Mit javít a v3.5.1-hez képest:
 *
 *  1. **Szerver-oldali lista** (terv 2.2.3). A v3-ban 22 hook húzta le indulásnál
 *     az összes entitás TELJES listáját; itt szűrés/rendezés/lapozás a szerveren
 *     megy, és a válasz `{ items, total }`.
 *  2. **Az SSE-esemény típusa a resource neve**, nem az audit-entitásé
 *     (v3: `broadcast({ type: auditEntity })` — ezért frissült a sablonlista
 *     minden rendelés-mentésnél, és ezért NEM frissült a szállítólevél).
 *  3. **Kötelező verzióellenőrzés** minden PATCH/PUT-on (`concurrency.ts`).
 *  4. **Az audit-írás a mutációval EGY tranzakcióban** fut (`auditService.ts`
 *     kemény invariánsa). A v3 `catch`-ben lenyelte az audit-hibát és 201-et
 *     adott — nyom nélküli írás született.
 *  5. **Minden mutáló ág `withBusyRetry`-ban** fut, nem csak a create.
 *  6. **Nincs `console.*`** és nincs saját hibaalak: minden hiba dobással megy
 *     a központi `setErrorHandler`-hez.
 *
 * SZABÁLY: az alapértelmezett védelem `requireAuth`. Szerep nélküli, „puha"
 * auth (`tryAuth`) itt SOHA nem alapértelmezés — az RBAC kemény invariáns, egy
 * elfelejtett `permissions` blokk nem tehet nyilvánossá egy resource-ot.
 *
 * SZABÁLY (8. terv 3. feladata): MINDEN útvonal két őrön megy át — egy
 * auth-őrön ÉS az admin által állítható erőforrás-mátrixon
 * (`permissionResource`, ld. `lib/permissions.ts`). Ha van kódolt szerep-lista
 * (`permissions`), az az ALSÓ korlát, és a mátrix e fölött szűkít: amit a
 * kódolt lista tilt, azt egyetlen beállítás sem nyithatja meg. HA NINCS
 * (`orders`, `customers`, `products`), az őr `requireAuth`, tehát a MÁTRIX AZ
 * EGYETLEN KAPU — ott a beállítás valódi jogot ad. Ez szándékos; az alapérték
 * ezért zárva van, és a menü ugyanebből a mátrixból számol.
 *
 * SZABÁLY (38. döntés): a route-ok (itt: ez a gyár) `schema.parse(req.body)`-t
 * hívnak, a dobott Zod-hibát a KÖZPONTI `setErrorHandler` fordítja borítékká —
 * nincs `safeParse` + kézzel épített `fields`-térkép.
 *
 * SZABÁLY (39. döntés): a `broadcast` a tranzakción KÍVÜL, a sikeres commit
 * UTÁN fut. Visszagörgetett tranzakcióról nem adunk ki eseményt.
 */
import { randomUUID } from 'node:crypto'
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  getTableName,
  gte,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from 'fastify'
import { z, type ZodTypeAny } from 'zod'
import { getDb, getSqlite } from '../db/connection.js'
import { requireAuth, requireRole } from './authGuards.js'
import type { UserRole } from './authPlugin.js'
import { requirePermission } from './permissions.js'
import { PERMISSION_RESOURCES, type PermissionResource } from '@produktivpro/contracts'
import { type AuditActor, auditActorFrom, diffChanges, recordAudit } from './auditService.js'
import type { AuditEntityType } from './auditLabels.js'
import { assertVersionMatches } from './concurrency.js'
import { NotFoundError, ValidationError, withBusyRetry } from './errors.js'
import { broadcast } from './sseBroadcaster.js'
import { moveToTrash, registerTrashable } from './trashService.js'

type Row = Record<string, unknown>

/** Egy lista-oldal maximuma. Efölött a kliens lapozzon. */
const MAX_LIMIT = 500
const DEFAULT_LIMIT = 50

/** Ha nincs `nameField`, ezekből az elsőt vesszük, ami tényleg oszlop. */
const NAME_FIELD_CANDIDATES = ['name', 'orderNumber', 'productName', 'title', 'code'] as const

export interface CrudOptions<TInsert extends ZodTypeAny, TUpdate extends ZodTypeAny> {
  /**
   * Az URL-szegmens — EGYBEN az SSE-esemény típusa és a kliens query-kulcsa.
   * Kisbetűs, kötőjeles alak (`orders`, `delivery-notes`).
   */
  resource: string
  /** A Drizzle-tábla. `id` és `updatedAt` oszlop kötelező. */
  table: SQLiteTable
  /** POST-törzs sémája. */
  insertSchema: TInsert
  /** PATCH/PUT-törzs sémája (általában az insert `.partial()`-ja). */
  updateSchema: TUpdate
  /** Az audit- és lomtár-bejegyzés entitástípusa (a `schema.ts` készletéből). */
  auditEntity: AuditEntityType
  /** JSON-ként tárolt oszlopok — be/kifelé (de)szerializáljuk. */
  jsonFields?: readonly string[]
  /** Melyik mező adja a rekord olvasható nevét az auditban és a lomtárban. */
  nameField?: string
  /** A `?q=` ezekben a szöveges oszlopokban keres (kisbetűsítve, részlet-egyezéssel). */
  searchFields?: readonly string[]
  /** A `?from=` / `?to=` ezt a dátum-oszlopot szűri. */
  dateField?: string
  /** A `?status=` ezt az oszlopot szűri (több érték vesszővel). */
  statusField?: string
  /** A `?sort=` megengedett oszlopai. Ami nincs benne, az 400. */
  sortable?: readonly string[]
  /** Alapértelmezett rendezés (`mezo` vagy `-mezo`). */
  defaultSort?: string
  /**
   * KÓDOLT szerep-lista műveletenként. Ami nincs megadva, ahhoz bejelentkezés
   * kell (`requireAuth`). Ez az ALSÓ KORLÁT: az admin által állítható
   * jogosultság-mátrix (`permissionResource`) e FÖLÖTT szűkít, feloldani nem
   * tudja (ÉS-kapcsolat, ld. `lib/permissions.ts`).
   */
  permissions?: {
    read?: readonly UserRole[]
    create?: readonly UserRole[]
    update?: readonly UserRole[]
    delete?: readonly UserRole[]
  }
  /**
   * Melyik erőforrás-sorra hivatkozik az állítható jogosultság-mátrix.
   * Alapból maga a `resource` — csak akkor kell megadni, ha több URL-szegmens
   * egy fogalomhoz tartozik (`document-templates` + `template-bindings` →
   * `templates`). Ismeretlen név REGISZTRÁCIÓKOR dob: elgépelt erőforrás nem
   * kapcsolhatja ki némán az ellenőrzést.
   */
  permissionResource?: PermissionResource
  /** Kimenő szűrés (pl. a `pinHash` eltávolítása). Listánál soronként fut. */
  redactOutput?: (row: Row) => Row
  /**
   * A create-tranzakción BELÜL, az INSERT előtt fut. Ugyanazon a kapcsolaton
   * írhat (getSqlite()), ahogy a recordAudit; dobása mindent visszagörget.
   *
   * ÉLES PEREM: SQLITE_BUSY-retry újrafuttatja a horgot — a DB-hatás
   * visszagörgetve, de a values mutációja MEGMARAD a próbálkozások között:
   * csak idempotens (értékadó) gazdagítást írj.
   */
  beforeCreate?: (values: Row, actor: AuditActor) => void
  /**
   * Az update-tranzakción BELÜL, az UPDATE előtt fut, a RÉGI sorral és a
   * (már szerializált) patch-csel. Ugyanazon a kapcsolaton írhat (getSqlite()),
   * ahogy a recordAudit. A patch-et GAZDAGÍTHATJA (származtatott mező).
   * Dobása mindent visszagörget.
   *
   * ÉLES PEREM: SQLITE_BUSY-retry újrafuttatja a horgot — a DB-hatás
   * visszagörgetve, de a patch mutációja MEGMARAD a próbálkozások között:
   * csak idempotens (értékadó) gazdagítást írj.
   */
  beforeUpdate?: (before: Row, patch: Row, actor: AuditActor) => void
  /**
   * A TÖRLÉS előtt fut, a törlendő sorral. Dobása megakadályozza a törlést —
   * `ValidationError` esetén a kliens 400-at kap a magyar mondattal.
   *
   * MIÉRT KELL: a puha törlés (`moveToTrash`) a sort átmásolja a lomtárba és
   * törli az eredetit. Ha MÁS tábla idegen kulccsal hivatkozik rá, az SQLite
   * nyers idegenkulcs-hibát ad, amiből a felhasználó nem tud mit kezdeni.
   * Ez a horog adja a lehetőséget, hogy EMBERI mondatot kapjon helyette —
   * azzal, hogy MIÉRT nem törölhető és mit kell előbb elvégeznie.
   *
   * PEREM: a horog a `moveToTrash` tranzakcióján KÍVÜL fut, tehát a sor
   * elvileg eltűnhet a kettő között. Ez nem baj: a `moveToTrash` ad 404-et, és
   * az idegenkulcs-védelem az adatbázisban akkor is ott van — a horog
   * ÜZENETET javít, nem helyettesíti a végső védelmet.
   */
  beforeDelete?: (before: Row, actor: AuditActor) => void
}

/* ------------------------------------------------------------------ *
 * Lekérdezés-paraméterek
 * ------------------------------------------------------------------ */

const listQuerySchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  from: z.string().trim().min(1).max(40).optional(),
  to: z.string().trim().min(1).max(40).optional(),
  status: z.string().trim().min(1).max(200).optional(),
  /**
   * Vevőre szűkítés. Ott hat, ahol a táblának VAN `customerId` oszlopa —
   * nincs hozzá külön kapcsoló, mert a mező neve önmagában egyértelmű.
   * Kliens-oldali szűrés helyett SZERVER-oldali: különben a `total` a
   * szűretlen halmazra vonatkozna, és a lista-plafon (500) némán vágna.
   */
  customerId: z.string().trim().min(1).max(64).optional(),
  sort: z.string().trim().min(1).max(60).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
  offset: z.coerce.number().int().min(0).optional(),
})

const idParamsSchema = z.object({ id: z.string().min(1).max(64) })

/* ------------------------------------------------------------------ *
 * JSON-mezők
 * ------------------------------------------------------------------ */

function serializeJsonFields(row: Row, jsonFields: readonly string[]): Row {
  if (jsonFields.length === 0) return row
  const out: Row = { ...row }
  for (const field of jsonFields) {
    const value = out[field]
    if (value !== undefined && value !== null && typeof value !== 'string') {
      out[field] = JSON.stringify(value)
    }
  }
  return out
}

function deserializeJsonFields(row: Row, jsonFields: readonly string[], req: FastifyRequest): Row {
  if (jsonFields.length === 0) return row
  const out: Row = { ...row }
  for (const field of jsonFields) {
    const value = out[field]
    if (typeof value !== 'string' || value === '') continue
    try {
      out[field] = JSON.parse(value)
    } catch {
      // Sérült JSON a DB-ben. Egy teljes listanézetet nem dobunk el miatta, de
      // NEM is nyeljük el: a naplóban a rekord azonosítójával megtalálható.
      req.log.warn(
        { field, id: out.id, sample: value.slice(0, 120) },
        'crud: sérült JSON az adatbázisban',
      )
      out[field] = value.trimStart().startsWith('{') ? {} : []
    }
  }
  return out
}

/* ------------------------------------------------------------------ *
 * Segédek
 * ------------------------------------------------------------------ */

function nowIso(): string {
  return new Date().toISOString()
}

/**
 * LIKE-mintába kerülő szöveg: a `%`, `_` és `\` jelentését elvesszük.
 * Exportált: a jelenlét napi listájának `q` szűrője is ezt használja —
 * a minta-escape egyetlen helyen él (`... LIKE ? ESCAPE '\'` párban).
 */
export function likeNeedle(q: string): string {
  return `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

/* ------------------------------------------------------------------ *
 * Adatintegritás — `*_raw` oszlopok (spec 3.3 + 3.5, 3. terv 6. feladat)
 * ------------------------------------------------------------------ */

/**
 * A séma minden `<mező>Raw` oszlopa az ETL nem konvertálható eredeti
 * értékét tárolja (a `<mező>` maga ilyenkor `null`). Ez a lista TÁBLÁNKÉNT
 * egyszer, regisztrációkor épül fel — nincs entitásonként kézzel karbantartott
 * mezőnév-lista, tehát új `*_raw` oszlop a sémában automatikusan bekapcsol.
 */
function findRawFields(columns: Record<string, SQLiteColumn>): string[] {
  return Object.keys(columns).filter(
    (key) => key.length > 3 && key.endsWith('Raw') && columns[key.slice(0, -3)] !== undefined,
  )
}

/**
 * Ha a sorban van kitöltött `*_raw` oszlop, egy magyar üzenet-tömböt ad —
 * ez kerül a válasz `_integrity` mezőjébe. A rekordot ez NEM nyeli el
 * (degradálás, nem elnyelés): a hívó a sort a hibás mezővel EGYÜTT adja vissza.
 */
function collectIntegrityIssues(row: Row, rawFields: readonly string[]): string[] {
  const issues: string[] = []
  for (const rawKey of rawFields) {
    const value = row[rawKey]
    if (typeof value === 'string' && value !== '') {
      issues.push(`${rawKey.slice(0, -3)}: nem szám ("${value}")`)
    }
  }
  return issues
}

/* ------------------------------------------------------------------ *
 * A gyár
 * ------------------------------------------------------------------ */

export function registerCrudRoutes<TInsert extends ZodTypeAny, TUpdate extends ZodTypeAny>(
  app: FastifyInstance,
  opts: CrudOptions<TInsert, TUpdate>,
): void {
  const {
    resource,
    table,
    insertSchema,
    updateSchema,
    auditEntity,
    jsonFields = [],
    nameField,
    searchFields = [],
    dateField,
    statusField,
    sortable = [],
    defaultSort,
    permissions,
    permissionResource,
    redactOutput = (row) => row,
    beforeCreate,
    beforeUpdate,
    beforeDelete,
  } = opts

  const base = `/${resource}`
  const columns = getTableColumns(table) as unknown as Record<string, SQLiteColumn>
  const idColumn = columns.id
  if (!idColumn) throw new TypeError(`A(z) '${resource}' táblának nincs 'id' oszlopa.`)
  const rawFields = findRawFields(columns)
  if (!columns.updatedAt) {
    throw new TypeError(
      `A(z) '${resource}' táblának nincs 'updatedAt' oszlopa — verzióellenőrzés nélkül nem regisztrálható CRUD.`,
    )
  }

  /** A rekord olvasható nevét adó mező (TS-oldali kulcs). */
  const nameKey =
    nameField ?? NAME_FIELD_CANDIDATES.find((candidate) => columns[candidate] !== undefined) ?? 'id'

  // A lomtár-regisztráció ITT történik, a tábla- és oszlopneveket a Drizzle-
  // sémából olvasva. Így nem lehet elfelejteni, és nem lehet elgépelni egy
  // második helyen karbantartott tábla-nevet.
  registerTrashable(auditEntity, {
    table: getTableName(table),
    nameColumn: (columns[nameKey] as SQLiteColumn).name,
  })

  const nameOf = (row: Row): string => {
    const value = row[nameKey]
    return typeof value === 'string' && value !== '' ? value : String(row.id ?? '')
  }

  // Az állítható mátrix sora. Elgépelt/ismeretlen név INDULÁSKOR dob — így nem
  // fordulhat elő, hogy egy resource-ot senki nem véd, mert a név nem talált.
  const permResource = permissionResource ?? (resource as PermissionResource)
  if (!PERMISSION_RESOURCES.includes(permResource)) {
    throw new TypeError(
      `A(z) '${resource}' CRUD-hoz nincs jogosultság-erőforrás: a '${permResource}' nem szerepel a PERMISSION_RESOURCES listában (add meg a 'permissionResource' opciót).`,
    )
  }

  /**
   * Két réteg, ÉS-kapcsolatban: előbb a kódolt szerep-lista (vagy legalább
   * bejelentkezés), utána az admin által állítható mátrix. A Fastify a tömb
   * elemeit sorban futtatja, és megáll, amint az egyik választ küldött —
   * a 401 tehát a 403 elé kerül, és nem megy ki két válasz.
   */
  const guardFor = (op: 'read' | 'create' | 'update' | 'delete'): preHandlerHookHandler[] => {
    const allowed = permissions?.[op]
    const roleGuard = allowed && allowed.length > 0 ? requireRole(...allowed) : requireAuth
    return [roleGuard, requirePermission(permResource, op === 'read' ? 'read' : 'write')]
  }

  const toClient = (row: Row, req: FastifyRequest): Row => {
    const out = redactOutput(deserializeJsonFields(row, jsonFields, req))
    const issues = collectIntegrityIssues(row, rawFields)
    return issues.length > 0 ? { ...out, _integrity: issues } : out
  }

  /** Egy rekord kiolvasása nyers (nem deszerializált) alakban, vagy 404. */
  const loadOr404 = (id: string): Row => {
    const rows = getDb().select().from(table).where(eq(idColumn, id)).all() as Row[]
    const row = rows[0]
    if (!row) throw new NotFoundError('A keresett elem nem található.')
    return row
  }

  // ---------- LISTA ----------
  app.get(base, { preHandler: guardFor('read') }, async (req) => {
    const query = listQuerySchema.parse(req.query)
    const conditions: SQL[] = []

    if (query.q !== undefined && searchFields.length > 0) {
      const needle = likeNeedle(query.q)
      const parts = searchFields
        .map((field) => columns[field])
        .filter((column): column is SQLiteColumn => column !== undefined)
        .map((column) => sql`lower(${column}) LIKE ${needle} ESCAPE '\\'`)
      if (parts.length > 0) conditions.push(or(...parts) as SQL)
    }

    if (dateField && columns[dateField]) {
      if (query.from !== undefined) conditions.push(gte(columns[dateField], query.from))
      if (query.to !== undefined) conditions.push(lte(columns[dateField], query.to))
    }

    if (statusField && columns[statusField] && query.status !== undefined) {
      const values = query.status
        .split(',')
        .map((v) => v.trim())
        .filter((v) => v !== '')
      if (values.length > 0) {
        conditions.push(or(...values.map((v) => eq(columns[statusField] as SQLiteColumn, v))) as SQL)
      }
    }

    if (query.customerId !== undefined) {
      // Ismeretlen szűrő nem tágíthat NÉMÁN (4.3.1, P3): oszlop híján a szűrő
      // korábban egyszerűen kimaradt, és a hívó a TELJES halmazt kapta vissza
      // úgy, hogy azt hitte, szűrt lista. Inkább 400, mint hamis eredmény.
      if (!columns.customerId) {
        throw new ValidationError(`A(z) '${resource}' lista nem szűrhető vevő szerint.`, {
          fields: { customerId: 'Ezen az erőforráson nincs vevő-mező.' },
        })
      }
      conditions.push(eq(columns.customerId, query.customerId))
    }

    const where = conditions.length > 0 ? and(...conditions) : undefined

    const sortSpec = query.sort ?? defaultSort
    let orderBy: SQL | undefined
    if (sortSpec !== undefined) {
      const descending = sortSpec.startsWith('-')
      const field = descending ? sortSpec.slice(1) : sortSpec
      const column = columns[field]
      if (!column || !sortable.includes(field)) {
        // A rendezés a séma része: kézzel írt oszlopnév nem kerülhet az SQL-be.
        throw new ValidationError(`Nem rendezhető mező: '${field}'.`, {
          fields: { sort: `Megengedett mezők: ${sortable.join(', ') || '—'}` },
        })
      }
      orderBy = (descending ? desc(column) : asc(column)) as SQL
    }

    const limit = query.limit ?? DEFAULT_LIMIT
    const offset = query.offset ?? 0

    const db = getDb()
    const totalRow = db
      .select({ total: sql<number>`count(*)` })
      .from(table)
      .where(where)
      .get() as { total: number } | undefined

    let selection = db.select().from(table).where(where).$dynamic()
    if (orderBy !== undefined) selection = selection.orderBy(orderBy)
    const rows = selection.limit(limit).offset(offset).all() as Row[]

    return { items: rows.map((row) => toClient(row, req)), total: totalRow?.total ?? 0 }
  })

  // ---------- EGY REKORD ----------
  app.get(`${base}/:id`, { preHandler: guardFor('read') }, async (req) => {
    const { id } = idParamsSchema.parse(req.params)
    return toClient(loadOr404(id), req)
  })

  // ---------- LÉTREHOZÁS ----------
  app.post(base, { preHandler: guardFor('create') }, async (req, reply) => {
    const input = insertSchema.parse(req.body) as Row
    const now = nowIso()
    const row = serializeJsonFields(
      {
        ...input,
        id: typeof input.id === 'string' && input.id !== '' ? input.id : randomUUID(),
        createdAt: typeof input.createdAt === 'string' ? input.createdAt : now,
        updatedAt: now,
      },
      jsonFields,
    )

    const db = getDb()
    const actor = auditActorFrom(req)
    // A rekord és az audit-bejegyzés EGY tranzakcióban: ha az audit elszáll, a
    // rekord sem születik meg. A `getSqlite()` ugyanaz a kapcsolat, amin a
    // Drizzle-tranzakció fut — a better-sqlite3 szinkron, tehát az írás valóban
    // ugyanabba a tranzakcióba esik.
    withBusyRetry(() =>
      db.transaction((tx) => {
        // A horog a tranzakción BELÜL fut — a verziótörténet és a mutáció
        // vagy együtt ér célba, vagy együtt görged vissza (45. döntés).
        if (beforeCreate) beforeCreate(row, actor)
        tx.insert(table)
          .values(row as never)
          .run()
        recordAudit(
          {
            entityType: auditEntity,
            entityId: row.id as string,
            entityName: nameOf(row),
            action: 'create',
            actor,
          },
          getSqlite(),
        )
      }),
    )

    // Kiadás CSAK a sikeres commit után — visszagörgetett írásról nem szólunk.
    broadcast(resource, 'create', row.id as string)

    void reply.code(201)
    return toClient(row, req)
  })

  // ---------- MÓDOSÍTÁS (PATCH és PUT) ----------
  const handleUpdate = async (req: FastifyRequest): Promise<Row> => {
    const { id } = idParamsSchema.parse(req.params)
    const patch = updateSchema.parse(req.body) as Row

    const beforeRaw = loadOr404(id)

    // KÖTELEZŐ verzióellenőrzés. Hiányzó fejléc → 428, ütközés → 409 + a
    // szerver aktuális (redaktált) verziója a boríték `current` mezőjében.
    assertVersionMatches(req, beforeRaw, toClient(beforeRaw, req))

    const update = serializeJsonFields({ ...patch, updatedAt: nowIso() }, jsonFields)
    // Az azonosítót és a létrehozás idejét soha nem írjuk felül.
    delete update.id
    delete update.createdAt

    const db = getDb()
    const actor = auditActorFrom(req)
    const afterRaw = withBusyRetry(() =>
      db.transaction((tx) => {
        // A horog a tranzakción BELÜL fut — a verziótörténet és a mutáció
        // vagy együtt ér célba, vagy együtt görged vissza (45. döntés).
        if (beforeUpdate) beforeUpdate(beforeRaw, update, actor)
        tx.update(table)
          .set(update as never)
          .where(eq(idColumn, id))
          .run()
        const rows = tx.select().from(table).where(eq(idColumn, id)).all() as Row[]
        const updated = rows[0]
        if (!updated) throw new NotFoundError('A keresett elem nem található.')
        recordAudit(
          {
            entityType: auditEntity,
            entityId: id,
            entityName: nameOf(updated),
            action: 'update',
            // Üres változás-lista esetén a `recordAudit` szándékosan nem ír
            // sort — a v3 minden mentés-gombra naplózott, akkor is, ha semmi
            // nem változott.
            changes: diffChanges(auditEntity, beforeRaw, updated),
            actor,
          },
          getSqlite(),
        )
        return updated
      }),
    )

    broadcast(resource, 'update', id)
    return toClient(afterRaw, req)
  }

  app.patch(`${base}/:id`, { preHandler: guardFor('update') }, handleUpdate)
  app.put(`${base}/:id`, { preHandler: guardFor('update') }, handleUpdate)

  // ---------- TÖRLÉS ----------
  app.delete(`${base}/:id`, { preHandler: guardFor('delete') }, async (req, reply) => {
    const { id } = idParamsSchema.parse(req.params)

    // Törlés-előtti horog: a sor ismeretében tud EMBERI mondatot adni arra,
    // amit az adatbázis amúgy nyers idegenkulcs-hibával utasítana el. A hiányzó
    // sorral nem foglalkozunk: a `moveToTrash` ad rá 404-et.
    if (beforeDelete) {
      const elotte = getDb().select().from(table).where(eq(idColumn, id)).all() as Row[]
      if (elotte[0]) beforeDelete(elotte[0], auditActorFrom(req))
    }

    // Puha törlés: a `moveToTrash` egyetlen tranzakcióban másolja a lomtárba,
    // törli az eredetit és írja az audit-sort — 404-et is ő ad, ha nincs ilyen.
    withBusyRetry(() =>
      moveToTrash({ entityType: auditEntity, entityId: id, actor: auditActorFrom(req) }),
    )

    broadcast(resource, 'delete', id)
    return reply.code(204).send()
  })
}
