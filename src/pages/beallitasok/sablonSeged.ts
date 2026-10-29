/**
 * A Sablonok képernyő tiszta segédei — React nélkül, tesztelhetően.
 *
 * Az előnézet a contracts `fillTemplate`-jét futtatja a katalógus
 * mintaértékeivel: PONTOSAN az a kód, ami a szerveren nyomtatáskor — ezért
 * nincs előnézet-végpont (48. döntés). A címke-rács CSS a szerver
 * `buildLabelSheet`-jének (apps/api/src/lib/templateRender.ts) tükre:
 * ugyanazok a layout-kulcsok (gridCols/gridRows/cellPaddingH/cellPaddingV),
 * ugyanaz a grid-szabály — szerver-kódot a kliens nem importálhat.
 *
 * FONTOS (bundle): az import a `@produktivpro/contracts` BARRELEN át megy —
 * ez biztonságos, mert a csomag `package.json`-ja `"sideEffects": false`
 * (2026-08-30), így a bundler a nem használt exportokat (pl. a generált
 * séma-modult) kihagyja az `index.ts` `export *`-ja mögül is. (Történet:
 * korábban egy közvetlen `templateCatalog.ts` import kerülte meg a barrel
 * +103 kB-os drizzle-zod-szivárgását — a `sideEffects: false` bevezetésével
 * ez feleslegessé vált, MÉRVE: mindkét út 464,92 kB-ot ad.)
 */
import {
  TEMPLATE_CATALOG,
  labelSheetCss,
  lapMillimeter,
  marginCss,
  fillTemplate,
  validateTemplateBody,
  type TemplateField,
  type TemplateKind,
  type TemplateRenderData,
} from '@produktivpro/contracts'

export { TEMPLATE_CATALOG, validateTemplateBody }
export type { TemplateField }
import { isApiError } from '@/lib/apiFetch'
import type { Versioned } from '@/lib/queries'

/** A `GET /api/v1/document-templates` egy sora — layout/translations OBJEKTUM
 * (a crudFactory `jsonFields` ki-be csomagol). Lokális interfész, nem generált
 * séma-import — ld. a fájl fejlécének bundle-megjegyzését. */
export interface SablonRow extends Versioned {
  kind: TemplateKind
  name: string
  body: string
  styles: string
  layout: Record<string, unknown>
  translations: Record<string, Record<string, string>>
  supportsItems: boolean
  createdAt: string
}

export type KotesScope = 'default' | 'customer' | 'product'

/** A `GET /api/v1/template-bindings` egy sora. */
export interface KotesRow extends Versioned {
  kind: TemplateKind
  scope: KotesScope
  scopeId: string | null
  templateId: string
}

/** Fajta → magyar címke. TELJES Record: új fajtánál fordítási hiba jelez. */
export const KIND_LABELS: Record<TemplateKind, string> = {
  delivery: 'Szállítólevél',
  cmr: 'CMR',
  'box-label': 'Doboz-címke',
  'pallet-label': 'Raklap-címke',
  quote: 'Árajánlat',
}

export const KIND_VALUES = Object.keys(KIND_LABELS) as TemplateKind[]

/** Címke-fajtánál rács-elrendezés van; dokumentumnál egy lap. */
export function cimkeFajta(kind: TemplateKind): boolean {
  return kind === 'box-label' || kind === 'pallet-label'
}

/* ------------------------------------------------------------------ *
 * Elrendezés — a layout JSON ismert mezői
 * ------------------------------------------------------------------ */

export interface Elrendezes {
  orientation: 'portrait' | 'landscape'
  /** Margók mm-ben. */
  marginTop: number
  marginRight: number
  marginBottom: number
  marginLeft: number
  /** Címke-rács — a szerver `buildLabelSheet`-jének kulcsai. */
  gridCols: number
  gridRows: number
  cellPaddingH: number
  cellPaddingV: number
}

function szam(value: unknown, alap: number): number {
  // A Number(null) és a Number('') is 0 lenne — a hiányzó érték NEM nulla.
  if (value === null || value === undefined || value === '') return alap
  const n = Number(value)
  return Number.isFinite(n) ? n : alap
}

/** A tárolt layout-objektumból űrlap-értékek, hiányzó mezőkre alapérték. */
export function elrendezesBol(layout: Record<string, unknown>): Elrendezes {
  return {
    orientation: layout.orientation === 'landscape' ? 'landscape' : 'portrait',
    // ALAPÉRTÉK 0, nem 10. A szerver HIÁNYZÓ margót nullának vesz (ld.
    // `templateRender.marginCss`), mert a meglévő sablonok a margót a saját
    // CSS-ükben kezelik. Ha itt 10-et MUTATNÁNK, a szerkesztő olyan margót
    // ígérne, ami nem nyomtatódik — és aki csak megnyitja és elmenti a
    // sablont, annak hirtelen DUPLA margója lenne. Amit a fül mutat, az legyen
    // az, ami a papírra kerül.
    marginTop: szam(layout.marginTop, 0),
    marginRight: szam(layout.marginRight, 0),
    marginBottom: szam(layout.marginBottom, 0),
    marginLeft: szam(layout.marginLeft, 0),
    // A rács-alapértékek a szerver `buildLabelSheet`-jével egyeznek (2×5).
    gridCols: Math.max(1, szam(layout.gridCols, 2)),
    gridRows: Math.max(1, szam(layout.gridRows, 5)),
    cellPaddingH: szam(layout.cellPaddingH, 0),
    cellPaddingV: szam(layout.cellPaddingV, 0),
  }
}

/** Az űrlap-értékek vissza a layout JSON-ba — az ISMERETLEN kulcsok maradnak. */
export function layoutba(
  elr: Elrendezes,
  eredeti: Record<string, unknown>,
): Record<string, unknown> {
  return { ...eredeti, pageSize: 'A4', ...elr }
}

/* ------------------------------------------------------------------ *
 * Mintaadat és előnézet
 * ------------------------------------------------------------------ */

/** A katalógus mintaértékei kitöltő-adattá; tételes fajtánál 3 mintasor. */
export function mintaAdat(kind: TemplateKind): TemplateRenderData {
  const cat = TEMPLATE_CATALOG[kind]
  const fields = Object.fromEntries(cat.fields.map((f) => [f.name, f.sample]))
  if (cat.itemFields.length === 0) return { fields }
  const item = Object.fromEntries(cat.itemFields.map((f) => [f.name, f.sample]))
  return { fields, items: [item, item, item] }
}

/**
 * Az élő előnézet teljes HTML-je az <iframe srcDoc>-ba.
 * Dokumentum: egy A4-es lap a margókkal. Címke: EGY ívnyi rács (a szerver
 * több ívre tördel — az előnézethez egy ív elég).
 */
export function elonezetHtml(
  kind: TemplateKind,
  body: string,
  styles: string,
  translations: Record<string, Record<string, string>>,
  language: string,
  elr: Elrendezes,
): string {
  const filled = fillTemplate(body, translations, language, mintaAdat(kind))
  // A LAP MÉRETE ÉS A MARGÓ a KÖZÖS `templateLayout`-ból jön — ugyanabból a két
  // függvényből, amit a szerver is hív nyomtatáskor (`templateRender`). Így az
  // „előnézet = papír" egyezés SZERKEZETI, nem véletlen: egy helyen van
  // leírva, nem két helyen egyformán.
  const layout = layoutba(elr, {})
  const [szeles, magas] = lapMillimeter(layout)
  const lapCss = `
    html { background: #e9e9e9; }
    body { width: ${szeles}mm; min-height: ${magas}mm; margin: 10px auto;
      background: #fff; color: #111; box-shadow: 0 1px 8px rgba(0,0,0,.3);
      font-family: system-ui, sans-serif; font-size: 12px; }`

  let tartalom = filled
  let racsCss = ''
  /** Csak az előnézetben látszó vágási segédvonal (a papíron nincs). */
  let segedvonalCss = ''
  if (cimkeFajta(kind)) {
    // A szerver `buildLabelSheet`-jének tükre: grid + cella-padding mm-ben.
    const cellak = Array.from(
      { length: elr.gridCols * elr.gridRows },
      () => `<div class="label-cell">${filled}</div>`,
    ).join('')
    tartalom = `<div class="label-page">${cellak}</div>`
    // A rács CSS-e a KÖZÖS `templateLayout`-ból — ugyanaz a függvény, amit a
    // szerver hív nyomtatáskor. Korábban itt egy MÁSIK, tartalom-magas rács
    // állt: az előnézet rövid ívet mutatott, a papír meg teljes lapot.
    racsCss = labelSheetCss(layout)
    // VÁGÁSI SEGÉDVONAL — CSAK AZ ELŐNÉZETBEN, a papíron NEM.
    //
    // A tulajdonos kérése: a rács látszódjon a szerkesztőben, de ne nyomtatódjon
    // ki. Ez ugyanabba a kategóriába tartozik, mint a szürke „asztal" és a lap
    // árnyéka: az előnézet SZEMLÉLTETÉSE, nem a bizonylat tartalma. Ezért a
    // szerver (`labelSheetCss`) nem adja ki, csak ez a függvény.
    //
    // MIÉRT `outline` ÉS NEM `border`: a cella `box-sizing: border-box`, tehát
    // egy keret BELEESZIK a tartalmi területbe — az előnézet geometriája így
    // egy hajszállal elválna a papírtól. Az `outline` nem foglal helyet, csak
    // rárajzol. A negatív `outline-offset` a cella belső szélére húzza, hogy a
    // szomszédos cellák vonalai ne csúszzanak egymásra.
    //
    // HA MÉGIS KELL NYOMTATOTT VÁGÁSVONAL: a sablon CSS-ébe egy
    // `.label-cell { border: 0.2mm dashed #bbb; }` sor megteszi — az viszont a
    // papíron is ott lesz, és a cella tartalmi területét is szűkíti.
    segedvonalCss = `
    .label-cell { outline: 0.2mm dashed #c0c0c0; outline-offset: -0.1mm; }`
  }

  // SORREND, pontosan mint a szerveren: a lap-doboz és a rács a sablon CSS-e
  // ELŐTT (hogy a sablon felülírhassa a betűt, a színt, a rácsot), az
  // ELRENDEZÉS MARGÓJA viszont UTÁNA — különben egy `body { padding: 0 }`
  // a sablonban kioltaná. A valódi CMR-sablon pont ilyen.
  // SORREND, pontosan mint a szerveren: a lap-doboz ELŐL (az az előnézet
  // szemléltetése — fehér lap szürke „asztalon"), utána a sablon CSS-e, és a
  // GEOMETRIA (rács + margó) LEGHÁTUL — az Elrendezés a mérvadó. Enélkül egy
  // `.label-cell { padding }` a sablonban kiütné a Cellabelső mezőt, és az
  // előnézet mást mutatna, mint a papír.
  // A segédvonal LEGHÁTUL: előnézet-szemléltetés, amit a sablon ne tudjon
  // véletlenül eltüntetni — és mivel `outline`, a geometriát nem érinti.
  return `<!doctype html><html><head><meta charset="utf-8"><style>${lapCss}
${styles}
${racsCss}
${marginCss(layout)}
${segedvonalCss}</style></head><body>${tartalom}</body></html>`
}

/* ------------------------------------------------------------------ *
 * Hibatérkép és szótár-sorok
 * ------------------------------------------------------------------ */

/**
 * A mentés 400-as válaszának `fields` térképe — a kulcs a HELYŐRZŐ neve
 * (a backend `throwIfInvalid`-je így építi). Minden más hibára üres térkép.
 */
export function helyorzoHibak(error: unknown): Record<string, string> {
  if (isApiError(error) && error.status === 400 && error.fields) return error.fields
  return {}
}

/** A szótár-rács egy sora — a kulcs itt szerkeszthető szöveg. */
export interface SzotarSor {
  key: string
  hu: string
  en: string
  de: string
}

export const SZOTAR_NYELVEK = ['hu', 'en', 'de'] as const

export function szotarSorok(translations: Record<string, Record<string, string>>): SzotarSor[] {
  return Object.entries(translations).map(([key, ertekek]) => ({
    key,
    hu: ertekek.hu ?? '',
    en: ertekek.en ?? '',
    de: ertekek.de ?? '',
  }))
}

/**
 * Sorok → tárolt objektum. Az üres kulcsú sor kimarad; az üres nyelvi érték
 * is — így a `fillTemplate` `?? entry?.hu` hu-visszaesése természetesen
 * működik (üres string azt elfedné).
 */
export function szotarObjektum(sorok: SzotarSor[]): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {}
  for (const sor of sorok) {
    const key = sor.key.trim()
    if (key === '') continue
    const ertekek: Record<string, string> = {}
    for (const nyelv of SZOTAR_NYELVEK) {
      if (sor[nyelv] !== '') ertekek[nyelv] = sor[nyelv]
    }
    out[key] = ertekek
  }
  return out
}
