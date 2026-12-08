/**
 * Magyar audit-címkék — SZERVEROLDALON.
 *
 * A v3.5.1-ben ez a fájl a kliensen élt (`src/lib/auditLog.ts`), ezért a napló
 * gépenként eltérhetett: aki régebbi bundle-t futtatott, más címkét látott
 * ugyanarra a mezőre. Innentől a szerver rendereli a szöveget EGYSZER, a
 * bejegyzés írásakor, és a kliens csak kiírja.
 *
 * A MEZŐCÍMKÉK innen a `@produktivpro/contracts`-ba költöztek (`fieldLabels.ts`),
 * mert az ütközés-dialógus is ugyanezekről a mezőkről beszél a felhasználóval —
 * egy szótár, két fogyasztó. Itt maradt az entitás- és művelet-címke, ami
 * szerver-fogalom.
 *
 * SZABÁLY: az entitás- és művelet-készlet EGYETLEN forrása a `db/schema.ts`
 * (`AUDIT_ENTITY_TYPES`, `AUDIT_ACTIONS`). Itt csak címkézünk — a halmazt nem
 * deklaráljuk újra. A címke-térképek TELJESEK (`Record<...>`, nem `Partial`),
 * így új entitás vagy művelet felvétele fordítási hibát ad, nem néma `String(x)`
 * fallbacket.
 */
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from '../db/schema.js'

// A MEZŐCÍMKÉK a szerződés-csomagba költöztek: az ütközés-dialógus (kliens) és
// a Változásnapló (szerver) UGYANAZT a szótárt olvassa.
export { fieldLabelFor, displayValue } from '@produktivpro/contracts'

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
  frissites: 'Verzió-frissítés',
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

/** Magyar címke az entitás-típushoz. */
export function entityLabelFor(type: AuditEntityType): string {
  return ENTITY_LABELS[type]
}

/** Magyar címke a művelethez. */
export function actionLabelFor(action: AuditAction): string {
  return ACTION_LABELS[action]
}
