/**
 * Magyar audit-címkék — SZERVEROLDALON.
 *
 * A v3.5.1-ben ez a fájl a kliensen élt (`src/lib/auditLog.ts`), ezért a napló
 * gépenként eltérhetett: aki régebbi bundle-t futtatott, más címkét látott
 * ugyanarra a mezőre. Innentől a szerver rendereli a szöveget EGYSZER, a
 * bejegyzés írásakor, és a kliens csak kiírja.
 *
 * SZABÁLY: az entitás- és művelet-készlet EGYETLEN forrása a `db/schema.ts`
 * (`AUDIT_ENTITY_TYPES`, `AUDIT_ACTIONS`). Itt csak címkézünk — a halmazt nem
 * deklaráljuk újra. A címke-térképek TELJESEK (`Record<...>`, nem `Partial`),
 * így új entitás vagy művelet felvétele fordítási hibát ad, nem néma `String(x)`
 * fallbacket.
 */
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from '../db/schema.js'

export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number]
export type AuditAction = (typeof AUDIT_ACTIONS)[number]

/** Entitás-típus → magyar címke. */
const ENTITY_LABELS: Record<AuditEntityType, string> = {
  user: 'Felhasználó',
  customer: 'Vevő',
  product: 'Termék',
  order: 'Rendelés',
  machine: 'Gép',
  material: 'Anyag',
  tool: 'Eszköz',
  shift: 'Műszak',
  defect: 'Selejt',
  machinePlanning: 'Géptervezés',
  inventory: 'Készlet',
  inventoryTransaction: 'Készletmozgás',
  deliveryNote: 'Szállítólevél',
  documentTemplate: 'Dokumentum-sablon',
  templateBinding: 'Sablon-hozzárendelés',
  maintenance: 'Karbantartás',
  quote: 'Árajánlat',
  priceList: 'Árlista',
  attendancePunch: 'Jelenléti sáv',
  leaveRequest: 'Szabadság-kérelem',
  appSetting: 'Beállítás',
  trash: 'Lomtár',
  message: 'Üzenet',
  productDatasheet: 'Termék-adatlap',
  filledForm: 'Kitöltött űrlap',
}

/** Művelet → magyar címke. */
const ACTION_LABELS: Record<AuditAction, string> = {
  create: 'Létrehozás',
  update: 'Módosítás',
  delete: 'Törlés',
  restore: 'Visszaállítás',
  status: 'Státusz-váltás',
  login: 'Belépés',
  punchIn: 'Érkezés',
  punchOut: 'Távozás',
  bulkImport: 'Tömeges import',
  bulkDelete: 'Csoportos törlés',
}

/**
 * Minden entitásnál ugyanazt jelentő mezők. Az entitás-specifikus térkép
 * felülírhatja (pl. a `name` a vevőnél is 'Név', de a terméknél 'Termék').
 */
const COMMON_FIELD_LABELS: Record<string, string> = {
  id: 'Azonosító',
  name: 'Név',
  notes: 'Megjegyzés',
  note: 'Megjegyzés',
  status: 'Státusz',
  active: 'Aktív',
  createdAt: 'Létrehozva',
  updatedAt: 'Módosítva',
}

/**
 * Entitás-specifikus mezőcímkék. Szándékosan `Partial`: nem minden entitásnak
 * van saját szótára (a `COMMON_FIELD_LABELS` és a mezőnév a visszaesés).
 */
const FIELD_LABELS: Partial<Record<AuditEntityType, Record<string, string>>> = {
  tool: {
    partNumber: 'Cikkszám',
    name: 'Termék megnevezése',
    manufacturer: 'Gyártó',
    size: 'Méret',
    location: 'Elhelyezés',
    stock: 'Készlet',
    unit: 'Egység',
    price: 'Ár',
    currency: 'Pénznem',
    purchasedAt: 'Beszerzés ideje',
    suppliers: 'Beszerzési helyek',
  },
  order: {
    customerId: 'Vevő',
    customerNameSnapshot: 'Vevő neve (rögzített)',
    productId: 'Termék',
    productName: 'Termék / rajzszám',
    designation: 'Megnevezés',
    ownOrderNumber: 'Saját rendelési szám',
    material: 'Anyag',
    orderNumber: 'Rendelési szám',
    amountPc: 'Mennyiség (db)',
    orderDate: 'Rendelés dátuma',
    requiredDate: 'Igényelt dátum',
    pickupDate: 'Elszállítás dátuma',
    invoiced: 'Számlázva',
    ready: 'Készre jelentve',
    surfaceTreatment: 'Felületkezelés',
    boxesCount: 'Dobozok száma',
    palletsCount: 'Raklapok száma',
    piecesPerBox: 'Db / doboz',
    grossWeightKg: 'Bruttó súly (kg)',
    requiredMaterialKg: 'Anyagigény (kg)',
    plannedProductionHours: 'Tervezett óra',
    deliveryNote: 'Szállítólevél',
    cmr: 'CMR',
    // Az Etikett-áttekintő kézi pipái (10. terv 6. feladat). Enélkül a
    // Változásnapló a nyers angol mezőnevet írta ki egy magyar listában.
    labelDoneAt: 'Etikett kész',
    palletLabelDoneAt: 'Raklapcímke kész',
  },
  customer: {
    language: 'Nyelv',
    city: 'Város',
    postalCode: 'Irányítószám',
    street: 'Utca',
    country: 'Ország',
    fullAddress: 'Teljes cím',
    taxNumber: 'Adószám',
    email: 'E-mail',
  },
  product: {
    customerId: 'Vevő',
    drawingNumber: 'Rajzszám',
    productName: 'Termék',
    nestCount: 'Fészekszám',
    weightPerPiece: 'Súly / db',
    material: 'Anyag',
    surfaceTreatment: 'Felületkezelés',
    cycleTime: 'Ciklusidő',
    postProcessingTime: 'Utómunka idő',
    postProcessing: 'Utómunka',
    boxSize: 'Dobozméret',
    piecesPerBox: 'Db / doboz',
    boxesPerPallet: 'Doboz / raklap',
    articleNumber: 'Cikkszám',
    warehouse: 'Raktár',
    spruWeight: 'Fröccsöntési hulladék (g)',
    autoUpdateInventory: 'Automatikus készlet',
    lowStockThreshold: 'Alacsony készlet küszöb',
    labelTemplate: 'Címke-sablon',
  },
  shift: {
    date: 'Dátum',
    shift: 'Műszak',
    shotsCount: 'Lövésszám',
    producedQuantity: 'Gyártott db',
    machineId: 'Gép',
  },
  defect: {
    date: 'Dátum',
    quantity: 'Mennyiség (db)',
    reason: 'Indok',
  },
  machine: {
    serialNumber: 'Sorozatszám',
    type: 'Típus',
    capacity: 'Kapacitás',
    photoUrl: 'Fénykép',
  },
  user: {
    email: 'E-mail',
    role: 'Szerep',
    pinHash: 'PIN',
    lastLoginAt: 'Utolsó belépés',
  },
  material: {
    type: 'Típus',
    supplier: 'Szállító',
    unitPrice: 'Egységár',
    unit: 'Mértékegység',
  },
  inventory: {
    productName: 'Termék',
    drawingNumber: 'Rajzszám',
    customerId: 'Vevő',
    quantity: 'Készlet (db)',
    location: 'Raktár',
    itemType: 'Tétel típusa',
  },
  inventoryTransaction: {
    productId: 'Termék',
    quantity: 'Mennyiség (db)',
    direction: 'Irány',
    reason: 'Indok',
  },
  // A jegy mezői a v4 OSZLOPNEVEIVEL (`db/schema.ts` deliveryNotes) — a diff a
  // nyers sort kapja, tehát csak ezekre talál címkét. A korábbi térkép a v3
  // neveire volt írva (`number`, `kind`, `customerId`), amiket a v4 nem ír:
  // a sorszám-pecsételés `sequenceNumber` mezője emiatt NYERS ANGOL néven
  // jelent meg a Változásnaplóban.
  deliveryNote: {
    type: 'Jegy típusa',
    sequenceNumber: 'Sorszám',
    // Pillanatkép a kiállításkori vevőről (0007) — a jelölővel együtt.
    customer: 'Vevő (kiállításkori)',
    customerAddress: 'Vevő címe (kiállításkori)',
    customerCity: 'Vevő városa (kiállításkori)',
    customerCountry: 'Vevő országa (kiállításkori)',
    customerTaxNumber: 'Vevő adószáma (kiállításkori)',
    customerLanguage: 'Vevő nyelve (kiállításkori)',
    customerSnapshotAt: 'Pillanatkép ideje',
    // A feladó (saját cég) pillanatképe (0008).
    senderName: 'Feladó neve (kiállításkori)',
    senderAddress: 'Feladó címe (kiállításkori)',
    senderCity: 'Feladó városa (kiállításkori)',
    senderCountry: 'Feladó országa (kiállításkori)',
    senderTaxNumber: 'Feladó adószáma (kiállításkori)',
    // Sablon-kötés: a kiállításkor befagyasztott sablon és verziója.
    templateId: 'Sablon',
    templateVersion: 'Sablon verziója',
    orderIds: 'Rendelések',
    fileName: 'Fájlnév',
    exportDate: 'Export dátuma',
    exportData: 'Export adat',
    issueDate: 'Kiállítás dátuma',
    linkedNoteId: 'Párosított jegy',
    shippedQuantities: 'Szállított mennyiségek',
    extraItems: 'Egyéb tételek',
    recipient: 'Címzett',
  },
  documentTemplate: {
    kind: 'Sablon típusa',
    body: 'Sablon tartalma',
  },
  templateBinding: {
    templateId: 'Sablon',
    customerId: 'Vevő',
    productId: 'Termék',
  },
  maintenance: {
    machineId: 'Gép',
    date: 'Dátum',
    kind: 'Karbantartás típusa',
    cost: 'Költség',
  },
  // 12. terv 1. feladata: a `validUntil`, `total` és `currency` mezőnév nem
  // létezik a `quotes` táblában — a Változásnapló nyers oszlopneveket írt volna
  // ki. A `customerId` viszont LÉTEZIK (schema.ts, indexelve), ezért marad.
  // A többi a ténylegesen írt mező (a számolt oszlopok nem tárolódnak, 70. döntés).
  quote: {
    customerId: 'Vevő',
    customerName: 'Vevő',
    number: 'Hivatkozás',
    items: 'Tételsorok',
    calc: 'Ajánlat-paraméterek',
    notes: 'Megjegyzés',
    validityDays: 'Érvényesség (nap)',
  },
  priceList: {
    customerId: 'Vevő',
    productId: 'Termék',
    unitPrice: 'Egységár',
    currency: 'Pénznem',
    validFrom: 'Érvényes ettől',
  },
  attendancePunch: {
    employeeId: 'Dolgozó',
    workDate: 'Munkanap',
    inAt: 'Érkezés',
    outAt: 'Távozás',
    source: 'Forrás',
  },
  leaveRequest: {
    employeeId: 'Dolgozó',
    fromDate: 'Kezdet',
    toDate: 'Vég',
    decidedAt: 'Elbírálva',
  },
  appSetting: {
    key: 'Kulcs',
    value: 'Érték',
  },
  trash: {
    entityType: 'Elem típusa',
    entityName: 'Elem neve',
    deletedBy: 'Törölte',
    deletedAt: 'Törlés ideje',
  },
  message: {
    kind: 'Fajta',
    body: 'Szöveg',
    fromUserName: 'Feladó',
    toUserName: 'Címzett',
    orderLabel: 'Rendelés',
    readAt: 'Olvasva',
    doneAt: 'Elvégezve',
  },
  productDatasheet: {
    productId: 'Termék',
    docId: 'Dokumentum-azonosító',
    effectiveDate: 'Érvényes ettől',
    preparedBy: 'Készítette',
    checkedBy: 'Ellenőrizte',
    approvedBy: 'Jóváhagyta',
    machineSettings: 'Gépbeállítások',
    castingChecks: 'Öntési ellenőrzések',
    postOperations: 'Utómunkák',
    finalInspection: 'Végellenőrzés',
    packagingInstructions: 'Csomagolási utasítás',
  },
  filledForm: {
    formType: 'Űrlap típusa',
    title: 'Cím',
    data: 'Kitöltött mezők',
  },
}

/** Magyar címke az entitás-típushoz. */
export function entityLabelFor(type: AuditEntityType): string {
  return ENTITY_LABELS[type]
}

/** Magyar címke a művelethez. */
export function actionLabelFor(action: AuditAction): string {
  return ACTION_LABELS[action]
}

/** Magyar címke egy mezőhöz: entitás-specifikus → közös → maga a mezőnév. */
export function fieldLabelFor(entityType: AuditEntityType, field: string): string {
  return FIELD_LABELS[entityType]?.[field] ?? COMMON_FIELD_LABELS[field] ?? field
}

/**
 * Egy érték rövid, olvasható alakja a naplótáblához.
 *
 * A `null`/`undefined`/üres mind `—`, hogy a „volt érték → nincs érték" váltás
 * egyértelmű legyen. A hosszú szövegek 80 karakternél csonkolódnak.
 */
export function displayValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'boolean') return v ? 'Igen' : 'Nem'
  if (typeof v === 'number') return Number.isFinite(v) ? v.toLocaleString('hu-HU') : '—'
  if (typeof v === 'string') return v.length > 80 ? `${v.slice(0, 77)}…` : v
  try {
    const s = JSON.stringify(v)
    if (s === undefined) return '—'
    return s.length > 80 ? `${s.slice(0, 77)}…` : s
  } catch {
    // ponytail: szándékos — körkörös objektumot nem naplózunk, a '—' elég.
    return '—'
  }
}
