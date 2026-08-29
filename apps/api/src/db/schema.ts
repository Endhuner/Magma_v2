/**
 * ProduktívPro v4 — adatbázis-séma (VÁZ-szelet).
 *
 * SZABÁLY: ez az EGYETLEN kézzel karbantartott séma-forrás. A Zod-sémák és a
 * TS-típusok ebből generálódnak a `packages/contracts` csomagba
 * (`npm run contracts`); a `packages/shared` entitás-típusai megszűnnek.
 *
 * SZABÁLY: ez a fájl SOSEM importálhat a `@produktivpro/contracts`-ból — a
 * generált csomag importál INNEN, tehát a másik irány kört zárna.
 *
 * Konvenciók:
 *  - az azonosítók UUID-k (`TEXT`),
 *  - az időbélyegek ISO-stringek (`TEXT`), a dátum-only mezők `YYYY-MM-DD`,
 *  - a JSON-mezők szerializált `TEXT`-ként élnek, a service-réteg bontja ki,
 *  - a logikai értékek `integer({ mode: 'boolean' })`.
 *
 * Ez a szelet a vázat és a jelenlétet fedi le (a 6. feladat tartalma); a
 * törzsadat-, termelési, dokumentum- és sablon-táblák egy későbbi tervben
 * ugyanebbe a fájlba kerülnek (ld. 00-dontesek.md 37. döntése). Az alábbi
 * értékkészlet-konstansok (AUDIT_ENTITY_TYPES stb.) viszont MÁR a teljes,
 * végleges készletet tartalmazzák — ez nem tábla, nyugodtan lehet teljes,
 * és így elkerüli, hogy a séma, a generált contracts és a 2. tervben érkező
 * `auditLabels.ts` háromfelé csússzon.
 */
import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

/** Közös időbélyeg-alapérték: ISO-8601 UTC, ezredmásodperccel. */
const nowDefault = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`

/** Jogosultsági osztályok. */
export const USER_ROLES = ['admin', 'operator', 'viewer'] as const

/**
 * Az audit- és lomtár-bejegyzések entitás-készlete.
 *
 * SZABÁLY: EGYETLEN halmaz (a v3-ban a DB-hint, a TS-union és a shared-készlet
 * három különböző halmaz volt). Új tábla felvételekor ide is fel kell venni,
 * különben a Zod-validáció 400-zal utasítja el a naplózást.
 *
 * A készlet a TELJES (29 táblás) sémára készült, holott ebben a fájlban most
 * még csak hét tábla él — ld. a fájl fejlécének megjegyzését.
 */
export const AUDIT_ENTITY_TYPES = [
  'user',
  'customer',
  'product',
  'order',
  'machine',
  'material',
  'tool',
  'shift',
  'defect',
  'inventory',
  'inventoryTransaction',
  'deliveryNote',
  'documentTemplate',
  'templateBinding',
  'maintenance',
  'quote',
  'priceList',
  'attendancePunch',
  'leaveRequest',
  'appSetting',
  'trash',
  'message',
  'productDatasheet',
  'filledForm',
] as const

/** Auditált műveletek. */
export const AUDIT_ACTIONS = [
  'create',
  'update',
  'delete',
  'restore',
  'status',
  'login',
  'punchIn',
  'punchOut',
  'bulkImport',
  'bulkDelete',
] as const

/** Szerver-oldali sorszám-kiosztás fajtái (ld. terv 2.2.5). */
export const DOCUMENT_SEQUENCE_KINDS = ['delivery', 'cmr'] as const

/** Jelenléti sáv forrása. A `kiosk-offline` az offline sorból visszajátszott sáv. */
export const PUNCH_SOURCES = ['kiosk', 'kiosk-offline', 'manual', 'import'] as const

/** Szabadság-kérelem állapotai. */
export const LEAVE_STATUSES = ['pending', 'approved', 'rejected'] as const

// ---------------------------------------------------------------------------
// users — a jelenlét, az audit és az auth is ide köt. A v3 `employees` táblája
// törölve: 0 sor volt, és maga a spec jelölte "HASZNÁLATON KÍVÜL"-nek.
// ---------------------------------------------------------------------------
export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().default(''),
    role: text('role', { enum: USER_ROLES }).notNull().default('operator'),
    notes: text('notes').notNull().default(''),
    /** bcrypt-hash. NULL = még nincs PIN, tehát nem tud belépni. */
    pinHash: text('pin_hash'),
    /** Tiltás törlés helyett — így az audit-napló neve rekonstruálható marad. */
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    lastLoginAt: text('last_login_at'),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    index('users_active_idx').on(t.active),
    index('users_role_idx').on(t.role),
  ]
)

// ---------------------------------------------------------------------------
// audit_log — KIZÁRÓLAG a backend ír ide (ld. terv 2.2.6). A magyar mező- és
// entitáscímkék a szerveren élnek, ezért a v3 `entity_label` oszlopa megszűnt:
// ugyanazt a címkét két helyen tárolni garantált divergencia.
// ---------------------------------------------------------------------------
export const auditLog = sqliteTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    entityType: text('entity_type', { enum: AUDIT_ENTITY_TYPES }).notNull(),
    entityId: text('entity_id').notNull(),
    /** A rekord olvasható neve a művelet pillanatában. */
    entityName: text('entity_name').notNull().default(''),
    action: text('action', { enum: AUDIT_ACTIONS }).notNull(),
    /** JSON: AuditFieldChange[] — mezőnként régi/új érték. */
    changes: text('changes'),
    notes: text('notes'),
    /** A felhasználó törlésekor NULL-ra vált; a `user_name` marad a nyom. */
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    userName: text('user_name').notNull().default(''),
    /** A kérés azonosítója — így a naplósor és a hibaboríték összeköthető. */
    requestId: text('request_id'),
    createdAt: text('created_at').notNull().default(nowDefault),
  },
  (t) => [
    index('audit_entity_idx').on(t.entityType, t.entityId),
    index('audit_created_idx').on(t.createdAt),
    index('audit_user_idx').on(t.userId),
  ]
)

// ---------------------------------------------------------------------------
// trash — soft delete. A törölt rekord TELJES payloadja ide kerül, hogy a
// TRASH_RETENTION_DAYS ablakban visszaállítható legyen.
// ---------------------------------------------------------------------------
export const trash = sqliteTable(
  'trash',
  {
    id: text('id').primaryKey(),
    entityType: text('entity_type', { enum: AUDIT_ENTITY_TYPES }).notNull(),
    entityId: text('entity_id').notNull(),
    entityName: text('entity_name').notNull().default(''),
    /** JSON: a törölt sor teljes tartalma, ahogy a DB-ben állt. */
    payload: text('payload').notNull(),
    deletedBy: text('deleted_by').references(() => users.id, { onDelete: 'set null' }),
    deletedByName: text('deleted_by_name').notNull().default(''),
    deletedAt: text('deleted_at').notNull().default(nowDefault),
  },
  (t) => [
    index('trash_deleted_at_idx').on(t.deletedAt),
    index('trash_entity_idx').on(t.entityType, t.entityId),
  ]
)

// ---------------------------------------------------------------------------
// app_settings — alkalmazás-szintű kulcs-érték tár (pl. `attendance-settings`,
// `work-calendar`). Mindenki ugyanazt látja; UI-preferencia SOHA nem kerül ide.
// ---------------------------------------------------------------------------
export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  /** JSON-szerializált érték. */
  value: text('value').notNull().default('{}'),
  updatedAt: text('updated_at').notNull().default(nowDefault),
})

// ---------------------------------------------------------------------------
// document_sequences — szerver-oldali sorszám-foglalás (ld. terv 2.2.5).
// A v3-ban a kliens számolta a maximumból, ezért két gép egyidejű exportja
// ugyanazt a SZL####/CMR#### számot adta. A kiosztás mostantól tranzakcióban megy.
// ---------------------------------------------------------------------------
export const documentSequences = sqliteTable('document_sequences', {
  kind: text('kind', { enum: DOCUMENT_SEQUENCE_KINDS }).primaryKey(),
  /** A KÖVETKEZŐ kiosztandó sorszám. */
  next: integer('next').notNull().default(1),
  updatedAt: text('updated_at').notNull().default(nowDefault),
})

// ---------------------------------------------------------------------------
// attendance_punches — sávos jelenlét-modell (ld. terv 5.2).
// A `work_date` a BELÉPÉS napja; az `out_at` átnyúlhat a következő napra, és a
// sáv EGÉSZBEN a `work_date` napjához tartozik (az éjszakai műszak nem hasad).
// ---------------------------------------------------------------------------
export const attendancePunches = sqliteTable(
  'attendance_punches',
  {
    id: text('id').primaryKey(),
    employeeId: text('employee_id')
      .notNull()
      .references(() => users.id),
    /** YYYY-MM-DD — a belépés napja. */
    workDate: text('work_date').notNull(),
    /** ISO, UTC, ms. */
    inAt: text('in_at').notNull(),
    /** NULL = még bent. */
    outAt: text('out_at'),
    source: text('source', { enum: PUNCH_SOURCES }).notNull().default('kiosk'),
    note: text('note').notNull().default(''),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    index('attendance_emp_date_idx').on(t.employeeId, t.workDate),
    index('attendance_work_date_idx').on(t.workDate),
    /**
     * SZABÁLY: dolgozónként legfeljebb EGY nyitott sáv — adatbázis-szinten,
     * nem alkalmazás-szinten. Ez zárja ki a TIR duplán-belépés hibáját.
     * A WHERE-ben szándékosan nyers, minősítés nélküli oszlopnév áll: a SQLite
     * a részleges index feltételében nem fogad el `tábla.oszlop` alakot.
     */
    uniqueIndex('attendance_one_open_idx')
      .on(t.employeeId)
      .where(sql`out_at IS NULL`),
    /** Nyitott sáv megengedett, de lezárt sáv nem végződhet a kezdete előtt. */
    check('attendance_out_after_in', sql`out_at IS NULL OR out_at > in_at`),
  ]
)

// ---------------------------------------------------------------------------
// leave_requests — szabadság-kérelmek (pending / approved / rejected).
// ---------------------------------------------------------------------------
export const leaveRequests = sqliteTable(
  'leave_requests',
  {
    id: text('id').primaryKey(),
    employeeId: text('employee_id')
      .notNull()
      .references(() => users.id),
    /** YYYY-MM-DD, beleértve. */
    fromDate: text('from_date').notNull(),
    /** YYYY-MM-DD, beleértve. */
    toDate: text('to_date').notNull(),
    note: text('note').notNull().default(''),
    status: text('status', { enum: LEAVE_STATUSES }).notNull().default('pending'),
    requestedAt: text('requested_at').notNull().default(nowDefault),
    /** NULL, amíg függő. */
    decidedAt: text('decided_at'),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    index('leave_employee_idx').on(t.employeeId),
    index('leave_status_idx').on(t.status),
    index('leave_range_idx').on(t.fromDate, t.toDate),
    /** Fordított intervallum sosem kerülhet be. */
    check('leave_range_check', sql`to_date >= from_date`),
  ]
)

/**
 * A generált szerződés-csomag név-térképe.
 *
 * Kulcs: a tábla export-neve ebben a fájlban. Érték: a generált TS-típus neve.
 * Szándékosan kézi lista: a gépi többesszám-egyesszám találgatás
 * (`attendancePunches` → `AttendancePunche`) rosszabb, mint egy soros felvétel.
 * Új tábla CONTRACT_NAMES-bejegyzés nélkül → a generátor hibával áll meg.
 */
export const CONTRACT_NAMES = {
  users: 'User',
  auditLog: 'AuditEntry',
  trash: 'TrashEntry',
  appSettings: 'AppSetting',
  documentSequences: 'DocumentSequence',
  attendancePunches: 'AttendancePunch',
  leaveRequests: 'LeaveRequest',
} as const
