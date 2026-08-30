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
 * FONTOS (bundle): az import KÖZVETLENÜL a templateCatalog.ts-re mutat, NEM a
 * `@produktivpro/contracts` barrelre. A barrel `export *`-ja a generált
 * séma-modult is átjáratja, és MÉRT tény (2026-08-30): a barrelen át ez az
 * import a teljes drizzle-zod gráfot a bundle-be vonta (557,65 kB), a
 * közvetlen út nélküle 454,14 kB — +103 kB semmiért (vö. a ValtozasnaploPage
 * fejlécének azonos mérése). A Sablonok-oldalak a katalógust INNEN, a
 * re-exportból veszik — az ösvény egy helyen él.
 */
import {
  TEMPLATE_CATALOG,
  fillTemplate,
  validateTemplateBody,
  type TemplateField,
  type TemplateKind,
  type TemplateRenderData,
} from '../../../packages/contracts/src/templateCatalog.ts'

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
    marginTop: szam(layout.marginTop, 10),
    marginRight: szam(layout.marginRight, 10),
    marginBottom: szam(layout.marginBottom, 10),
    marginLeft: szam(layout.marginLeft, 10),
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
  const szeles = elr.orientation === 'landscape' ? 297 : 210
  const magas = elr.orientation === 'landscape' ? 210 : 297
  const lapCss = `
    html { background: #e9e9e9; }
    body { width: ${szeles}mm; min-height: ${magas}mm; margin: 10px auto; box-sizing: border-box;
      padding: ${elr.marginTop}mm ${elr.marginRight}mm ${elr.marginBottom}mm ${elr.marginLeft}mm;
      background: #fff; color: #111; box-shadow: 0 1px 8px rgba(0,0,0,.3);
      font-family: system-ui, sans-serif; font-size: 12px; }`

  let tartalom = filled
  let racsCss = ''
  if (cimkeFajta(kind)) {
    // A szerver `buildLabelSheet`-jének tükre: grid + cella-padding mm-ben.
    const cellak = Array.from(
      { length: elr.gridCols * elr.gridRows },
      () => `<div class="label-cell">${filled}</div>`,
    ).join('')
    tartalom = `<div class="label-page">${cellak}</div>`
    racsCss = `
    .label-page { display: grid; grid-template-columns: repeat(${elr.gridCols}, 1fr); }
    .label-cell { padding: ${elr.cellPaddingV}mm ${elr.cellPaddingH}mm; overflow: hidden; }`
  }

  return `<!doctype html><html><head><meta charset="utf-8"><style>${lapCss}${racsCss}
${styles}</style></head><body>${tartalom}</body></html>`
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
