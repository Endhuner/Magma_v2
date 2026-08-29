/**
 * Audit-írás — az EGYETLEN hely, ahonnan `audit_log` sor születik.
 *
 * KEMÉNY INVARIÁNS (futtatási terv, „néma elnyelés" osztály):
 * **ha nem tudunk auditálni, adatot sem írunk.** A v3.5.1-ben az audit-hiba
 * `console.error` volt a sikeres 201 mellett — a módosítás megtörtént, a nyoma
 * nem. Itt a `recordAudit` DOB, és mivel a hívó ugyanabban a better-sqlite3
 * tranzakcióban futtatja a mutációval, a dobás visszagörgeti a fő műveletet is.
 *
 * SZABÁLY: szinkron. A better-sqlite3 szinkron, tehát nincs mit `await`-elni,
 * és egy `async` audit-írás kicsúszna a hívó tranzakciójából — pontosan azt a
 * hibát hozná vissza, amit ez a fájl megszüntet.
 *
 * SZABÁLY: a kliens SOHA nem ír auditot. Nincs `POST /api/v1/audit-log`.
 *
 * Használat a mutáló adatrétegben:
 *
 *   const tx = sqlite.transaction(() => {
 *     db.update(orders).set(patch).where(eq(orders.id, id)).run()
 *     recordAudit({ entityType: 'order', entityId: id, entityName: o.orderNumber,
 *                   action: 'update', changes: diffChanges('order', before, after),
 *                   actor: auditActorFrom(req) }, sqlite)
 *   })
 *   tx.immediate()
 */
import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { config } from '../config.js'
import { getSqlite } from '../db/connection.js'
import { InternalError, UnavailableError, classifySqliteError } from './errors.js'
import { getRequestId } from './requestContext.js'
import {
  type AuditAction,
  type AuditEntityType,
  displayValue,
  fieldLabelFor,
} from './auditLabels.js'

/**
 * Egy mező változása — MÁR MEGCÍMKÉZVE ÉS MEGJELENÍTHETŐ ALAKBAN.
 *
 * A `label`, `before` és `after` szöveget a szerver rendereli az írás
 * pillanatában (ld. auditLabels.ts). Így a napló minden gépen, minden
 * kliensverzióval ugyanaz — és a régi bejegyzés akkor sem változik meg
 * visszamenőleg, ha egy mezőt később átnevezünk.
 */
export interface AuditFieldChange {
  field: string
  label: string
  before: string
  after: string
}

/** Ki végezte a műveletet. A háttérfeladatoké a `systemActor()`. */
export interface AuditActor {
  /** A `users.id`, vagy `null` (háttérfeladat, migráció, seed). */
  userId: string | null
  /** Olvasható név — a felhasználó törlése után is ez marad a nyom. */
  userName: string
  /** A kérés azonosítója; így a naplósor és a hibaboríték összeköthető. */
  requestId: string | null
}

export interface RecordAuditInput {
  entityType: AuditEntityType
  entityId: string
  /** A rekord olvasható neve a művelet pillanatában. */
  entityName?: string
  action: AuditAction
  /** Csak `update`-nél kötelező tartalmas: üres lista → nem születik bejegyzés. */
  changes?: readonly AuditFieldChange[]
  notes?: string
  actor: AuditActor
}

const INSERT_SQL = `
  INSERT INTO audit_log
    (id, entity_type, entity_id, entity_name, action, changes, notes,
     user_id, user_name, request_id, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`

/**
 * Audit-bejegyzés írása. Visszaadja az új sor azonosítóját, vagy `null`, ha a
 * bejegyzés szándékosan elmaradt (üres `update`).
 *
 * A `sqlite` paraméter explicit, hogy a hívó a SAJÁT tranzakciójának
 * kapcsolatát adhassa át — enélkül az invariáns nem kikényszeríthető, és a
 * tesztelhetőség is elveszne.
 */
export function recordAudit(
  input: RecordAuditInput,
  sqlite: Database.Database = getSqlite(),
): string | null {
  // Üres módosítás nem esemény. A v3-ban minden mentés-gomb írt egy sort, akkor
  // is, ha a felhasználó semmit nem változtatott — a napló olvashatatlan lett.
  if (input.action === 'update' && (input.changes === undefined || input.changes.length === 0)) {
    return null
  }

  const id = randomUUID()
  try {
    sqlite
      .prepare(INSERT_SQL)
      .run(
        id,
        input.entityType,
        input.entityId,
        input.entityName ?? '',
        input.action,
        input.changes && input.changes.length > 0 ? JSON.stringify(input.changes) : null,
        input.notes ?? null,
        input.actor.userId,
        input.actor.userName,
        input.actor.requestId,
        new Date().toISOString(),
      )
  } catch (err) {
    const classified = classifySqliteError(err)
    // A foglalt/nem írható adatbázis átmeneti: a kliensnek érdemes újrapróbálnia.
    if (classified instanceof UnavailableError) throw classified
    throw new InternalError(
      'A művelet naplózása nem sikerült, ezért a változtatás sem került mentésre. Próbáld újra.',
      {
        context: {
          entityType: input.entityType,
          entityId: input.entityId,
          action: input.action,
          sqlite: classified?.context,
        },
        cause: err,
      },
    )
  }
  return id
}

/** Háttérfeladatok (lomtár-ürítés, migráció, seed) szerzője. */
export function systemActor(requestId: string | null = null): AuditActor {
  return { userId: null, userName: config.defaultAuditUser, requestId }
}

/**
 * A kérésből kiolvasott szerző. Bejelentkezett felhasználó nélkül (pl. kioszk)
 * a `DEFAULT_AUDIT_USER` a név — üres szerző SOHA nem kerül a naplóba.
 */
export function auditActorFrom(req: FastifyRequest): AuditActor {
  const user = (req as FastifyRequest & { user?: { id?: string; name?: string } }).user
  return {
    userId: user?.id ?? null,
    userName: user?.name ?? config.defaultAuditUser,
    requestId: getRequestId(req),
  }
}

/** Két érték egyenlő-e a felhasználó szemével nézve (szám ↔ szöveg elnézőn). */
function isEqualValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || a === undefined) return b === null || b === undefined
  if (b === null || b === undefined) return false
  if (typeof a !== typeof b) {
    if (
      (typeof a === 'number' && typeof b === 'string') ||
      (typeof a === 'string' && typeof b === 'number')
    ) {
      return String(a) === String(b)
    }
    return false
  }
  if (typeof a === 'object') {
    try {
      return JSON.stringify(a) === JSON.stringify(b)
    } catch {
      // ponytail: szándékos — körkörös objektumot inkább változásnak vesszük.
      return false
    }
  }
  return false
}

/** A diffből alapból kihagyott, zajos mezők. */
const DEFAULT_IGNORED_FIELDS = ['id', 'createdAt', 'updatedAt'] as const

/**
 * Mező-szintű eltérések, magyar címkével és megjelenítendő szöveggel.
 * Csak a legfelső szintű kulcsokat hasonlítja — az almezők JSON-szinten.
 */
export function diffChanges(
  entityType: AuditEntityType,
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  ignore: readonly string[] = DEFAULT_IGNORED_FIELDS,
): AuditFieldChange[] {
  const a = before ?? {}
  const b = after ?? {}
  const out: AuditFieldChange[] = []
  for (const field of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (ignore.includes(field)) continue
    if (isEqualValue(a[field], b[field])) continue
    out.push({
      field,
      label: fieldLabelFor(entityType, field),
      before: displayValue(a[field]),
      after: displayValue(b[field]),
    })
  }
  return out
}
