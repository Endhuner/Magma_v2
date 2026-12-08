/**
 * ProduktívPro v4 — adatbázis-séma (TELJES).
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
 * A fájl első fele (users … leave_requests) a váz-szelet (az 1. terv 6.
 * feladata), változatlanul; a második fele a törzsadat-, termelési,
 * dokumentum- és sablon-táblák (ld. 00-dontesek.md 37. döntése).
 */
import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

/** Közös időbélyeg-alapérték: ISO-8601 UTC, ezredmásodperccel. */
const nowDefault = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`

/** Jogosultsági osztályok. */
export const USER_ROLES = ['admin', 'operator', 'viewer'] as const

/**
 * Felhasználónkénti MEGJELENÉS (0013).
 *
 *   'v4' — a mostani kinézet (ALAPÉRTELMEZETT),
 *   'v3' — a v3 alap-témája.
 *
 * A v3-ban ez a `skin` oszlop volt négy értékkel, és ott az ÜRES sztring
 * jelentette az alapot — a kódból nem derült ki, melyik az. Itt mind a kettőnek
 * NEVE van, hogy ne kelljen kitalálni.
 *
 * Ez KIZÁRÓLAG megjelenés: nem jogosultság, nem hatókör, és nem befolyásolja,
 * ki mit lát az adatból. Ezért állíthatja mindenki a SAJÁTJÁT (ld. a
 * `PATCH /auth/me/appearance` végpontot), miközben a `/beallitasok/*` többi
 * képernyője admin-jogú marad.
 */
export const APPEARANCES = ['v4', 'v3'] as const

/**
 * Az audit- és lomtár-bejegyzések entitás-készlete.
 *
 * SZABÁLY: EGYETLEN halmaz (a v3-ban a DB-hint, a TS-union és a shared-készlet
 * három különböző halmaz volt). Új tábla felvételekor ide is fel kell venni,
 * különben a Zod-validáció 400-zal utasítja el a naplózást.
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
  'machinePlanning',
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
  // A felületről kért verzió-élesítés (POST /frissites). Nincs hozzá
  // migráció: az `entity_type` sima TEXT, a lista csak TS-oldali.
  'frissites',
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

/**
 * Rendelés-állapotok (53. döntés). A v3 tíz állapotából HAT maradt — a
 * valóságban négy fordult elő, a többi soha nem volt használatban.
 *
 * A 0003 migráció képzési táblája (a régi értékek egyike sem marad az adatban):
 *   Kiszállítva/Számlázva → Számlázva      Folyamatban       → Gyártásban
 *   Elkészült             → Kész           Csomagolás alatt  → Kész
 *   Előkészítve           → Gyártásban     Javítás alatt     → Gyártásban
 *   Részben szállítva     → Gyártásban
 *   Felvéve · Szünetel · Kiszállítva — változatlanul átjön.
 *
 * A v3 `orderStatusSchema.catch('Felvéve')` TÖRÖLVE: az ismeretlen állapot
 * 400-at ad, nem néma átírást (ld. spec 3.5). A DB-oldali `check` a második
 * védvonal — így a közvetlen SQL-írás sem csempészhet be ismeretlen állapotot.
 */
export const ORDER_STATUSES = [
  'Felvéve',
  'Gyártásban',
  'Kész',
  'Kiszállítva',
  'Számlázva',
  'Szünetel',
] as const

/** Szállítójegy fajtája. */
export const DELIVERY_TYPES = ['delivery', 'cmr'] as const

/** Készletmozgás fajtája. */
export const INVENTORY_TX_TYPES = ['in', 'out', 'adjustment'] as const

/** Készlet-tétel fajtája — a polc-nézet színkódjához. */
export const INVENTORY_ITEM_TYPES = ['termek', 'szerszam', 'alapanyag'] as const

/** Műszakok. */
export const SHIFT_PERIODS = ['de', 'du'] as const

/** Karbantartási bejegyzés fajtája (a `machines.repairs` JSON ide olvad be). */
export const MAINTENANCE_TYPES = ['scheduled', 'repair', 'inspection'] as const

/** Gyártástervező napló-műveletei. */
export const MACHINE_PLANNING_ACTIONS = ['assigned', 'removed', 'moved'] as const

/** Üzenet / feladat. */
export const MESSAGE_KINDS = ['uzenet', 'feladat'] as const

/** Eszköz mértékegysége és pénzneme. */
export const TOOL_UNITS = ['db', 'kg'] as const
export const CURRENCIES = ['HUF', 'EUR'] as const

/**
 * Dokumentum-sablon fajtái. A v3 `saved_templates` + `label_templates` páros
 * helyett EGY tábla; a fajta mostantól oszlop, nem tábla (ld. spec 3.4).
 */
export const TEMPLATE_KINDS = [
  'delivery',
  'cmr',
  'box-label',
  'pallet-label',
  'quote',
] as const

/**
 * Sablon-hozzárendelés hatóköre.
 * SZABÁLY (feloldás): `customer` > `product` > `default`.
 */
export const TEMPLATE_SCOPES = ['default', 'customer', 'product'] as const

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
    /**
     * A választott megjelenés (0013). Ld. `APPEARANCES`. Nem jogosultság —
     * a saját sorában mindenki írhatja, más sorában senki.
     */
    appearance: text('appearance', { enum: APPEARANCES }).notNull().default('v4'),
    /**
     * A munkamenet-érvényesség alsó határa (ISO). A kilépés ide írja a mostot,
     * és az ENNÉL régebbi kiadású (`iat`) token elévül — enélkül a kilépés csak
     * a kliens sütijét törölte, a kimásolt token a lejáratáig élt (0011).
     * NULL = soha nem lépett ki, minden tokenje érvényes.
     */
    sessionEpoch: text('session_epoch'),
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

// ===========================================================================
// TÖRZSADAT
// ===========================================================================

// ---------------------------------------------------------------------------
// customers — a vevő az egyetlen forrás. A v3 három sablon-hivatkozása
// (`delivery_template_id`, `cmr_template_id`, `label_template_id`) TÖRÖLVE:
// a hozzárendelés mostantól a `template_bindings` táblában él (ld. spec 3.4).
// ---------------------------------------------------------------------------
export const customers = sqliteTable(
  'customers',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    language: text('language').notNull().default(''),
    city: text('city').notNull().default(''),
    postalCode: text('postal_code').notNull().default(''),
    street: text('street').notNull().default(''),
    country: text('country').notNull().default(''),
    fullAddress: text('full_address').notNull().default(''),
    taxNumber: text('tax_number').notNull().default(''),
    email: text('email').notNull().default(''),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [index('customers_name_idx').on(t.name)]
)

// ---------------------------------------------------------------------------
// products — a vevő NEVE helyett `customer_id` + `customer_name_snapshot`
// (ld. spec 3.2). Az átnevezés így EGY sort érint, és megszűnik a
// "cégnév-átgyűrűztetés" szabály.
//
// A v3-ban TEXT-ként tárolt számok valódi `real`/`integer` oszlopok. Mindegyik
// mellett `*_raw`: az ETL ide teszi a nem konvertálható eredeti értéket, hogy
// NE nullázódjon némán (spec 3.3 + 3.5 adatintegritás).
// ---------------------------------------------------------------------------
export const products = sqliteTable(
  'products',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id),
    /** A vevő neve a rekord kiállításakor — a dokumentumokra ez kerül. */
    customerNameSnapshot: text('customer_name_snapshot').notNull().default(''),
    drawingNumber: text('drawing_number').notNull().default(''),
    productName: text('product_name').notNull().default(''),
    notes: text('notes').notNull().default(''),
    /** Fészekszám. */
    nestCount: integer('nest_count'),
    nestCountRaw: text('nest_count_raw'),
    /** Darabsúly grammban. */
    weightPerPiece: real('weight_per_piece'),
    weightPerPieceRaw: text('weight_per_piece_raw'),
    material: text('material').notNull().default(''),
    surfaceTreatment: text('surface_treatment').notNull().default(''),
    /** Ciklusidő másodpercben. */
    cycleTime: real('cycle_time'),
    cycleTimeRaw: text('cycle_time_raw'),
    /** Utómunka-idő másodpercben. */
    postProcessingTime: real('post_processing_time'),
    postProcessingTimeRaw: text('post_processing_time_raw'),
    postProcessing: text('post_processing').notNull().default(''),
    boxSize: text('box_size').notNull().default(''),
    piecesPerBox: integer('pieces_per_box'),
    piecesPerBoxRaw: text('pieces_per_box_raw'),
    boxesPerPallet: integer('boxes_per_pallet'),
    boxesPerPalletRaw: text('boxes_per_pallet_raw'),
    articleNumber: text('article_number').notNull().default(''),
    warehouse: text('warehouse').notNull().default(''),
    /** Beömlő-súly grammban. */
    spruWeight: real('spru_weight'),
    spruWeightRaw: text('spru_weight_raw'),
    autoUpdateInventory: integer('auto_update_inventory', { mode: 'boolean' })
      .notNull()
      .default(true),
    lowStockThreshold: integer('low_stock_threshold'),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    index('products_drawing_idx').on(t.drawingNumber),
    index('products_customer_idx').on(t.customerId),
  ]
)

// ---------------------------------------------------------------------------
// materials — alapanyagok. Az `unit_price` valódi szám (spec 3.3).
// ---------------------------------------------------------------------------
export const materials = sqliteTable(
  'materials',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull().default(''),
    type: text('type').notNull().default(''),
    supplier: text('supplier').notNull().default(''),
    unitPrice: real('unit_price'),
    unitPriceRaw: text('unit_price_raw'),
    unit: text('unit').notNull().default(''),
    notes: text('notes').notNull().default(''),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [index('materials_name_idx').on(t.name)]
)

// ---------------------------------------------------------------------------
// tools — eszközlista (Készlet → Eszközlista).
// ---------------------------------------------------------------------------
export const tools = sqliteTable(
  'tools',
  {
    id: text('id').primaryKey(),
    partNumber: text('part_number').notNull().default(''),
    name: text('name').notNull().default(''),
    manufacturer: text('manufacturer').notNull().default(''),
    size: text('size').notNull().default(''),
    location: text('location').notNull().default(''),
    stock: real('stock').notNull().default(0),
    unit: text('unit', { enum: TOOL_UNITS }).notNull().default('db'),
    price: real('price').notNull().default(0),
    currency: text('currency', { enum: CURRENCIES }).notNull().default('HUF'),
    /** YYYY-MM-DD, üres ha nincs megadva. */
    purchasedAt: text('purchased_at').notNull().default(''),
    /** JSON: [{ name, website, email, contact }] */
    suppliers: text('suppliers').notNull().default('[]'),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [index('tools_part_number_idx').on(t.partNumber)]
)

// ---------------------------------------------------------------------------
// machines — a v3 `repairs` JSON-tömbje TÖRÖLVE: ugyanaz a fogalom élt a
// `machine_maintenance` táblában is. A javítási tételek oda olvadnak be
// (`type = 'repair'`), így egy gép karbantartás-előzménye EGY helyen van.
// ---------------------------------------------------------------------------
export const machines = sqliteTable(
  'machines',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull().default(''),
    serialNumber: text('serial_number').notNull().default(''),
    type: text('type').notNull().default(''),
    capacity: text('capacity').notNull().default(''),
    notes: text('notes').notNull().default(''),
    /** Kép URL vagy beágyazott base64. */
    photoUrl: text('photo_url').notNull().default(''),
    /** JSON: MachineItem[] */
    oils: text('oils').notNull().default('[]'),
    /** JSON: MachineItem[] */
    accessories: text('accessories').notNull().default('[]'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [index('machines_name_idx').on(t.name)]
)

// ---------------------------------------------------------------------------
// machine_maintenance — a gép karbantartás- ÉS javítás-előzménye, egy modellben.
// ---------------------------------------------------------------------------
export const machineMaintenance = sqliteTable(
  'machine_maintenance',
  {
    id: text('id').primaryKey(),
    machineId: text('machine_id')
      .notNull()
      .references(() => machines.id),
    type: text('type', { enum: MAINTENANCE_TYPES }).notNull().default('scheduled'),
    description: text('description').notNull().default(''),
    /** YYYY-MM-DD — az elvégzés napja, üres ha még nem történt meg. */
    performedAt: text('performed_at').notNull().default(''),
    /** YYYY-MM-DD — a következő esedékesség, üres ha nem ismétlődő. */
    nextDueAt: text('next_due_at').notNull().default(''),
    /** Költség. NULL = nincs megadva vagy nem volt konvertálható. */
    cost: real('cost'),
    /** A nem konvertálható eredeti költség-szöveg (a v3-ban ez is TEXT volt). */
    costRaw: text('cost_raw'),
    performedBy: text('performed_by').notNull().default(''),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    index('machine_maintenance_machine_idx').on(t.machineId),
    index('machine_maintenance_due_idx').on(t.nextDueAt),
  ]
)

// ===========================================================================
// RENDELÉS ÉS SZÁLLÍTÁS
// ===========================================================================

// ---------------------------------------------------------------------------
// orders — `customer_id` és `product_id` egyaránt KÖTELEZŐ (spec 3.2). Ezzel a
// háromlépcsős (`productId` → `customer+drawingNumber` → `customer+productName`)
// fallback-keresés törölve: a rendelés vagy egy létező termékre mutat, vagy
// létre sem jön.
// ---------------------------------------------------------------------------
export const orders = sqliteTable(
  'orders',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id),
    customerNameSnapshot: text('customer_name_snapshot').notNull().default(''),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    productName: text('product_name').notNull().default(''),
    designation: text('designation').notNull().default(''),
    notes: text('notes').notNull().default(''),
    ownOrderNumber: text('own_order_number').notNull().default(''),
    material: text('material').notNull().default(''),
    orderNumber: text('order_number').notNull().default(''),
    amountPc: integer('amount_pc').notNull().default(0),
    /** YYYY-MM-DD */
    orderDate: text('order_date').notNull().default(''),
    requiredDate: text('required_date').notNull().default(''),
    pickupDate: text('pickup_date').notNull().default(''),
    invoiced: text('invoiced').notNull().default(''),
    ready: text('ready').notNull().default(''),
    surfaceTreatment: text('surface_treatment').notNull().default(''),
    boxesCount: integer('boxes_count'),
    /**
     * A rögzítéskor BEFAGYASZTOTT db/doboz (0005 migráció).
     *
     * A rendelés eddig a mennyiségeket befagyasztotta (darab, doboz, raklap,
     * bruttó súly), a NYOMTATOTT CÍMKE viszont a terméktörzs MAI db/dobozát
     * olvasta. Egy termék-módosítás így visszamenőleg hamisította a régi
     * címkét: 10 doboz × az új 120 db/doboz = 1200 db egy 1000 db-os
     * rendelésen. Innentől a címke ELSŐSORBAN ezt az oszlopot használja, és
     * csak akkor esik vissza a termékre, ha itt nincs érték (`NULL`).
     *
     * `NULL` = nem tudjuk (a 0005 migráció nem tudta visszaszámolni) — NEM
     * nulla. A címke ilyenkor kötőjelet ír, nem hamis számot.
     */
    piecesPerBox: integer('pieces_per_box'),
    /**
     * A rögzítéskor BEFAGYASZTOTT darabsúly (g) és doboz/raklap (0012) —
     * ugyanaz a szándék, mint a `piecesPerBox`-é, csak az magában kevés volt:
     * a RAKLAPCÍMKE nettó súlya a termék darabsúlyából, a karton-elosztása a
     * termék doboz/raklapjából számol. Egy törzsadat-javítás így ugyanazon a
     * címkén hamisította a régi papírt („Nettó: 80 kg · Bruttó: 60 kg"), és
     * fordíthatta üresre az utolsó raklap lapját.
     *
     * `NULL` = nincs pillanatkép (0012 előtti sor) → a betöltő a termék MAI
     * adatára esik vissza, pontosan a korábbi viselkedésre.
     */
    weightPerPiece: real('weight_per_piece'),
    boxesPerPallet: integer('boxes_per_pallet'),
    palletsCount: integer('pallets_count'),
    grossWeightKg: real('gross_weight_kg'),
    grossWeightKgRaw: text('gross_weight_kg_raw'),
    requiredMaterialKg: real('required_material_kg'),
    requiredMaterialKgRaw: text('required_material_kg_raw'),
    plannedProductionHours: real('planned_production_hours'),
    plannedProductionHoursRaw: text('planned_production_hours_raw'),
    deliveryNote: text('delivery_note').notNull().default(''),
    cmr: text('cmr').notNull().default(''),
    /** Termékcímke elkészültének dátuma — üres = még nincs. */
    labelDoneAt: text('label_done_at').notNull().default(''),
    /** Raklapcímke elkészültének dátuma — üres = még nincs. */
    palletLabelDoneAt: text('pallet_label_done_at').notNull().default(''),
    status: text('status', { enum: ORDER_STATUSES }).notNull().default('Felvéve'),
    /** Pozíció / prioritás a rendezéshez. */
    pos: integer('pos'),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    index('orders_status_idx').on(t.status),
    index('orders_customer_idx').on(t.customerId),
    index('orders_order_number_idx').on(t.orderNumber),
    index('orders_product_id_idx').on(t.productId),
    index('orders_required_date_idx').on(t.requiredDate),
    /**
     * SZABÁLY: nincs elnyelt státusz. A v3 `.catch('Felvéve')` némán átírta az
     * ismeretlen értéket; itt az ismeretlen státusz a DB-ig sem jut el.
     */
    check(
      'orders_status_check',
      sql`status IN ('Felvéve','Gyártásban','Kész','Kiszállítva','Számlázva','Szünetel')`
    ),
  ]
)

// ---------------------------------------------------------------------------
// delivery_notes — szállítólevél és CMR ugyanabban a táblában (`type`).
//
// `linked_note_id`: a CMR és a hozzá AUTO-LÉTREHOZOTT szállítólevél kölcsönösen
// hivatkozik egymásra. A `shipped_quantities` MINDKÉT rekordba bekerül, így a
// szállított mennyiség a CMR-jegyből is rekonstruálható; a `shippedForOrder`
// továbbra is kihagyja a CMR-t, hogy ne duplázzon.
//
// ponytail: itt SZÁNDÉKOSAN nincs idegenkulcs. A hivatkozás kölcsönös, tehát
// `ON DELETE RESTRICT` mellett a párt SOHA nem lehetne törölni (A → B → A), az
// `ON DELETE SET NULL` pedig némán elvágná a párosítást — épp azt, amit védeni
// akarunk. A "vagy mindkettő megy, vagy egyik sem" szabályt a service-réteg
// egyetlen tranzakcióban tartja be; a `check` csak az önhivatkozást zárja ki.
// ---------------------------------------------------------------------------
export const deliveryNotes = sqliteTable(
  'delivery_notes',
  {
    id: text('id').primaryKey(),
    type: text('type', { enum: DELIVERY_TYPES }).notNull(),
    /** SZL0001 / CMR0001 — a `document_sequences` osztja ki, tranzakcióban. */
    sequenceNumber: text('sequence_number').notNull().default(''),
    /**
     * A címzett neve a kiállítás pillanatában. A jegy nyomtatott dokumentum:
     * a vevő későbbi átnevezése NEM írhatja át visszamenőleg.
     */
    customer: text('customer').notNull().default(''),
    /**
     * A címzett TÖBBI adata a kiállítás pillanatában — ugyanaz a szándék, mint
     * a `customer` mezőé, csak az a mező magában kevés volt: a szállítólevélen
     * és a CMR-en a vevő teljes címe, országa és ADÓSZÁMA is rajta van, a
     * dokumentum NYELVE pedig szintén a vevő akkori beállításából dőlt el.
     * Ezek nélkül egy tavalyi bizonylat újranyomtatva a MAI adatot mutatta
     * volna — adóügyileg és vámügyileg hamis másolat, azonos sorszámmal.
     *
     * Írásuk: a sorszám-pecsételéskor, EGY tranzakcióban (`lib/sequenceStamp.ts`).
     * Olvasásuk: `lib/templateRender.ts` — a jegy értéke nyer, a vevőtörzs
     * csak tartalék. Üres = nincs pillanatkép (v3-ból migrált jegy).
     */
    customerAddress: text('customer_address').notNull().default(''),
    customerCity: text('customer_city').notNull().default(''),
    customerCountry: text('customer_country').notNull().default(''),
    customerTaxNumber: text('customer_tax_number').notNull().default(''),
    customerLanguage: text('customer_language').notNull().default(''),
    /**
     * PILLANATKÉP-JELÖLŐ (0007): a pecsét pillanatának ISO-időbélyege. Ha áll,
     * a betöltő a fenti mezőket tekinti igazságnak — az ÜRESET is. Enélkül a
     * '' kétértelmű volt („nincs pillanatkép" ↔ „a kiállításkor üres volt"),
     * és a kiállításkor üres mező a törzs KÉSŐBBI kitöltését mutatta vissza.
     * Üres = v3-ból / a jelölő előttről örökölt jegy → törzs-tartalék.
     */
    customerSnapshotAt: text('customer_snapshot_at').notNull().default(''),
    /**
     * A KIÁLLÍTÁSKOR feloldott sablon és annak eltett állapota (0007): a
     * pecsét a sablon akkori tartalmát a document_template_versions-be teszi,
     * és ide írja a (sablon, verzió) párost. Az újranyomtatás ezt tölti be —
     * a sablon későbbi szerkesztése nem írhatja át a kiadott bizonylatot.
     * Üres/NULL = kötés előtti jegy → a mai feloldás (resolveTemplate).
     */
    templateId: text('template_id').notNull().default(''),
    templateVersion: integer('template_version'),
    /**
     * A FELADÓ (saját cég) adata a kiállítás pillanatában (0008) — a
     * `companyInfo` (app_settings 'company') teljes kimenete. Egy későbbi
     * székhely- vagy adószám-váltás nem írhatja át a kiadott bizonylat
     * feladó-blokkját. Írása: a pecséttel EGY tranzakcióban; a jelölője
     * UGYANAZ a customer_snapshot_at — nincs második pecsét-pillanat.
     * Üres sender_name = a pecsét még a 0008 előtt történt (vagy örökölt
     * jegy) → a betöltő a mai beállításra esik vissza.
     */
    senderName: text('sender_name').notNull().default(''),
    senderAddress: text('sender_address').notNull().default(''),
    senderCity: text('sender_city').notNull().default(''),
    senderCountry: text('sender_country').notNull().default(''),
    senderTaxNumber: text('sender_tax_number').notNull().default(''),
    /** JSON: string[] — rendelés-azonosítók. */
    orderIds: text('order_ids').notNull().default('[]'),
    fileName: text('file_name').notNull().default(''),
    exportDate: text('export_date').notNull().default(''),
    issueDate: text('issue_date'),
    /** JSON: Record<string, string|number|null>[] */
    exportData: text('export_data'),
    /** JSON: ExtraDeliveryItem[] — szerszám/anyag/szabad sor. */
    extraItems: text('extra_items').notNull().default('[]'),
    /** JSON: DeliveryRecipient — rendelés nélküli, egyéni jegy címzettje. */
    recipient: text('recipient'),
    /** JSON: Record<orderId, { qtyPc, boxes, pallets, grossWeightKg }> */
    shippedQuantities: text('shipped_quantities'),
    /** A pár másik jegye (CMR ↔ szállítólevél). NULL = nincs párja. */
    linkedNoteId: text('linked_note_id'),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    index('delivery_notes_type_idx').on(t.type),
    index('delivery_notes_customer_idx').on(t.customer),
    index('delivery_notes_linked_idx').on(t.linkedNoteId),
    check('delivery_notes_linked_not_self', sql`linked_note_id IS NULL OR linked_note_id <> id`),
  ]
)

// ===========================================================================
// KÉSZLET
// ===========================================================================

// ---------------------------------------------------------------------------
// inventory_items — a vevő itt NULLABLE: alapanyag- és szerszám-tételhez nem
// tartozik vevő (spec 3.2).
// ---------------------------------------------------------------------------
export const inventoryItems = sqliteTable(
  'inventory_items',
  {
    id: text('id').primaryKey(),
    /**
     * ponytail: szándékosan sima TEXT, nem idegenkulcs. A szerszám- és
     * alapanyag-tételek is ezt a mezőt használják azonosítónak, tehát nem
     * mindig mutat a `products` táblára. Termék-tételnél a service-réteg
     * ellenőrzi. Ha az `item_type` valaha külön oszlopokra bomlik, ez lehet FK.
     */
    productId: text('product_id').notNull(),
    productName: text('product_name').notNull().default(''),
    drawingNumber: text('drawing_number').notNull().default(''),
    customerId: text('customer_id').references(() => customers.id),
    customerNameSnapshot: text('customer_name_snapshot').notNull().default(''),
    quantity: integer('quantity').notNull().default(0),
    totalShots: integer('total_shots'),
    nestCount: integer('nest_count'),
    nestCountRaw: text('nest_count_raw'),
    itemType: text('item_type', { enum: INVENTORY_ITEM_TYPES }).notNull().default('termek'),
    location: text('location').notNull().default(''),
    notes: text('notes').notNull().default(''),
    lastUpdated: text('last_updated').notNull().default(nowDefault),
    createdAt: text('created_at').notNull().default(nowDefault),
  },
  (t) => [
    index('inventory_product_idx').on(t.productId),
    index('inventory_customer_idx').on(t.customerId),
    index('inventory_type_idx').on(t.itemType),
  ]
)

// ---------------------------------------------------------------------------
// inventory_transactions — készletmozgások. Append-only napló.
// ---------------------------------------------------------------------------
export const inventoryTransactions = sqliteTable(
  'inventory_transactions',
  {
    id: text('id').primaryKey(),
    inventoryItemId: text('inventory_item_id').notNull(),
    type: text('type', { enum: INVENTORY_TX_TYPES }).notNull(),
    /** Előjeles darabszám: a mozgás iránya a `type`-ból derül ki. */
    quantity: integer('quantity').notNull(),
    orderId: text('order_id'),
    shiftId: text('shift_id'),
    notes: text('notes').notNull().default(''),
    userId: text('user_id'),
    createdAt: text('created_at').notNull().default(nowDefault),
  },
  (t) => [
    index('inv_tx_item_idx').on(t.inventoryItemId),
    index('inv_tx_order_idx').on(t.orderId),
    index('inv_tx_shift_idx').on(t.shiftId),
    index('inv_tx_created_idx').on(t.createdAt),
  ]
)

// ===========================================================================
// TERMELÉS
//
// ponytail: a termelési táblák `order_id`-ja SZÁNDÉKOSAN sima TEXT, nem
// idegenkulcs. Ezek append-only termelési nyomok: ha egy rendelés a lomtárba
// kerül, a hozzá tartozó műszak- és selejt-sorok NEM tűnhetnek el vele (a
// `RESTRICT` viszont a rendelés törlését blokkolná). A spec 3.2 kifejezetten és
// kizárólag az `orders.customer_id` / `orders.product_id` párost teszi FK-vá.
// ===========================================================================

export const productionShifts = sqliteTable(
  'production_shifts',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id').notNull(),
    /** YYYY-MM-DD */
    date: text('date').notNull(),
    shift: text('shift', { enum: SHIFT_PERIODS }).notNull(),
    shotsCount: integer('shots_count').notNull().default(0),
    producedQuantity: integer('produced_quantity').notNull().default(0),
    /**
     * A MENTÉSKORI fészekszám, BEFAGYASZTVA (0011). A számláló-javítás ebből
     * számol újra — a termék mai fészke nem szivárog vissza a régi ténybe.
     * NULL a 0011 előtti sorokon: ott a darab/lövés hányados a tartalék.
     */
    nestCount: real('nest_count'),
    notes: text('notes').notNull().default(''),
    userId: text('user_id'),
    /** A gép számlálójának ABSZOLÚT állása a műszak végén. */
    endShotsAbsolute: integer('end_shots_absolute'),
    machineId: text('machine_id'),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    index('shifts_order_idx').on(t.orderId),
    index('shifts_date_idx').on(t.date),
    index('shifts_machine_idx').on(t.machineId),
    /**
     * Egy rendelés + nap + műszak hármasra EGY rögzítés (0009). A v3 csak
     * kliens-kódban tiltotta a duplikátumot; itt DB-kényszer a háló a
     * párhuzamos mentés-kísérlet alatt is.
     */
    uniqueIndex('shifts_order_date_shift_unique_idx').on(t.orderId, t.date, t.shift),
  ]
)

export const productionDefects = sqliteTable(
  'production_defects',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id').notNull(),
    shiftId: text('shift_id'),
    quantity: integer('quantity').notNull().default(0),
    reason: text('reason').notNull().default(''),
    /** YYYY-MM-DD */
    date: text('date').notNull(),
    userId: text('user_id'),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    index('defects_order_idx').on(t.orderId),
    index('defects_shift_idx').on(t.shiftId),
    index('defects_date_idx').on(t.date),
  ]
)

/** Append-only termelési esemény-napló (nem az audit-napló). */
export const productionLogs = sqliteTable(
  'production_logs',
  {
    id: text('id').primaryKey(),
    productId: text('product_id'),
    orderId: text('order_id').notNull(),
    action: text('action').notNull(),
    notes: text('notes').notNull().default(''),
    userId: text('user_id'),
    createdAt: text('created_at').notNull().default(nowDefault),
  },
  (t) => [
    index('plog_order_idx').on(t.orderId),
    index('plog_created_idx').on(t.createdAt),
  ]
)

// ---------------------------------------------------------------------------
// Gyártástervező — gép-rendelés hozzárendelések (aktuális állapot).
// SZABÁLY: egy rendelés egyszerre CSAK EGY gépen lehet. A v3-ban ezt csak a
// kód tartotta be; itt UNIQUE index őrzi.
// ---------------------------------------------------------------------------
export const machinePlanningAssignments = sqliteTable(
  'machine_planning_assignments',
  {
    id: text('id').primaryKey(),
    machineId: text('machine_id')
      .notNull()
      .references(() => machines.id),
    orderId: text('order_id').notNull(),
    /** Sorrend a gépen belül (kisebb = előrébb). */
    position: integer('position').notNull().default(0),
    /** Felülírt tervezett gyártási idő órában; NULL = a rendelés értéke él. */
    plannedHoursOverride: real('planned_hours_override'),
    plannedHoursOverrideRaw: text('planned_hours_override_raw'),
    assignedAt: text('assigned_at').notNull(),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    index('mpa_machine_idx').on(t.machineId, t.position),
    uniqueIndex('mpa_order_unique_idx').on(t.orderId),
  ]
)

/** Append-only napló: mikor melyik rendelés melyik gépre került. */
export const machinePlanningLog = sqliteTable(
  'machine_planning_log',
  {
    id: text('id').primaryKey(),
    machineId: text('machine_id').notNull(),
    orderId: text('order_id').notNull(),
    action: text('action', { enum: MACHINE_PLANNING_ACTIONS }).notNull(),
    productName: text('product_name').notNull().default(''),
    designation: text('designation').notNull().default(''),
    ownOrderNumber: text('own_order_number').notNull().default(''),
    /** A vevő neve a naplózás pillanatában — a napló nem írható át. */
    customer: text('customer').notNull().default(''),
    /** Mozgatásnál az előző gép azonosítója. */
    fromMachineId: text('from_machine_id').notNull().default(''),
    userId: text('user_id').notNull().default(''),
    userName: text('user_name').notNull().default(''),
    /** ISO időbélyeg. */
    timestamp: text('timestamp').notNull(),
    createdAt: text('created_at').notNull().default(nowDefault),
  },
  (t) => [
    index('mpl_machine_idx').on(t.machineId),
    index('mpl_order_idx').on(t.orderId),
    index('mpl_timestamp_idx').on(t.timestamp),
  ]
)

// ===========================================================================
// DOKUMENTUMOK, SABLONOK, KOMMUNIKÁCIÓ
// ===========================================================================

// ---------------------------------------------------------------------------
// document_templates — a v3 `saved_templates` + `label_templates` EGY táblában.
// A `supports_items` váltja ki a v3 beismert kivételét ("recipient esetén mindig
// a beégetett sablonra megy, mert a mentett sablon elnyelné a szabad tételeket").
// ---------------------------------------------------------------------------
export const documentTemplates = sqliteTable(
  'document_templates',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: TEMPLATE_KINDS }).notNull(),
    name: text('name').notNull().default(''),
    /** A sablonszöveg (HTML + helyőrzők). */
    body: text('body').notNull().default(''),
    /** A sablonhoz tartozó CSS. */
    styles: text('styles').notNull().default(''),
    /** JSON: lapméret, margó, rács, címke-elrendezés. */
    layout: text('layout').notNull().default('{}'),
    /** JSON: {kulcs: {hu, en, de}} — a {{t.kulcs}} szótára (46. döntés). */
    translations: text('translations').notNull().default('{}'),
    /** Van-e `{{#items}}` ciklusa, tehát bír-e tételsorokat. */
    supportsItems: integer('supports_items', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [index('document_templates_kind_idx').on(t.kind)]
)

// ---------------------------------------------------------------------------
// document_template_versions — sablon-verziótörténet (45. döntés).
// Minden tartalmi mentés ELŐTT ide kerül a régi állapot, a mentéssel egy
// tranzakcióban. A template_id-n SZÁNDÉKOSAN nincs FK (lomtár-kompatibilitás).
// ---------------------------------------------------------------------------
export const documentTemplateVersions = sqliteTable(
  'document_template_versions',
  {
    id: text('id').primaryKey(),
    /** FK nélkül — ld. a tábla-kommentet. */
    templateId: text('template_id').notNull(),
    /** Sablononként 1-től növekvő. */
    version: integer('version').notNull(),
    name: text('name').notNull().default(''),
    body: text('body').notNull().default(''),
    styles: text('styles').notNull().default(''),
    layout: text('layout').notNull().default('{}'),
    translations: text('translations').notNull().default('{}'),
    supportsItems: integer('supports_items', { mode: 'boolean' }).notNull().default(false),
    /** A mentést végző felhasználó, akinek a mentése ezt az állapotot LEVÁLTOTTA — a leváltott állapot szerzőjét nem tároljuk. */
    savedBy: text('saved_by').notNull().default(''),
    createdAt: text('created_at').notNull().default(nowDefault),
  },
  (t) => [
    /** A bal-prefix a template_id-lekérdezést is fedi — külön index nem kell. */
    uniqueIndex('document_template_versions_unique_idx').on(t.templateId, t.version),
  ]
)

// ---------------------------------------------------------------------------
// template_bindings — melyik sablon melyik hatókörben aktív.
// SZABÁLY (feloldás): `customer` > `product` > `default`. Egyetlen lekérdezés,
// nincs "első egyező a tömbben", nincs localStorage-fallback.
// ---------------------------------------------------------------------------
export const templateBindings = sqliteTable(
  'template_bindings',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: TEMPLATE_KINDS }).notNull(),
    scope: text('scope', { enum: TEMPLATE_SCOPES }).notNull(),
    /** A vevő vagy a termék azonosítója; `default` hatókörnél NULL. */
    scopeId: text('scope_id'),
    templateId: text('template_id')
      .notNull()
      .references(() => documentTemplates.id),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    /** A spec által előírt kulcs. */
    uniqueIndex('template_bindings_unique_idx').on(t.kind, t.scope, t.scopeId),
    /**
     * SZABÁLY: fajtánként EGYETLEN alapértelmezett sablon.
     * A fenti UNIQUE ezt önmagában NEM védi: a SQLite-ban két NULL nem egyenlő,
     * tehát `('delivery','default',NULL)` akárhányszor beférne. A részleges
     * index zárja be ezt a rést.
     */
    uniqueIndex('template_bindings_default_idx').on(t.kind).where(sql`scope = 'default'`),
    /** A hatókör és az azonosító együtt értelmes: default ↔ NULL. */
    check(
      'template_bindings_scope_check',
      sql`(scope = 'default' AND scope_id IS NULL) OR (scope <> 'default' AND scope_id IS NOT NULL)`
    ),
    index('template_bindings_template_idx').on(t.templateId),
  ]
)

// ---------------------------------------------------------------------------
// messages — üzenetek és feladatok a felhasználók között.
// `to_user_id = 'all'` → mindenkinek szól, ezért NEM idegenkulcs.
// ---------------------------------------------------------------------------
export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: MESSAGE_KINDS }).notNull().default('uzenet'),
    body: text('body').notNull(),
    fromUserId: text('from_user_id').notNull().default(''),
    fromUserName: text('from_user_name').notNull().default(''),
    /** Konkrét `users.id`, vagy az `'all'` szórás-cím. */
    toUserId: text('to_user_id').notNull(),
    toUserName: text('to_user_name').notNull().default(''),
    orderId: text('order_id').notNull().default(''),
    orderLabel: text('order_label').notNull().default(''),
    /** Üres string = még nem olvasta / nincs kész. */
    readAt: text('read_at').notNull().default(''),
    doneAt: text('done_at').notNull().default(''),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    index('messages_to_idx').on(t.toUserId, t.createdAt),
    index('messages_order_idx').on(t.orderId),
  ]
)

// ---------------------------------------------------------------------------
// quotes — árajánlatok.
//
// ponytail: a `customer_id` itt SZÁNDÉKOSAN sima TEXT, nem idegenkulcs. Az
// ajánlat gyakran még nem létező (leendő) vevőre készül, és a v3-ban is üres
// stringgel élt. A `customer_name` a kiállításkori név.
// ---------------------------------------------------------------------------
export const quotes = sqliteTable(
  'quotes',
  {
    id: text('id').primaryKey(),
    number: text('number').notNull().default(''),
    customerName: text('customer_name').notNull().default(''),
    customerId: text('customer_id').notNull().default(''),
    contactName: text('contact_name').notNull().default(''),
    rfqNumber: text('rfq_number').notNull().default(''),
    emailDate: text('email_date').notNull().default(''),
    deadline: text('deadline').notNull().default(''),
    quantityNote: text('quantity_note').notNull().default(''),
    notes: text('notes').notNull().default(''),
    doneAt: text('done_at').notNull().default(''),
    sentAt: text('sent_at').notNull().default(''),
    orderedAt: text('ordered_at').notNull().default(''),
    material: text('material').notNull().default(''),
    yearlyAmount: text('yearly_amount').notNull().default(''),
    moq: text('moq').notNull().default(''),
    mouldLeadtimeWeeks: text('mould_leadtime_weeks').notNull().default(''),
    /**
     * ponytail: v3-maradvány, a v4 NEM írja és NEM olvassa. Az ajánlat MPB-je
     * a `calc` JSON-ban él SZÁMKÉNT, a többi fej-paraméterrel EGYÜTT fagyasztva
     * (12. terv, 70. döntés) — két helyen tárolva elcsúszna. Az oszlop marad:
     * a törlése migrációt és kontraktus-újragenerálást kérne, nulla haszonért.
     */
    mpb: text('mpb').notNull().default(''),
    paymentTerms: text('payment_terms').notNull().default(''),
    incoterms: text('incoterms').notNull().default(''),
    additionalNotes: text('additional_notes').notNull().default(''),
    validityDays: integer('validity_days').notNull().default(30),
    /** JSON: QuoteItem[] */
    items: text('items').notNull().default('[]'),
    /** JSON: a kalkulátor mentett bemenetei (újranyitáshoz), vagy üres string. */
    calc: text('calc').notNull().default(''),
    pdfFileName: text('pdf_file_name').notNull().default(''),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    index('quotes_number_idx').on(t.number),
    index('quotes_customer_idx').on(t.customerId),
  ]
)

// ---------------------------------------------------------------------------
// price_lists — vevőnkénti mozgó anyagáras árlisták.
// ---------------------------------------------------------------------------
export const priceLists = sqliteTable(
  'price_lists',
  {
    id: text('id').primaryKey(),
    customerName: text('customer_name').notNull().default(''),
    customerId: text('customer_id').notNull().default(''),
    burnRate: real('burn_rate').notNull().default(0.06),
    mpbEurPerKg: real('mpb_eur_per_kg').notNull().default(0),
    currentMpEurPerKg: real('current_mp_eur_per_kg').notNull().default(0),
    /** JSON: [{ label, mp, setAt }] */
    mpHistory: text('mp_history').notNull().default('[]'),
    /** JSON: [{ partNumber, name, lotSize, weightG, basePricePer100Eur }] */
    items: text('items').notNull().default('[]'),
    notes: text('notes').notNull().default(''),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [index('price_lists_customer_idx').on(t.customerId)]
)

// ---------------------------------------------------------------------------
// product_datasheets — Termék Információs Adatlap, termékenként egy.
// ---------------------------------------------------------------------------
export const productDatasheets = sqliteTable(
  'product_datasheets',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    docId: text('doc_id').notNull().default(''),
    /** YYYY-MM-DD */
    effectiveDate: text('effective_date').notNull().default(''),
    preparedBy: text('prepared_by').notNull().default(''),
    checkedBy: text('checked_by').notNull().default(''),
    approvedBy: text('approved_by').notNull().default(''),
    photoUrl: text('photo_url').notNull().default(''),
    /** JSON: [{ label, value }] */
    machineSettings: text('machine_settings').notNull().default('[]'),
    /** JSON: [{ operation, responsible, tool }] */
    castingChecks: text('casting_checks').notNull().default('[]'),
    /** JSON: [{ operation, place, time }] */
    postOperations: text('post_operations').notNull().default('[]'),
    finalInspection: text('final_inspection').notNull().default(''),
    packagingInstructions: text('packaging_instructions').notNull().default(''),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [
    /** Termékenként EGY adatlap — a v3-ban ezt csak az alkalmazás tartotta be. */
    uniqueIndex('datasheet_product_idx').on(t.productId),
  ]
)

// ---------------------------------------------------------------------------
// filled_forms — kitöltött űrlapok (MOHU szállítólevél, Intermetal nyilatkozat).
// ---------------------------------------------------------------------------
export const filledForms = sqliteTable(
  'filled_forms',
  {
    id: text('id').primaryKey(),
    formType: text('form_type').notNull().default(''),
    title: text('title').notNull().default(''),
    /** JSON: az űrlap változó mezői. */
    data: text('data').notNull().default('{}'),
    createdAt: text('created_at').notNull().default(nowDefault),
    updatedAt: text('updated_at').notNull().default(nowDefault),
  },
  (t) => [index('filled_forms_type_idx').on(t.formType)]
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
  customers: 'Customer',
  products: 'Product',
  materials: 'Material',
  tools: 'Tool',
  machines: 'Machine',
  machineMaintenance: 'MachineMaintenance',
  orders: 'Order',
  deliveryNotes: 'DeliveryNote',
  inventoryItems: 'InventoryItem',
  inventoryTransactions: 'InventoryTransaction',
  productionShifts: 'ProductionShift',
  productionDefects: 'ProductionDefect',
  productionLogs: 'ProductionLog',
  machinePlanningAssignments: 'MachinePlanningAssignment',
  machinePlanningLog: 'MachinePlanningLogEntry',
  documentTemplates: 'DocumentTemplate',
  templateBindings: 'TemplateBinding',
  documentTemplateVersions: 'DocumentTemplateVersion',
  messages: 'Message',
  quotes: 'Quote',
  priceLists: 'PriceList',
  productDatasheets: 'ProductDatasheet',
  filledForms: 'FilledForm',
} as const
