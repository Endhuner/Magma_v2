/**
 * Lomtár — soft delete `TRASH_RETENTION_DAYS` napos visszaállítási ablakkal.
 *
 * SZABÁLY: a törlés és a lomtárba tétel EGY tranzakcióban megy, az audit-írással
 * együtt. Vagy mindhárom megtörténik, vagy egyik sem — a v3-ban a rekord
 * eltűnhetett úgy, hogy a lomtár-másolat elmaradt.
 *
 * SZABÁLY: a tábla- és oszlopneveket a `registerTrashable` regisztrálja, KÓDBÓL.
 * Felhasználói bemenet sosem kerül SQL-be interpolálva — a regisztráció
 * ráadásul azonosító-mintára ellenőriz, hogy ez később se csússzon el.
 */
import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import type { Logger } from 'pino'
import { config } from '../config.js'
import { getSqlite } from '../db/connection.js'
import { ConflictError, IntegrityError, InternalError, NotFoundError } from './errors.js'
import { type AuditActor, recordAudit, systemActor } from './auditService.js'
import { type AuditEntityType, entityLabelFor } from './auditLabels.js'

/** Egy lomtárazható entitás tábla-leírója. */
export interface TrashableSpec {
  /** A tábla neve (snake_case). */
  table: string
  /** Az olvasható nevet adó oszlop — ez kerül a `trash.entity_name`-be. */
  nameColumn: string
  /**
   * A visszaállítás UTÁN, UGYANABBAN a tranzakcióban fut, a visszaírt sorral.
   * Dobása mindent visszagörget (a sor a lomtárban marad).
   *
   * MIÉRT KELL (biztonsági felmérés, keszlet-pénz F2): a `restoreFromTrash`
   * oszlopról oszlopra ír vissza, mellékhatás nélkül — a TÖRLÉS viszont
   * mellékhatásos volt (a `deleteShift`/`deleteDefect` fordított készlet-
   * mozgást könyvelt). Az aszimmetria miatt a törlés/visszaállítás kör
   * korlátlanul tüntetett el (műszak) és teremtett (selejt) készletet. Az
   * entitás itt adhatja vissza a saját mellékhatását.
   */
  afterRestore?: (row: Record<string, unknown>, actor: AuditActor) => void
  /**
   * A lomtárba tétel UTÁN, UGYANABBAN a tranzakcióban fut, a törölt sorral.
   * A `deliveryNote` ezzel tartja a CMR–SZL pár „vagy mindkettő, vagy egyik
   * sem" szabályát (bizonylat F3): a törlés eddig lógó hivatkozású félpárt
   * hagyott, mert az invariánst csak a kiállítás-service tartotta.
   */
  afterTrash?: (row: Record<string, unknown>, actor: AuditActor) => void
}

/**
 * Horgok utólagos hozzáadása egy MÁR regisztrált entitáshoz. A CRUD-gyár
 * regisztrálja a tábla- és oszlopnevet (egy hely, elgépelhetetlenül); az
 * entitás-specifikus mellékhatást a saját route-modulja teszi hozzá.
 */
export function registerTrashHooks(
  entityType: AuditEntityType,
  hooks: Pick<TrashableSpec, 'afterRestore' | 'afterTrash'>,
): void {
  REGISTRY.set(entityType, { ...requireSpec(entityType), ...hooks })
}

const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_]*$/
const REGISTRY = new Map<AuditEntityType, TrashableSpec>()

/** Amit a better-sqlite3 kötött paraméterként elfogad. */
type SqlParam = string | number | bigint | Buffer | Uint8Array | null

/**
 * Egy entitás lomtárazhatóvá tétele. Az adatréteg-modulok hívják betöltéskor:
 *
 *   registerTrashable('order', { table: 'orders', nameColumn: 'order_number' })
 */
export function registerTrashable(entityType: AuditEntityType, spec: TrashableSpec): void {
  if (!SAFE_IDENTIFIER.test(spec.table) || !SAFE_IDENTIFIER.test(spec.nameColumn)) {
    throw new InternalError('Érvénytelen tábla- vagy oszlopnév a lomtár-regisztrációban.', {
      context: { entityType, spec },
    })
  }
  REGISTRY.set(entityType, spec)
}

/** A regisztrált leíró, vagy `undefined`. Teszteknek és a route-oknak. */
export function trashableSpec(entityType: AuditEntityType): TrashableSpec | undefined {
  return REGISTRY.get(entityType)
}

/** CSAK teszthez: a regisztráció ürítése. */
export function resetTrashRegistry(): void {
  REGISTRY.clear()
}

/** A lomtár-lista egy sora — a `payload` SZÁNDÉKOSAN nincs benne. */
export interface TrashListItem {
  id: string
  entityType: AuditEntityType
  entityLabel: string
  entityId: string
  entityName: string
  deletedBy: string | null
  deletedByName: string
  deletedAt: string
}

interface TrashRow {
  id: string
  entity_type: AuditEntityType
  entity_id: string
  entity_name: string
  payload: string
  deleted_by: string | null
  deleted_by_name: string
  deleted_at: string
}

function toListItem(row: Omit<TrashRow, 'payload'>): TrashListItem {
  return {
    id: row.id,
    entityType: row.entity_type,
    entityLabel: entityLabelFor(row.entity_type),
    entityId: row.entity_id,
    entityName: row.entity_name,
    deletedBy: row.deleted_by,
    deletedByName: row.deleted_by_name,
    deletedAt: row.deleted_at,
  }
}

function requireSpec(entityType: AuditEntityType): TrashableSpec {
  const spec = REGISTRY.get(entityType)
  if (!spec) {
    throw new InternalError('Ez az elemtípus nem lomtárazható.', { context: { entityType } })
  }
  return spec
}

export interface MoveToTrashInput {
  entityType: AuditEntityType
  entityId: string
  actor: AuditActor
  /** Az audit-bejegyzés megjegyzése (pl. „csoportos törlés"). */
  notes?: string
}

/**
 * Soft delete: a sor átkerül a lomtárba, az eredeti táblából törlődik, és
 * mindkettő az audit-bejegyzéssel EGY tranzakcióban történik.
 */
export function moveToTrash(
  input: MoveToTrashInput,
  sqlite: Database.Database = getSqlite(),
): TrashListItem {
  const spec = requireSpec(input.entityType)

  const run = sqlite.transaction((): TrashListItem => {
    const row = sqlite
      .prepare(`SELECT * FROM ${spec.table} WHERE id = ?`)
      .get(input.entityId) as Record<string, unknown> | undefined
    if (row === undefined) {
      throw new NotFoundError('A törlendő elem nem található — lehet, hogy valaki már törölte.')
    }

    const entityName = String(row[spec.nameColumn] ?? '')
    const trashRow: Omit<TrashRow, 'payload'> = {
      id: randomUUID(),
      entity_type: input.entityType,
      entity_id: input.entityId,
      entity_name: entityName,
      deleted_by: input.actor.userId,
      deleted_by_name: input.actor.userName,
      deleted_at: new Date().toISOString(),
    }

    sqlite
      .prepare(
        `INSERT INTO trash (id, entity_type, entity_id, entity_name, payload,
                            deleted_by, deleted_by_name, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        trashRow.id,
        trashRow.entity_type,
        trashRow.entity_id,
        trashRow.entity_name,
        JSON.stringify(row),
        trashRow.deleted_by,
        trashRow.deleted_by_name,
        trashRow.deleted_at,
      )

    sqlite.prepare(`DELETE FROM ${spec.table} WHERE id = ?`).run(input.entityId)

    // Entitás-horog a tranzakción BELÜL (ld. a TrashableSpec.afterTrash-t).
    if (spec.afterTrash) spec.afterTrash(row, input.actor)

    recordAudit(
      {
        entityType: input.entityType,
        entityId: input.entityId,
        entityName,
        action: 'delete',
        notes: input.notes ?? 'Lomtárba helyezve.',
        actor: input.actor,
      },
      sqlite,
    )

    return toListItem(trashRow)
  })

  return run.immediate()
}

export interface ListTrashOptions {
  entityType?: AuditEntityType
  limit?: number
  offset?: number
}

/** Lapozott lomtár-lista. A `payload` sosem megy ki — csak visszaálláskor kell. */
export function listTrash(
  opts: ListTrashOptions = {},
  sqlite: Database.Database = getSqlite(),
): { items: TrashListItem[]; total: number } {
  const limit = opts.limit ?? 100
  const offset = opts.offset ?? 0
  const where = opts.entityType ? 'WHERE entity_type = ?' : ''
  const params = opts.entityType ? [opts.entityType] : []

  const rows = sqlite
    .prepare(
      `SELECT id, entity_type, entity_id, entity_name, deleted_by, deleted_by_name, deleted_at
         FROM trash ${where}
        ORDER BY deleted_at DESC
        LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as Array<Omit<TrashRow, 'payload'>>

  const totalRow = sqlite
    .prepare(`SELECT COUNT(*) AS n FROM trash ${where}`)
    .get(...params) as { n: number }

  return { items: rows.map(toListItem), total: totalRow.n }
}

export type RestoreResult =
  | { ok: true; item: TrashListItem }
  | { ok: false; reason: 'not-found' | 'unknown-type' | 'conflict' }

/**
 * Visszaállítás a lomtárból. A payload oszlopról oszlopra megy vissza az
 * eredeti táblába, ugyanazzal az id-vel.
 *
 * `conflict`, ha az eredeti azonosító időközben ÚJRA létezik — ilyenkor a
 * visszaállítás felülírná valaki más munkáját, ezért inkább elutasítjuk.
 */
export function restoreFromTrash(
  trashId: string,
  actor: AuditActor,
  sqlite: Database.Database = getSqlite(),
): RestoreResult {
  const run = sqlite.transaction((): RestoreResult => {
    const row = sqlite.prepare(`SELECT * FROM trash WHERE id = ?`).get(trashId) as
      | TrashRow
      | undefined
    if (row === undefined) return { ok: false, reason: 'not-found' }

    const spec = REGISTRY.get(row.entity_type)
    if (!spec) return { ok: false, reason: 'unknown-type' }

    let payload: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(row.payload)
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('a payload nem objektum')
      }
      payload = parsed as Record<string, unknown>
    } catch (err) {
      throw new IntegrityError(
        'A lomtárban tárolt adat sérült, ezért nem állítható vissza. Szólj a rendszergazdának.',
        { context: { trashId, entityType: row.entity_type }, cause: err },
      )
    }

    const columns = Object.keys(payload).filter((c) => SAFE_IDENTIFIER.test(c))
    if (columns.length === 0) {
      throw new IntegrityError('A lomtárban tárolt adat üres, ezért nem állítható vissza.', {
        context: { trashId, entityType: row.entity_type },
      })
    }

    // Ütközés-ellenőrzés MINDEN írás előtt: így a `conflict` ág üres
    // tranzakcióval zár, nem félkész állapotot commitol.
    const exists = sqlite
      .prepare(`SELECT 1 FROM ${spec.table} WHERE id = ?`)
      .get(row.entity_id) as unknown
    if (exists !== undefined) return { ok: false, reason: 'conflict' }

    // A többi egyediségi ütközést (pl. rajzszám) az adatbázis dobja; a
    // setErrorHandler abból is 409-et képez, csak nem ezen az ágon.
    sqlite
      .prepare(
        `INSERT INTO ${spec.table} (${columns.join(', ')})
         VALUES (${columns.map(() => '?').join(', ')})`,
      )
      .run(...columns.map((c) => payload[c] as SqlParam))

    sqlite.prepare(`DELETE FROM trash WHERE id = ?`).run(trashId)

    // Entitás-horog a tranzakción BELÜL: a visszaállítás a törlés MELLÉKHATÁSÁT
    // is visszafordítja (ld. a TrashableSpec.afterRestore indoklását).
    //
    // MIÉRT A BURKOLÁS (a készlet>=0 invariáns és a visszaállítás-könyvelés
    // egymásra hatása, mérve): a horog készletet könyvel, a `bookInventory`
    // pedig a >= 0 invariánsra VALIDATION-t dob. A kettő együtt olyan sort
    // ragasztott a lomtárba, ami magától nem szabadult ki: a selejt törlése
    // készletet TEREMT (mindig sikerül), azt kiszállítják, és onnantól a
    // fordított mozgás nem fér el — a felhasználó pedig nyers mezőhibát kapott
    // („Legfeljebb N db vonható le."), ami nem mondta meg, MIÉRT és mit tegyen.
    // NEM vágunk 0-ra: az némán szétvinné a készletet és a naplót — pont az a
    // hibaosztály, amit a felmérés végig üldözött. Helyette 409 a KIÚTTAL,
    // mert a sor visszaállítható, amint a fedezet megvan.
    //
    // A KÓD-alapú felismerés SZÁNDÉKOS az `instanceof` helyett: a teljes
    // tesztcsomagban a hiba egy MÁSIK modulpéldányból jött, ezért az
    // `err instanceof ValidationError` hamis lett, és a nyers 400 ment ki
    // (a csomag ezen bukott, míg a fájl önmagában zöld volt).
    if (spec.afterRestore) {
      try {
        spec.afterRestore(payload, actor)
      } catch (err) {
        const kod = (err as { code?: unknown } | null)?.code
        if (kod === 'VALIDATION') {
          const reszletek = err instanceof Error ? err.message : ''
          throw new ConflictError(
            'A visszaállítás készletmozgással jár, és ehhez most nincs elég fedezet a polcon. ' +
              'Előbb vezess be készletet (raktári bevét vagy műszak rögzítése), utána a lomtárból ' +
              `visszaállítható. Részletek: ${reszletek}`,
            { context: { trashId, entityType: row.entity_type }, cause: err },
          )
        }
        throw err
      }
    }

    recordAudit(
      {
        entityType: row.entity_type,
        entityId: row.entity_id,
        entityName: row.entity_name,
        action: 'restore',
        notes: 'Visszaállítva a lomtárból.',
        actor,
      },
      sqlite,
    )

    return { ok: true, item: toListItem(row) }
  })

  return run.immediate()
}

/**
 * Egy lomtár-elem végleges törlése. `false`, ha nem volt ilyen elem.
 * Az audit-bejegyzés a `trash` entitásra megy — az eredeti rekord törlését már
 * a `moveToTrash` naplózta, ez a nyom véglegesítése.
 */
export function purgeTrashItem(
  trashId: string,
  actor: AuditActor,
  sqlite: Database.Database = getSqlite(),
): boolean {
  const run = sqlite.transaction((): boolean => {
    const row = sqlite.prepare(`SELECT * FROM trash WHERE id = ?`).get(trashId) as
      | TrashRow
      | undefined
    if (row === undefined) return false

    sqlite.prepare(`DELETE FROM trash WHERE id = ?`).run(trashId)

    recordAudit(
      {
        entityType: 'trash',
        entityId: trashId,
        entityName: `${entityLabelFor(row.entity_type)} — ${row.entity_name}`,
        action: 'delete',
        notes: 'Véglegesen törölve a lomtárból.',
        actor,
      },
      sqlite,
    )
    return true
  })

  return run.immediate()
}

/**
 * A megőrzési ablaknál régebbi elemek végleges törlése. A törölt sorok számát
 * adja vissza; 0-nál nem születik audit-bejegyzés (nem esemény).
 */
export function purgeExpiredTrash(
  retentionDays: number = config.trashRetentionDays,
  actor: AuditActor = systemActor(),
  sqlite: Database.Database = getSqlite(),
): number {
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000).toISOString()

  const run = sqlite.transaction((): number => {
    const { changes } = sqlite.prepare(`DELETE FROM trash WHERE deleted_at < ?`).run(cutoff)
    if (changes > 0) {
      recordAudit(
        {
          entityType: 'trash',
          entityId: 'expired',
          entityName: `${changes} rekord`,
          action: 'delete',
          notes: `A ${retentionDays} napnál régebbi lomtár-elemek végleges törlése.`,
          actor,
        },
        sqlite,
      )
    }
    return changes
  })

  return run.immediate()
}

/** 24 óra ezredmásodpercben. */
const NAPI_MS = 86_400_000

/**
 * Napi lomtár-ürítés. Induláskor egyszer lefut, utána naponta.
 *
 * A naplósor MINDEN futásnál kimegy — a „0 rekord" sor bizonyítja, hogy a
 * feladat él. A v3-ban nem volt ürítés egyáltalán, tehát a 30 napos ígéret
 * csak a dokumentációban létezett.
 *
 * ponytail: `setInterval`, nem cron — napi egyszeri, pontos időzítést nem
 * igénylő feladat. Ha valaha órára pontos ütemezés kell (mint a mentésnél),
 * a `BACKUP_CRON` ütemezője átvehető ide is.
 */
export function startTrashCleanup(
  log: Logger,
  sqlite: Database.Database = getSqlite(),
): NodeJS.Timeout {
  const days = config.trashRetentionDays

  const futas = (): void => {
    try {
      const n = purgeExpiredTrash(days, systemActor(), sqlite)
      log.info(`[trash] ${n} rekord véglegesen törölve (>${days} nap)`)
    } catch (err) {
      // Nem állítjuk meg az ütemezést: holnap újra próbálja. De HANGOS.
      log.error({ err }, '[trash] a lomtár-ürítés nem sikerült')
    }
  }

  futas()
  const timer = setInterval(futas, NAPI_MS)
  timer.unref()
  return timer
}
