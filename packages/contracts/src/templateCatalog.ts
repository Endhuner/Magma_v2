/**
 * Sablon-mezőkatalógus, validálás és kitöltés (47. döntés).
 *
 * TISZTA modul — se DB, se szerver: a szerkesztő élő előnézete a böngészőben
 * pontosan ezt futtatja. A mezőlisták a v3.5.1 négy renderelőjének TÉNYLEGES
 * szótárából jönnek (2026-08-29-i felmérés) — a v3-ban négy renderelő négy
 * különböző készlettel dolgozott, és SEMMI nem ellenőrizte az egyezést; a
 * leváltott sablonok között kettő ma is nem-helyettesített helyőrzőt tartalmaz.
 *
 * A nyelvtan ZÁRT: {{mező}}, legfeljebb EGY {{#items}}…{{/items}} szint,
 * {{index}} csak a cikluson belül, {{t.kulcs}} a szótárhoz. Feltétel, formázás,
 * beágyazás NINCS — a 9 létező v3-sablon egyike sem igényelte.
 */
// A `.ts` kiterjesztés SZÁNDÉKOS: a contracts csomag main-je a nyers
// src/index.ts-re mutat — egy .js-specifikátor éles futáskor ERR_MODULE_NOT_FOUND
// (ld. az index.ts fejkommentjét; pontosan ez törte egyszer az npm startot).
import type { DocumentTemplate } from './generated/schema.ts'

export type TemplateKind = DocumentTemplate['kind']

export interface TemplateField {
  /** A helyőrző neve — `{{név}}`. */
  name: string
  /** Magyar címke a szerkesztő beszúró-gombjához. */
  label: string
  /** Mintaérték az élő előnézethez. */
  sample: string
}

export interface TemplateKindCatalog {
  /** Cikluson kívüli mezők (a tétel-mezők a cikluson kívül is érvényesek). */
  fields: TemplateField[]
  /** A {{#items}} cikluson belüli tétel-mezők. Üres = a fajta nem tételes. */
  itemFields: TemplateField[]
}

const f = (name: string, label: string, sample: string): TemplateField => ({ name, label, sample })

/** A feladó (cég) mezői — delivery és CMR közös blokkja. */
const SENDER_FIELDS: TemplateField[] = [
  f('senderName', 'Feladó neve', 'Magma Kft'),
  f('senderAddress', 'Feladó címe', 'H-1211 Budapest, Déli utca 13.'),
  f('senderTaxNumber', 'Feladó adószáma', 'HU10368152-2-43'),
]

const CUSTOMER_FIELDS: TemplateField[] = [
  f('customerName', 'Vevő neve', 'Minta Vevő GmbH'),
  f('customerAddress', 'Vevő teljes címe', 'Musterstraße 1, 70173 Stuttgart'),
  f('customerCity', 'Vevő városa', 'Stuttgart'),
  f('customerCountry', 'Vevő országa', 'Németország'),
  f('customerTaxNumber', 'Vevő adószáma', 'DE123456789'),
]

const DOC_COMMON_FIELDS: TemplateField[] = [
  f('sequenceNumber', 'Sorszám', 'SZL0042'),
  f('referenceNumber', 'Hivatkozási szám', 'SZL0042'),
  f('issueDate', 'Kiállítás dátuma', '2026. 08. 29.'),
  f('deliveryDate', 'Szállítás dátuma', '2026. 08. 29.'),
  f('totalQuantity', 'Összes mennyiség (db)', '1500'),
  f('totalBoxes', 'Összes doboz', '30'),
  f('totalPallets', 'Összes raklap', '2'),
  f('totalWeight', 'Összes bruttó súly (kg)', '480.00'),
  // A KÉT RENDELÉSSZÁM NEVE MEGTÉVESZTŐ, ezért a felirat itt a BEVITELI űrlapot
  // követi (`src/pages/RendelesekPage.tsx`) — az az egyetlen hely, ahol ember
  // írja be őket, tehát az dönti el, mit JELENT a tárolt érték:
  //
  //   order_number      (orderNumber, orderNo) → a VEVŐ száma  (4500123456)
  //   own_order_number  (ownOrderNumber)       → a MIÉNK       (M-2026-014)
  //
  // Korábban mind a hat bejegyzés fordítva állt, a mintaértékekkel együtt. A
  // hiba oka a fájl fejében áll: a mezőlisták a v3 NÉGY renderelőjének
  // szótárából lettek átírva, és „SEMMI nem ellenőrizte az egyezést". A
  // következmény nem elméleti volt: aki a „Saját rendelési szám" feliratra
  // kattintott a szerkesztőben, a VEVŐ számát tette a sajátunk helyére egy
  // olyan bizonylatra, ami a vevőhöz megy. A `templateCatalog.test.ts` most
  // leszögezi a párosítást, hogy ne csúszhasson vissza.
  f('orderNumber', 'Vevő rendelési száma (első tétel)', '4500123456'),
  f('ownOrderNumber', 'Saját rendelési szám (első tétel)', 'M-2026-014'),
  f('productName', 'Termék neve (első tétel)', 'Fedél 42'),
]

const DOC_ITEM_FIELDS: TemplateField[] = [
  f('index', 'Tétel sorszáma', '1'),
  f('orderNumber', 'Vevő rendelési száma', '4500123456'),
  f('ownOrderNumber', 'Saját rendelési szám', 'M-2026-014'),
  f('productName', 'Termék neve', 'Fedél 42'),
  f('designation', 'Megnevezés', 'Alumínium öntvény fedél'),
  f('quantity', 'Mennyiség (db)', '500'),
  f('boxes', 'Dobozok száma', '10'),
  f('pallets', 'Raklapok száma', '1'),
  f('weight', 'Bruttó súly (kg)', '160.00'),
]

export const TEMPLATE_CATALOG: Record<TemplateKind, TemplateKindCatalog> = {
  delivery: {
    fields: [...SENDER_FIELDS, ...CUSTOMER_FIELDS, ...DOC_COMMON_FIELDS],
    itemFields: [
      ...DOC_ITEM_FIELDS,
      f('material', 'Anyag', 'AlSi9Cu3'),
      f('surfaceTreatment', 'Felületkezelés', 'szemcseszórt'),
    ],
  },
  cmr: {
    fields: [
      ...SENDER_FIELDS,
      f('senderCity', 'Feladó városa', 'Budapest'),
      f('senderCountry', 'Feladó országa', 'Magyarország'),
      ...CUSTOMER_FIELDS,
      f('recipientName', 'Címzett neve', 'Minta Vevő GmbH'),
      f('recipientAddress', 'Címzett címe', 'Musterstraße 1'),
      f('recipientCity', 'Címzett városa', 'Stuttgart'),
      f('recipientCountry', 'Címzett országa', 'Németország'),
      f('carrierName', 'Fuvarozó neve', 'Trans Kft.'),
      f('carrierAddress', 'Fuvarozó címe', 'Fuvar u. 2., Győr'),
      f('pickupLocation', 'Felrakodás helye', 'Budapest'),
      f('deliveryLocation', 'Lerakodás helye', 'Stuttgart'),
      f('vehiclePlate', 'Rendszám', 'ABC-123'),
      f('packaging', 'Csomagolás', 'raklap + doboz'),
      f('documentNumber', 'Okmány száma', 'CMR0007'),
      ...DOC_COMMON_FIELDS,
    ],
    itemFields: DOC_ITEM_FIELDS,
  },
  'box-label': {
    fields: [
      f('designation', 'Megnevezés', 'Alumínium öntvény fedél'),
      f('drawingNumber', 'Rajzszám', '42-1234-A'),
      f('piecesPerBox', 'Darab / doboz', '50'),
      f('material', 'Anyag', 'AlSi9Cu3'),
      f('orderNumber', 'Vevő rendelési száma', '4500123456'),
      f('requiredDate', 'Határidő', '2026. 09. 15.'),
      f('customer', 'Vevő', 'Minta Vevő GmbH'),
      f('productNotes', 'Termék-megjegyzés', 'törékeny'),
      f('boxWeight', 'Doboz súlya (kg)', '16.0'),
    ],
    itemFields: [],
  },
  'pallet-label': {
    fields: [
      f('palletIndex', 'Raklap sorszáma', '1'),
      f('totalPallets', 'Összes raklap', '2'),
      f('customerName', 'Vevő neve', 'Minta Vevő GmbH'),
      f('customerCity', 'Vevő városa', 'Stuttgart'),
      f('customerStreet', 'Vevő utcája', 'Musterstraße 1'),
      f('customerPostalCode', 'Vevő irányítószáma', '70173'),
      f('orderNo', 'Vevő rendelési száma', '4500123456'),
      f('drawingNumber', 'Rajzszám', '42-1234-A'),
      f('boxesOnPallet', 'Doboz ezen a raklapon', '15'),
      f('piecesPerBox', 'Darab / doboz', '50'),
      f('totalPieces', 'Darab a raklapon', '750'),
      f('nettoKg', 'Nettó súly (kg)', '210'),
      f('bruttoKg', 'Bruttó súly (kg)', '240'),
    ],
    itemFields: [],
  },
  quote: {
    // Az árajánlat-PDF egy KÉSŐBBI kör — a katalógus-bejegyzés a validálás
    // teljessége miatt létezik; a betöltője (5. feladat) tipizált hibát dob.
    fields: [
      f('number', 'Árajánlat száma', 'AJ-2026-003'),
      f('customerName', 'Vevő neve', 'Minta Vevő GmbH'),
      f('contactName', 'Kapcsolattartó', 'Max Muster'),
      f('rfqNumber', 'RFQ szám', 'RFQ-778'),
      f('issueDate', 'Kiállítás dátuma', '2026. 08. 29.'),
      f('validityDays', 'Érvényesség (nap)', '30'),
      f('paymentTerms', 'Fizetési feltétel', '30 nap'),
      f('incoterms', 'Incoterms', 'DAP Stuttgart'),
      f('material', 'Anyag', 'AlSi9Cu3'),
      f('notes', 'Megjegyzés', 'Szerszámköltség külön tételben'),
    ],
    itemFields: [],
  },
}

/* ------------------------------------------------------------------ *
 * Nyelvtan
 * ------------------------------------------------------------------ */

const PLACEHOLDER_RE = /\{\{([^{}]*)\}\}/g
// Szóköz-toleráns: {{ #items }}/{{ /items }} is érvényes vezérlőjel — a v3-ban
// az összes többi mező-helyőrző trimmel, a ciklusjelnek sem szabad kivételnek lennie.
const LOOP_RE = /\{\{\s*#items\s*\}\}([\s\S]*?)\{\{\s*\/items\s*\}\}/

/** A body ÖSSZES helyőrzője, trimmelve, előfordulási sorrendben (duplikátumokkal). */
export function extractPlaceholders(body: string): string[] {
  const out: string[] = []
  for (const m of body.matchAll(PLACEHOLDER_RE)) out.push(m[1].trim())
  return out
}

/** A supports_items a body-ból SZÁMOLT érték, nem kézi kapcsoló (47. döntés). */
export function deriveSupportsItems(body: string): boolean {
  return /\{\{\s*#items\s*\}\}/.test(body)
}

export interface TemplateIssue {
  placeholder: string
  message: string
}

/**
 * A mentéskori validálás magja: ismeretlen helyőrző, rossz ciklus vagy hiányzó
 * szótárkulcs → hiba. Ez fogta volna meg a v1-es CMR-sablon hibáját, ami miatt
 * a _v2 másolat született.
 */
export function validateTemplateBody(
  kind: TemplateKind,
  body: string,
  translations: Record<string, Record<string, string>>,
): TemplateIssue[] {
  const issues: TemplateIssue[] = []
  const cat = TEMPLATE_CATALOG[kind]
  const known = new Set([...cat.fields, ...cat.itemFields].map((field) => field.name))

  const opens = (body.match(/\{\{\s*#items\s*\}\}/g) ?? []).length
  const closes = (body.match(/\{\{\s*\/items\s*\}\}/g) ?? []).length
  if (opens !== closes) {
    issues.push({ placeholder: '#items', message: 'A {{#items}}/{{/items}} páros hiányos.' })
  } else if (opens > 1) {
    issues.push({ placeholder: '#items', message: 'Legfeljebb egy {{#items}} ciklus engedett.' })
  } else if (opens === 1 && cat.itemFields.length === 0) {
    issues.push({ placeholder: '#items', message: 'Ez a sablonfajta nem tételes — {{#items}} itt nem használható.' })
  } else if (opens === 1 && !LOOP_RE.test(body)) {
    issues.push({ placeholder: '#items', message: 'A {{/items}} megelőzi a {{#items}}-t.' })
  }

  /** A cikluson KÍVÜLI rész — az {{index}} csak belül érvényes. */
  const outside = opens === 1 && closes === 1 ? body.replace(LOOP_RE, '') : body

  for (const raw of new Set(extractPlaceholders(body))) {
    if (raw === '#items' || raw === '/items') continue
    if (raw === 'index') {
      if (extractPlaceholders(outside).includes('index')) {
        issues.push({ placeholder: 'index', message: 'Az {{index}} csak a {{#items}} cikluson belül érvényes.' })
      }
      continue
    }
    if (raw.startsWith('t.')) {
      const key = raw.slice(2).trim()
      // Object.hasOwn — a `key in translations` átengedné az Object.prototype
      // örökölt tagjait (pl. {{t.toString}} üres szótárral is "létező" kulcsnak látszana).
      if (!Object.hasOwn(translations, key)) {
        issues.push({ placeholder: raw, message: `Hiányzó szótár-kulcs: ${key}` })
      }
      continue
    }
    if (!known.has(raw)) {
      issues.push({ placeholder: raw, message: `Ismeretlen helyőrző: ${raw}` })
    }
  }
  return issues
}

/* ------------------------------------------------------------------ *
 * Kitöltés
 * ------------------------------------------------------------------ */

export interface TemplateRenderData {
  fields: Record<string, string | number>
  items?: Array<Record<string, string | number>>
}

/** Magyar-nyelvű alias → kanonikus (kisbetűs) nyelvkód. */
const LANGUAGE_ALIASES: Record<string, string> = {
  magyar: 'hu',
  angol: 'en',
  német: 'de',
  nemet: 'de',
}

/**
 * Nyelvkód normalizálása kis-nagybetűtől függetlenül: trim, kisbetűsítés,
 * majd a magyar-nyelvű aliasok (`Magyar`/`Angol`/`Német`/`Nemet`) kanonikus
 * kódra képezése. A valós migrált adaton a `customers.language` SOSEM
 * kisbetűs (`EN`/`HU`/`Magyar`) — enélkül a `fillTemplate` alábbi kulcs-
 * keresése mindig hu-ra esett vissza, a nyelvtől függetlenül.
 *
 * Üres bemenet üres marad — ez a "nincs nyelv beállítva" állapot, nem hiba;
 * a `fillTemplate` erre is a hu-fallbackot alkalmazza, akárcsak eddig.
 * Ismeretlen (nem alias, nem kanonikus) érték változatlanul, csak
 * normalizálva jön vissza — a szótár-keresés úgyis hu-ra esik, ha a kulcs
 * nem létezik (az ETL-oldali szigorúbb ellenőrzés a scripts/migrate-v1.ts-ben
 * van, ez itt egy tiszta, oldalhatás nélküli segédfüggvény).
 *
 * Egyetlen forrás: az ETL (scripts/migrate-v1.ts) és a Vevők-panel UI-ja is
 * ezt hívja — nincs második másolat az alias-listából.
 */
export function normalizeLanguage(raw: string): string {
  const normalized = raw.trim().toLowerCase()
  return normalized === '' ? '' : (LANGUAGE_ALIASES[normalized] ?? normalized)
}

/**
 * MINDEN behelyettesített érték ezen megy át. Üres/hiányzó érték kötőjel —
 * a v3 renderelők `|| '-'` konvenciója.
 */
export function escapeTemplateValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '-'
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    // Az adatban szereplő literális '{{' hatástalanítása: a ciklus-kör kimenetét
    // a záró mező-kör újra pásztázza, és e nélkül a felhasználói szövegben álló
    // '{{index}}' másodszor is helyettesítődne. A &#123; ugyanúgy néz ki nyomtatva.
    .replaceAll('{{', '&#123;&#123;')
}

function fillSection(section: string, values: Record<string, string | number>): string {
  return section.replace(PLACEHOLDER_RE, (whole, raw: string) => {
    const name = raw.trim()
    // A szótár- és ciklusjelek nem mező-helyőrzők — azokat nem ez a kör kezeli.
    if (name.startsWith('t.') || name === '#items' || name === '/items') return whole
    return escapeTemplateValue(values[name])
  })
}

/**
 * A zárt nyelvtan kiértékelése, ebben a sorrendben:
 *  1. szótár ({{t.kulcs}}) — a kért nyelv, fallback hu (46. döntés),
 *  2. az EGY {{#items}} ciklus — tételenként a tétel-mezők + a közös mezők,
 *  3. a maradék mezők; ami így sem ismert: kötőjel.
 */
export function fillTemplate(
  body: string,
  translations: Record<string, Record<string, string>>,
  language: string,
  data: TemplateRenderData,
): string {
  const lang = normalizeLanguage(language)
  let html = body.replace(/\{\{\s*t\.([^{}]+)\}\}/g, (_whole, rawKey: string) => {
    const entry = translations[rawKey.trim()]
    return escapeTemplateValue(entry?.[lang] ?? entry?.hu)
  })
  html = html.replace(LOOP_RE, (_whole, section: string) =>
    (data.items ?? [])
      .map((item, i) => fillSection(section, { ...data.fields, ...item, index: i + 1 }))
      .join(''),
  )
  return fillSection(html, data.fields)
}
