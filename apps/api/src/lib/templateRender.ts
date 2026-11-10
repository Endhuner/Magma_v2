/**
 * Sablon-feloldás és entitás-betöltők (spec 3.4, 46+49–50. döntés).
 *
 * A feloldás EGY lekérdezés: customer > product > default, determinisztikusan.
 * A betöltő fajtánként tudja, milyen adat-erdő kell a katalógus mezőihez.
 * A kitöltés maga a contracts `fillTemplate`-je — a szerkesztő előnézete
 * ugyanazt futtatja a böngészőben.
 */
import { getSqlite } from '../db/connection.js'
// A feladó (cég) egyetlen forrása az `appSettings.ts` — ott van az írási útja
// (validálás), itt csak használjuk. A meglévő hívók kedvéért újraexportáljuk.
export { companyInfo } from './appSettings.js'
import { companyInfo } from './appSettings.js'
import {
  fillTemplate,
  labelSheetCss,
  lapAlapCss,
  marginCss,
  packagingForShipment,
  pageCss,
  racsMeret,
  type PermissionResource,
  type TemplateKind,
  type TemplateRenderData,
} from '@produktivpro/contracts'
import { NotFoundError, ValidationError } from './errors.js'

type Row = Record<string, unknown>

/* ------------------------------------------------------------------ *
 * Segédek
 * ------------------------------------------------------------------ */

/** ISO dátum → `2026. 08. 29.` (determinisztikus, TZ-független). */
export function formatHuDate(iso: string | null | undefined): string {
  if (typeof iso !== 'string') return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return m === null ? iso : `${m[1]}. ${m[2]}. ${m[3]}.`
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string' || value === '') return {}
  try {
    const parsed = JSON.parse(value) as unknown
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {}
  } catch {
    // ponytail: szándékos — a v3-ból örökölt sérült JSON ne buktassa a nyomtatást.
    return {}
  }
}

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value)
}

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/* ------------------------------------------------------------------ *
 * Feloldás
 * ------------------------------------------------------------------ */

export interface ResolvedTemplate {
  id: string
  kind: TemplateKind
  name: string
  body: string
  styles: string
  layout: Record<string, unknown>
  translations: Record<string, Record<string, string>>
  supportsItems: boolean
}

/** SZABÁLY (spec 3.4): customer > product > default — EGY lekérdezés. */
export function resolveTemplate(
  kind: TemplateKind,
  scopeIds: { customerId?: string | null; productId?: string | null },
): ResolvedTemplate {
  const row = getSqlite()
    .prepare(
      `SELECT t.id, t.kind, t.name, t.body, t.styles, t.layout, t.translations, t.supports_items AS supportsItems
         FROM template_bindings b
         JOIN document_templates t ON t.id = b.template_id
        WHERE b.kind = ?
          AND ((b.scope = 'customer' AND b.scope_id = ?)
            OR (b.scope = 'product' AND b.scope_id = ?)
            OR b.scope = 'default')
        ORDER BY CASE b.scope WHEN 'customer' THEN 0 WHEN 'product' THEN 1 ELSE 2 END
        LIMIT 1`,
    )
    // A '= NULL' SQL-ben soha nem igaz — pontosan ez kell: null scope nem találhat kötést. Ne „javítsd" IS NULL-ra.
    .get(kind, scopeIds.customerId ?? null, scopeIds.productId ?? null) as Row | undefined
  if (row === undefined) {
    throw new NotFoundError(
      `Nincs sablon ehhez a fajtához: ${kind}. Hozz létre egyet a Sablonok képernyőn, és jelöld ki alapértelmezettnek.`,
    )
  }
  return {
    id: str(row.id),
    kind: row.kind as TemplateKind,
    name: str(row.name),
    body: str(row.body),
    styles: str(row.styles),
    layout: parseJsonObject(row.layout),
    translations: parseJsonObject(row.translations) as Record<string, Record<string, string>>,
    supportsItems: Boolean(row.supportsItems),
  }
}

/* ------------------------------------------------------------------ *
 * Betöltők
 * ------------------------------------------------------------------ */

export interface TemplatePrintJob {
  template: ResolvedTemplate
  /**
   * A dokumentum nyelve (46. döntés). Ha `languageLocked` áll, EZ a rögzített
   * nyelv, és a hívó nem bírálhatja felül; egyébként felülbírálható.
   */
  language: string
  /**
   * A jegy már sorszámot kapott — bizonylat. Pecsételt dokumentumon a kérés
   * `overrides` mezője tilos (4.3.1, P2): az újranyomtatásnak a kiadott
   * papírral kell egyeznie. Címke-fajtáknál mindig false (nincs pecsét).
   */
  stamped: boolean
  /**
   * A nyelv a kiállításkor rögzült (van befagyasztott nyelv vagy
   * pillanatkép-jelölő) — a kérés `language` mezője nem térhet el tőle.
   */
  languageLocked: boolean
  /** Dokumentum-fajták adata. Címkéknél a `labels` a mérvadó. */
  data: TemplateRenderData
  /** Címke-fajták: címkénként egy adat-készlet (dobozonként / raklaponként). */
  labels: Array<{ fields: Record<string, string | number> }> | null
  /** delivery/cmr: a jegy, aminek sorszám jár (50. döntés). Címkénél null. */
  sequenceEntityId: string | null
  /**
   * Nem fatális, de KIMONDANDÓ észrevételek a papírról — a `generate-pdf`
   * válaszának `warnings` mezőjébe kerülnek, ahonnan a UI toastot mutat.
   * Ugyanaz a csatorna, amit az archiválás hibája használ.
   */
  warnings: string[]
}

/**
 * A címkére kerülő érték: ELSŐSORBAN a rendelésen BEFAGYASZTOTT adat,
 * tartalékként a termék MAI adata (a 0005 / 0012 migráció előtti sorokhoz).
 *
 * `null` = nem tudjuk. A hívó ilyenkor ÜRESEN hagyja a mezőt (a `fillTemplate`
 * kötőjelet ír), nem gyárt számot: se a doboz-címke „0 db/doboz"-a, se a
 * raklap-címke csendes 1-gyel szorzása nem igaz állítás, és a kettő EGYAZON
 * nyomtatásból két különböző számot adott.
 */
function fagyasztottSzam(...jeloltek: unknown[]): number | null {
  for (const raw of jeloltek) {
    if (raw === null || raw === undefined) continue
    const n = Number(raw)
    if (Number.isFinite(n) && n > 0) return n
  }
  return null
}

/**
 * Fajtánként az a TELJES jog-lista, ami a nyomtatáshoz kell — ÉS-kapcsolatban.
 *
 * Miért itt és nem a route-ban? Mert a lista a betöltő SELECT-jeinek a
 * párja: aki új fajtát vagy új JOIN-t vesz fel, az itt, két sorral lejjebb
 * teszi — a route-ban ülő táblázat egy hónap múlva már elcsúszna a
 * betöltőtől. A DÖNTÉST viszont nem ez hozza: a hívó szintjeit a route
 * ellenőrzi (`routes/pdf.ts`), így a betöltők tiszta adat-összeállítók
 * maradnak, jogosultság-paraméter nélkül (a `templateRender.test.ts` sem
 * kényszerül munkamenetet színlelni).
 *
 * KÉT MODELL, FAJTÁNKÉNT MÁS — ez a 2. kör döntése (az F1 utókövetése):
 *
 * 1) CÍMKE = KÉPESSÉG (`pdf-label`, magában). A műhely nyomtatja a doboz- és
 *    raklapcímkét — ez a munka része, nem kivétel. Az F1 utáni állapotban
 *    viszont nem tudta: a címkéhez `orders`+`products`+`customers`+
 *    `templates` olvasás kellett, ami MEGNYITOTTA volna a listákat is. Az
 *    ár (a teljes vevő- és rendelés-törzs) nagyobb volt, mint a papíron
 *    lévő adat. Ezért a címke-út belső olvasásait MAGA a művelet engedi meg.
 *
 *    Mit ad ki a doboz-címke: megnevezés, rajzszám, db/doboz, anyag,
 *    rendelésszám, határidő, termék-megjegyzés, doboz-súly és a vevő NEVE.
 *    A nevet a kezelő amúgy is látja a kioszk-rácson. Cím és adószám NINCS
 *    rajta.
 *
 *    FIGYELEM — a RAKLAP-címke ennél többet ad: a `loadLabelJob` a
 *    raklapcellákba a vevő `city`/`street`/`postalCode` mezőjét is beírja
 *    (szállítási cím: ettől talál oda a raklap). Adószám ott sincs. Ez
 *    tudatos: a raklapcímkét a műhely ragasztja fel, tehát a kezelő a
 *    papíron úgyis olvassa. Aki ezt nem akarja megadni, annak a
 *    `pdf-label`-t kell `none`-ra tennie — nincs félút.
 *
 * 2) DOKUMENTUM = KÉPESSÉG **ÉS** LISTA-JOG (`pdf-document` + `orders` +
 *    `customers` + `templates`). A szállítólevélen és a CMR-en a vevő
 *    TELJES CÍME és ADÓSZÁMA szerepel — az az adat, amiért az F1 egyáltalán
 *    megszületett. Itt semmi nem lazul.
 *
 * A `templates` a dokumentum-ágon marad: a sablon TÖRZSE is kiadott adat,
 * azt a `resolveTemplate` minden fajtánál beolvassa. A cég saját fejléce
 * (`companyInfo`, app_settings) szándékosan nincs a listán — az a feladó
 * saját adata, nem harmadik félé.
 */
export const KIND_READS: Record<TemplateKind, readonly PermissionResource[]> = {
  // loadNoteJob: delivery_notes → orders → customers (cím + adószám a papíron)
  delivery: ['pdf-document', 'orders', 'customers', 'templates'],
  cmr: ['pdf-document', 'orders', 'customers', 'templates'],
  // loadLabelJob: orders → products → customers — a KÉPESSÉG engedi (ld. fent)
  'box-label': ['pdf-label'],
  'pallet-label': ['pdf-label'],
  // Betöltője még nincs (400-zal elszáll), de zárva bukunk: ha megszületik,
  // a jog már megvan hozzá, nem utólag kell észbe kapni. Az árajánlat
  // kereskedelmi papír (vevő + ár), tehát a DOKUMENTUM-ág szabálya alá esik —
  // nem a címkéé.
  quote: ['pdf-document', 'orders', 'customers', 'templates'],
}

export function loadTemplateJob(kind: TemplateKind, entityId: string): TemplatePrintJob {
  switch (kind) {
    case 'delivery':
    case 'cmr':
      return loadNoteJob(kind, entityId)
    case 'box-label':
    case 'pallet-label':
      return loadLabelJob(kind, entityId)
    case 'quote':
      throw new ValidationError(
        'Az árajánlat-PDF egy későbbi körben készül el — a sablonfajta már létezik, betöltője még nincs.',
      )
  }
}

/**
 * A jegyre a pecsételéskor kötött sablon-ÁLLAPOT a verziótörténetből
 * (`document_template_versions`), vagy `null`, ha a jegy kötetlen (örökölt)
 * vagy a hivatkozott verziósor hiányzik — ilyenkor a hívó a mai feloldásra
 * (`resolveTemplate`) esik vissza, pontosan a kötés előtti viselkedésre.
 */
function stampedTemplate(
  kind: TemplateKind,
  templateId: string,
  version: unknown,
): ResolvedTemplate | null {
  const v = Number(version)
  if (templateId === '' || !Number.isFinite(v)) return null
  const row = getSqlite()
    .prepare(
      `SELECT name, body, styles, layout, translations, supports_items AS supportsItems
         FROM document_template_versions WHERE template_id = ? AND version = ?`,
    )
    .get(templateId, v) as Row | undefined
  if (row === undefined) return null
  return {
    id: templateId,
    kind,
    name: str(row.name),
    body: str(row.body),
    styles: str(row.styles),
    layout: parseJsonObject(row.layout),
    translations: parseJsonObject(row.translations) as Record<string, Record<string, string>>,
    supportsItems: Boolean(row.supportsItems),
  }
}

function loadNoteJob(kind: 'delivery' | 'cmr', noteId: string): TemplatePrintJob {
  const s = getSqlite()
  const note = s
    .prepare(
      `SELECT id, type, sequence_number AS sequenceNumber, order_ids AS orderIds, issue_date AS issueDate,
              shipped_quantities AS shippedQuantities, recipient,
              customer AS frozenName, customer_address AS frozenAddress, customer_city AS frozenCity,
              customer_country AS frozenCountry, customer_tax_number AS frozenTaxNumber,
              customer_language AS frozenLanguage, customer_snapshot_at AS snapshotAt,
              sender_name AS frozenSenderName, sender_address AS frozenSenderAddress,
              sender_city AS frozenSenderCity, sender_country AS frozenSenderCountry,
              sender_tax_number AS frozenSenderTaxNumber,
              template_id AS templateId, template_version AS templateVersion
         FROM delivery_notes WHERE id = ?`,
    )
    .get(noteId) as Row | undefined
  if (note === undefined) throw new NotFoundError('A szállítójegy nem található.')
  // A jegy fajtája és a kért sablonfajta nem keveredhet — különben rossz
  // előtagú sorszám pecsételődne (50. döntés).
  if (str(note.type) !== kind) {
    throw new ValidationError('A jegy fajtája nem egyezik a kért sablonfajtával.', {
      fields: { entityId: `A jegy fajtája: ${str(note.type)}` },
    })
  }

  const orderIds = (JSON.parse(str(note.orderIds) || '[]') as unknown[]).map(String)
  const orders =
    orderIds.length === 0
      ? []
      : (s
          .prepare(
            `SELECT id, customer_id AS customerId, product_name AS productName, designation,
                    order_number AS orderNumber, own_order_number AS ownOrderNumber, material,
                    surface_treatment AS surfaceTreatment, amount_pc AS amountPc,
                    boxes_count AS boxesCount, pallets_count AS palletsCount,
                    gross_weight_kg AS grossWeightKg, pieces_per_box AS piecesPerBox
               FROM orders WHERE id IN (${orderIds.map(() => '?').join(',')})`,
          )
          .all(...orderIds) as Row[])

  const customer =
    orders.length > 0
      ? (s
          .prepare(
            `SELECT name, language, city, country, full_address AS fullAddress, tax_number AS taxNumber,
                    street, postal_code AS postalCode
               FROM customers WHERE id = ?`,
          )
          .get(str(orders[0].customerId)) as Row | undefined)
      : undefined

  // A séma dokumentált alakja: Record<orderId, { qtyPc, boxes, pallets,
  // grossWeightKg }> + a kiállításkori TÉTEL-PILLANATKÉP (productName,
  // designation, material, surfaceTreatment, ownOrderNumber) — a jegy-szintű
  // érték nyer, a rendelés MAI oszlopa csak tartalék.
  //
  // ILLESZTÉSI JAVÍTÁS (FGY-01). A jegy FEJE fagyasztva volt (vevő, feladó,
  // nyelv, sablon), a TÖRZSE viszont élőben olvasta a rendelést: egy kiadott,
  // sorszámozott szállítólevél tételsorát egy későbbi rendelés-szerkesztés
  // visszamenőleg átírta (mérve: SZL0001 500 db / 11,20 kg → 9999 db /
  // 777,00 kg, változatlan sorszámmal). A pillanatképet a kiállítás írja
  // (`deliveryService`); a jelölő nélküli (örökölt/korábbi) jegyeknél a
  // rendelés-tartalék marad, pontosan az eddigi viselkedés.
  const shipped = parseJsonObject(note.shippedQuantities)
  const warnings: string[] = []
  const items = orders.map((order) => {
    const rawSq = shipped[str(order.id)]
    const sq = typeof rawSq === 'object' && rawSq !== null ? (rawSq as Record<string, unknown>) : {}
    const quantity = num(sq.qtyPc ?? order.amountPc)
    // ILLESZTÉSI JAVÍTÁS (lánc-2). A doboz/raklap/bruttósúly a rendelésen a
    // TELJES mennyiségre van befagyasztva; részszállításnál a `??` fallback
    // ezt a teljes csomagolást tette a papírra (200 db „10 dobozban, 2
    // raklapon, 230 kg-mal"), figyelmeztetés nélkül. A csomagolás a MOST
    // szállított darabszámhoz igazodik — teljes szállításnál bájtra a régi.
    const csomag = packagingForShipment(
      {
        amountPc: num(order.amountPc),
        boxesCount: num(order.boxesCount),
        palletsCount: num(order.palletsCount),
        grossWeightKg: num(order.grossWeightKg),
        piecesPerBox: num(order.piecesPerBox),
      },
      quantity,
    )
    const boxes = num(sq.boxes ?? csomag.boxes)
    const dbDoboz = num(order.piecesPerBox)
    // Ha a jegyre KÉZZEL a teljes rendelés dobozszáma került egy
    // részmennyiséghez, a papír önmagával mond ellent — ugyanaz a szabály,
    // mint a raklapcímke „fizikailag lehetetlen papír" őrénél.
    if (dbDoboz > 0 && quantity > 0 && boxes * dbDoboz >= quantity + dbDoboz) {
      warnings.push(
        `A(z) ${str(order.orderNumber)} rendelés tételsorán ${boxes} doboz szerepel ${quantity} db-hoz ` +
          `(${dbDoboz} db/doboz) — ennyi áru ennyi dobozba nem fér ki. Valószínűleg a teljes rendelés ` +
          'csomagolása került a részszállítás papírjára.',
      )
    }
    return {
      orderNumber: str(order.orderNumber),
      ownOrderNumber: str(sq.ownOrderNumber ?? order.ownOrderNumber),
      productName: str(sq.productName ?? order.productName),
      designation: str(sq.designation ?? order.designation),
      material: str(sq.material ?? order.material),
      surfaceTreatment: str(sq.surfaceTreatment ?? order.surfaceTreatment),
      quantity,
      boxes,
      pallets: num(sq.pallets ?? csomag.pallets),
      weight: num(sq.grossWeightKg ?? csomag.grossWeightKg).toFixed(2),
    }
  })

  const issueDate = formatHuDate(str(note.issueDate))
  // SZABÁLY: a bizonylat a KIÁLLÍTÁSKORI vevőadatot mutatja. A jegyre fagyasztott
  // érték nyer; a vevőtörzs mai sora CSAK tartalék — a v3-ból migrált jegyeken a
  // pillanatkép nagyrészt (a néven kívül) üres. Enélkül egy tavalyi szállítólevél
  // újranyomtatva a mai cégnevet és adószámot hozta, ugyanazzal a sorszámmal.
  //
  // A PILLANATKÉP-JELÖLŐ (0007) dönti el, mit jelent az üres mező: ha a jelölő
  // áll, az üres a KIÁLLÍTÁSKORI igazság (a vevőnek akkor nem volt pl. országa),
  // és a törzs későbbi kitöltése NEM szivároghat vissza a papírra. Jelölő nélkül
  // (örökölt jegy) az üres továbbra is „nincs pillanatkép" → törzs-tartalék.
  const pillanatkep = str(note.snapshotAt) !== ''
  const fagyasztott = (frozen: unknown, master: unknown): string =>
    pillanatkep ? str(frozen) : str(frozen) || str(master)
  // A FELADÓ pillanatképe (0008) UGYANEZEN a jelölőn áll — egy pecsét-pillanat
  // van. A feladó-név a próbakő: a pecsét mind az öt mezőt egyszerre írta, így
  // ha a név megvan, az öt mező a jegyé (az üres is kiállításkori igazság).
  // Jelölős, de üres feladó-nevű jegy a 0007 és a 0008 közti közjátékban
  // pecsételődött (a feladó-oszlop akkor még nem létezett) — rá, és minden
  // örökölt jegyre, a mai beállítás marad, pontosan az eddigi viselkedés.
  const company =
    pillanatkep && str(note.frozenSenderName) !== ''
      ? {
          name: str(note.frozenSenderName),
          address: str(note.frozenSenderAddress),
          city: str(note.frozenSenderCity),
          country: str(note.frozenSenderCountry),
          taxNumber: str(note.frozenSenderTaxNumber),
        }
      : companyInfo()
  const fields: Record<string, string | number> = {
    senderName: company.name,
    senderAddress: company.address,
    senderCity: company.city,
    senderCountry: company.country,
    senderTaxNumber: company.taxNumber,
    customerName: fagyasztott(note.frozenName, customer?.name),
    customerAddress: fagyasztott(note.frozenAddress, customer?.fullAddress),
    customerCity: fagyasztott(note.frozenCity, customer?.city),
    customerCountry: fagyasztott(note.frozenCountry, customer?.country),
    customerTaxNumber: fagyasztott(note.frozenTaxNumber, customer?.taxNumber),
    sequenceNumber: str(note.sequenceNumber),
    referenceNumber: str(note.sequenceNumber),
    issueDate,
    deliveryDate: issueDate, // v3-viselkedés: mindkettő a kiállítás dátuma
    // A totálok a TÉTELEKBŐL összegződnek — részszállításnál a jegyen lévő
    // mennyiség számít, nem a rendelés teljes összesenje.
    totalQuantity: items.reduce((sum, item) => sum + num(item.quantity), 0),
    totalBoxes: items.reduce((sum, item) => sum + num(item.boxes), 0),
    totalPallets: items.reduce((sum, item) => sum + num(item.pallets), 0),
    totalWeight: items.reduce((sum, item) => sum + Number(item.weight), 0).toFixed(2),
    // v3-viselkedés: a cikluson kívül az ELSŐ TÉTEL értékei — és a tétel az
    // `items[0]`, NEM az `orders[0]`. Két dolgot javít egyszerre:
    //  - a MENNYISÉG, a doboz, a raklap és a SÚLY eddig CSAK a cikluson
    //    BELÜL létezett, így a ciklus nélküli, FIX TÁBLÁS sablonban a
    //    `{{quantity}}` és a `{{weight}}` kötőjelet adott (mérve, a javítás
    //    előtt: `<p>-|-|-|-</p>`) — a kitöltő minden ismeretlen mezőt
    //    kötőjellel ír ki, és a sablon-szerkesztő nem jelzi, hogy egy
    //    tétel-mezőt a cikluson kívülre tettek;
    //  - a cikluson kívül is a KIÁLLÍTÁSKORI pillanatkép látszik (FGY-01):
    //    az `orders[0]` a rendelés MAI sora, ami egy kiadott, sorszámozott
    //    papírt visszamenőleg átírt.
    ...items[0],
  }

  if (kind === 'cmr') {
    // A címzett a jegy recipient JSON-jából; fallback a vevő adataira.
    const recipient = parseJsonObject(note.recipient)
    fields.recipientName = str(recipient.name) || fields.customerName
    fields.recipientAddress = str(recipient.address) || fields.customerAddress
    fields.recipientCity = str(recipient.city) || fields.customerCity
    fields.recipientCountry = str(recipient.country) || fields.customerCountry
    // FUVAROZÓ: kézi kitöltés marad (61. döntés) — a rovat „Kitöltendő"
    // felirattal nyomtatódik, pontosan ahogy a v3 mind a 9 valós CMR-jénél
    // papíron írták rá. Fuvarozó-mező és -dialógus NEM épül; ha valaha kell,
    // az overrides-út (43. döntés) kész rá. A többi mező üresen indul → a
    // kitöltő kötőjelet ír.
    fields.carrierName = 'Kitöltendő'
    for (const key of [
      'carrierAddress', 'pickupLocation', 'deliveryLocation',
      'vehiclePlate', 'packaging', 'documentNumber',
    ]) {
      fields[key] = ''
    }
  }

  return {
    // A pecsételéskor kötött sablon-állapot nyer (4.3.1, P2); kötetlen (örökölt)
    // jegynél a mai feloldás — pontosan a korábbi viselkedés.
    template:
      stampedTemplate(kind, str(note.templateId), note.templateVersion) ??
      resolveTemplate(kind, { customerId: str(orders[0]?.customerId) || null, productId: null }),
    // A dokumentum NYELVE is kiállításkor dőlt el (46. döntés): a vevő nyelvét
    // németre állítani nem teheti németté a tavaly magyarul kiadott papírt.
    language: fagyasztott(note.frozenLanguage, customer?.language) || 'hu',
    stamped: str(note.sequenceNumber) !== '',
    languageLocked: pillanatkep || str(note.frozenLanguage) !== '',
    data: { fields, items },
    labels: null,
    sequenceEntityId: str(note.id),
    warnings,
  }
}

function loadLabelJob(kind: 'box-label' | 'pallet-label', orderId: string): TemplatePrintJob {
  const s = getSqlite()
  const order = s
    .prepare(
      `SELECT id, customer_id AS customerId, product_id AS productId, product_name AS productName,
              designation, order_number AS orderNumber, material, required_date AS requiredDate,
              amount_pc AS amountPc, boxes_count AS boxesCount, pallets_count AS palletsCount,
              gross_weight_kg AS grossWeightKg, pieces_per_box AS piecesPerBox,
              weight_per_piece AS weightPerPiece, boxes_per_pallet AS boxesPerPallet
         FROM orders WHERE id = ?`,
    )
    .get(orderId) as Row | undefined
  if (order === undefined) throw new NotFoundError('A rendelés nem található.')

  const product = s
    .prepare(
      `SELECT drawing_number AS drawingNumber, pieces_per_box AS piecesPerBox,
              boxes_per_pallet AS boxesPerPallet, weight_per_piece AS weightPerPiece,
              material, notes
         FROM products WHERE id = ?`,
    )
    .get(str(order.productId)) as Row | undefined
  const customer = s
    .prepare(`SELECT name, language, city, street, postal_code AS postalCode FROM customers WHERE id = ?`)
    .get(str(order.customerId)) as Row | undefined

  const template = resolveTemplate(kind, {
    customerId: str(order.customerId) || null,
    productId: str(order.productId) || null,
  })
  const language = str(customer?.language) || 'hu'
  // EGY forrás mindkét címkének (3. pont): a rendelésen befagyasztott db/doboz,
  // tartalékként a termék mai értéke. Eddig a két ág külön döntött az üresről —
  // a doboz-címke 0-t írt, a raklap-címke 1-gyel szorzott tovább.
  const piecesPerBox = fagyasztottSzam(order.piecesPerBox, product?.piecesPerBox)
  // FGY-02: a darabsúly és a doboz/raklap UGYANARRÓL a címkéről szól, mint a
  // db/doboz — mindhárom a rendelés pillanatképéből jön, ha van.
  const weightPerPieceG = num(
    fagyasztottSzam(order.weightPerPiece, product?.weightPerPiece) ?? 0,
  )

  if (kind === 'box-label') {
    const boxes = Math.max(1, num(order.boxesCount))
    const fields: Record<string, string | number> = {
      designation: str(order.designation),
      drawingNumber: str(product?.drawingNumber),
      piecesPerBox: piecesPerBox ?? '',
      material: str(order.material) || str(product?.material),
      orderNumber: str(order.orderNumber),
      requiredDate: formatHuDate(str(order.requiredDate)),
      customer: str(customer?.name),
      productNotes: str(product?.notes),
      // gramm → kg, egy tizedesre (v3 boxLabelExport-képlet). Ismeretlen
      // db/doboznál nincs doboz-súly sem — a „0,0 kg" nem igaz, csak látszik annak.
      boxWeight: piecesPerBox === null ? '' : ((weightPerPieceG / 1000) * piecesPerBox).toFixed(1),
    }
    return {
      template, language,
      // Címke: nincs pecsét, nincs rögzített nyelv — a hívó szabadon vált.
      stamped: false, languageLocked: false,
      data: { fields },
      labels: Array.from({ length: boxes }, () => ({ fields })),
      sequenceEntityId: null,
      warnings: [],
    }
  }

  // pallet-label — a v3 buildPalletLabels algoritmusa, KÉT szándékos
  // eltéréssel inkonzisztens adatra (több raklap, mint amit a dobozszám indokol):
  // a nem-utolsó raklap nem kaphat többet a maradéknál (Math.min — a v3 itt
  // túlosztott), és egyik raklap sem mehet negatívba (Math.max 0).
  // Konzisztens adaton az eredmény bájtra a v3-é.
  const totalPallets = Math.max(1, num(order.palletsCount))
  const totalBoxes = Math.max(1, num(order.boxesCount))
  const boxesPerPallet = Math.max(
    1,
    num(fagyasztottSzam(order.boxesPerPallet, product?.boxesPerPallet) ?? 0),
  )
  const grossWeightKg = num(order.grossWeightKg)

  const labels: Array<{ fields: Record<string, string | number> }> = []
  const warnings: string[] = []
  for (let i = 0; i < totalPallets; i += 1) {
    const isLast = i === totalPallets - 1
    const remaining = totalBoxes - i * boxesPerPallet
    const boxesOnPallet = Math.max(0, isLast ? remaining : Math.min(boxesPerPallet, remaining))
    // Ismeretlen db/doboznál a raklapon lévő DARABSZÁM sem ismert — és így a
    // nettó súly sem. Eddig itt egy néma `Math.max(1, …)` állt, ami a doboz-
    // címke 0-jával szemben 1-gyel számolt: ugyanaz a nyomtatás két külön
    // számot adott ugyanarra a rendelésre.
    const totalPieces = piecesPerBox === null ? null : boxesOnPallet * piecesPerBox
    const nettoKg = totalPieces === null ? null : Math.round((weightPerPieceG / 1000) * totalPieces)
    const bruttoKg = Math.round(grossWeightKg * (boxesOnPallet / totalBoxes))
    // 4. pont: fizikailag lehetetlen papír. A nettó a termék darabsúlyából
    // számolódik, a bruttó a rendelés befagyasztott össz-súlyából — ha a kettő
    // elcsúszott (mert a termék darabsúlya időközben nőtt), a raklapcímkén a
    // csomagolatlan áru nehezebb, mint a csomagolt. Ezt kimondjuk.
    if (nettoKg !== null && nettoKg > bruttoKg) {
      warnings.push(
        `A(z) ${i + 1}. raklapcímkén a nettó súly (${nettoKg} kg) meghaladja a bruttót (${bruttoKg} kg) — ` +
          'ez fizikailag lehetetlen. Ellenőrizd a rendelés bruttó súlyát és a termék darabsúlyát.',
      )
    }
    labels.push({
      fields: {
        palletIndex: i + 1,
        totalPallets,
        customerName: str(customer?.name),
        customerCity: str(customer?.city),
        customerStreet: str(customer?.street),
        customerPostalCode: str(customer?.postalCode),
        orderNo: str(order.orderNumber),
        drawingNumber: str(product?.drawingNumber),
        boxesOnPallet,
        piecesPerBox: piecesPerBox ?? '',
        totalPieces: totalPieces ?? '',
        nettoKg: nettoKg ?? '',
        bruttoKg,
      },
    })
  }
  return {
    template, language, stamped: false, languageLocked: false,
    data: { fields: {} }, labels, sequenceEntityId: null, warnings,
  }
}

/* ------------------------------------------------------------------ *
 * Összeállítás
 * ------------------------------------------------------------------ */

/** Címke-cellák rácsba tördelve, laponként page-break-kel. */
/**
 * A sablon `layout`-jában engedett LAPMÉRETEK. A Chromium `@page size`
 * kulcsszavait használjuk, nem mm-t: így a nyomtató-illesztő is fel tudja
 * ismerni a lapot, nem csak a PDF geometriája lesz helyes.
 */
const LAPMERETEK = ['A3', 'A4', 'A5', 'Letter', 'Legal'] as const
const TAJOLASOK = ['portrait', 'landscape'] as const

/**
 * A LAPMÉRET és a MARGÓ a közös `templateLayout`-ból jön (`pageCss`,
 * `marginCss`), nem itt számolódik. MIÉRT: ugyanezt a két szabályt az élő
 * ELŐNÉZET is használja a szerkesztőben, és a tulajdonos kérése pont az, hogy
 * a kettő egyezzen. Két külön számolás esetén az egyezés véletlen lenne, és az
 * első egyoldalú módosításnál elcsúszna.
 */

export function buildLabelSheet(
  cells: string[],
  layout: Record<string, unknown>,
  styles: string,
): string {
  // A rács méretei és a CSS-e a KÖZÖS `templateLayout`-ból — ugyanabból, amit
  // a szerkesztő élő előnézete is hív. Így a papír és a képernyő nem tud
  // elválni egymástól.
  const { cols, rows } = racsMeret(layout)
  const perPage = cols * rows
  const pages: string[] = []
  for (let start = 0; start < cells.length; start += perPage) {
    const page = cells
      .slice(start, start + perPage)
      .map((cell) => `<div class="label-cell">${cell}</div>`)
      .join('')
    pages.push(`<div class="label-page">${page}</div>`)
  }
  // SORREND. A korábbi változat a rács-CSS-t a sablon stílusa ELŐTT írta ki,
  // azzal az indokkal, hogy a sablon „felülírhassa a cella-belsőt". EZ TÉVES
  // VOLT, és a tulajdonos szúrta ki: a cella-belső az ELRENDEZÉS mezője
  // (Cellabelső vízsz./függ.), a rács sorai és a lap magassága szintén. Ha a
  // sablon CSS-e ezek UTÁN jön, akkor egy `.label-cell { padding: 1mm }` a
  // sablonban csendben kiütné az Elrendezés értékét — és ugyanazon a résen egy
  // `grid-template-rows` is, amivel megint nem töltené ki a lapot.
  //
  // Ezért MINDEN GEOMETRIA (lap-alapvetés, rács, lapméret, margó) a sablon
  // CSS-e UTÁN megy ki, tehát az Elrendezés a mérvadó — ahogy a tulajdonos
  // kérte. A sablonnak MARAD minden, ami megjelenés: betű, szín, keret
  // (vágási segédvonal), a cellán belüli igazítás (`display: flex`), háttér.
  // Ezek MÁS CSS-tulajdonságok, tehát nem ütköznek a geometriával.
  //
  // MÉRVE: a három élő címke-sablon (Etiket_Systec, Etiket_v3(másolat),
  // Raklap v4) egyike sem nyúl a `.label-page`/`.label-cell` szabályokhoz,
  // tehát ez a sorrend-csere egyiket sem változtatja meg.
  const css = `
    ${styles}
    ${lapAlapCss()}
    ${labelSheetCss(layout)}
    ${pageCss(layout)}
    ${marginCss(layout)}`

  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${pages.join('')}</body></html>`
}

/** Dokumentum-HTML: kitöltött body + a sablon CSS-e egy teljes lapban. */
export function buildDocumentHtml(job: TemplatePrintJob, language: string): string {
  const body = fillTemplate(job.template.body, job.template.translations, language, job.data)
  // A `@page` a sablon saját CSS-e ELŐTT áll: ha egy sablon valaha maga is ír
  // `@page`-et, az övé legyen az erősebb (később jön, azonos specifikusságon).
  // AZ ELRENDEZÉS A MÉRVADÓ, ezért a lap-szabályai a sablon CSS-e UTÁN
  // mennek ki. MIÉRT NEM ELŐTTE, ahogy először megírtam: a valódi „CMR
  // Fuvarlevél Sablon_v2" stílusa `body { margin: 0; padding: 0; }`-sal
  // kezdődik, és azonos specifikusságon a KÉSŐBBI győz — előtte állva a
  // sablon `padding: 0`-ja KIOLTOTTA volna az Elrendezésben beírt margót.
  // Ugyanez igaz a lapméretre: három sablon CSS-ében van saját `@page`, ami
  // felülírta volna a tájolást. Egy felkínált, elmentett és csendben kioltott
  // beállítás pont az a hiba, ami miatt ez a javítás készült.
  const css = `${lapAlapCss()}\n${job.template.styles}\n${pageCss(job.template.layout)}\n${marginCss(job.template.layout)}`
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`
}

/** A teljes render-út: dokumentumnál egy lap, címkénél rácsba tördelt ívek. */
export function renderTemplateHtml(job: TemplatePrintJob, language: string): string {
  if (job.labels === null) return buildDocumentHtml(job, language)
  const cells = job.labels.map((label) =>
    fillTemplate(job.template.body, job.template.translations, language, { fields: label.fields }),
  )
  return buildLabelSheet(cells, job.template.layout, job.template.styles)
}
