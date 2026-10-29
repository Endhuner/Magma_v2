/**
 * A sablon ELRENDEZÉSÉBŐL (layout JSON) származó lap-CSS — EGY helyen.
 *
 * MIÉRT ITT, A KÖZÖS CSOMAGBAN: ugyanezt a két szabályt KÉT oldal használja,
 * és a tulajdonos kérése pont az, hogy egyezzenek — „amit az elrendezésnél
 * adunk meg az legyen a mérvadó. és az előnézetben is azt mutassa":
 *
 *   - a SZERVER a nyomtatáskor (`apps/api/src/lib/templateRender.ts`),
 *   - a SZERKESZTŐ az élő előnézetben (`src/pages/beallitasok/sablonSeged.ts`).
 *
 * Ha mindkét oldal maga számolná, az egyezés VÉLETLEN lenne, és az első
 * egyoldalú módosításnál elcsúszna — pont az a „papíron más, mint a képernyőn"
 * hiba, amiért ez a javítás készült. Egy fogalom = egy hely.
 *
 * AMI SZÁNDÉKOSAN NEM ITT VAN: a címke-rács (`gridCols`/`gridRows`/cella-
 * belső). Azt a szerver `buildLabelSheet`-je és az előnézet külön építi, mert
 * a szerver TÖBB ívre tördel, az előnézet meg egyet mutat — a két kimenet
 * tényleg más, nem csak máshogy írt ugyanaz.
 */

/**
 * A `@page size` kulcsszavai. Nem mm-ben adjuk meg: így a nyomtató-illesztő
 * is felismeri a lapot, nem csak a PDF geometriája lesz helyes.
 *
 * A szerkesztő ma CSAK A4-et ír (a `layoutba` fixen azt menti), tehát a többi
 * érték a FELÜLETRŐL nem érhető el. Mégis itt van mind: a v3-ból migrált vagy
 * kézzel szerkesztett layout tartalmazhat mást, és egy ismeretlen értékből
 * érvénytelen `@page` lenne, amit a Chromium CSENDBEN eldob.
 */
export const LAP_MERETEK = ['A3', 'A4', 'A5', 'Letter', 'Legal'] as const
export const LAP_TAJOLASOK = ['portrait', 'landscape'] as const

export type LapMeret = (typeof LAP_MERETEK)[number]
export type LapTajolas = (typeof LAP_TAJOLASOK)[number]

/** A layout lapmérete, ismeretlen vagy hiányzó értéknél A4. */
export function lapMeret(layout: Record<string, unknown>): LapMeret {
  const kert = String(layout.pageSize ?? '')
    .trim()
    .toLowerCase()
  return LAP_MERETEK.find((m) => m.toLowerCase() === kert) ?? 'A4'
}

/** A layout tájolása, ismeretlen vagy hiányzó értéknél álló. */
export function lapTajolas(layout: Record<string, unknown>): LapTajolas {
  const kert = String(layout.orientation ?? '')
    .trim()
    .toLowerCase()
  return LAP_TAJOLASOK.find((t) => t === kert) ?? 'portrait'
}

/** A lap mm-es mérete az előnézet-dobozhoz: `[szélesség, magasság]`. */
export function lapMillimeter(layout: Record<string, unknown>): [number, number] {
  const MM: Record<LapMeret, [number, number]> = {
    A3: [297, 420],
    A4: [210, 297],
    A5: [148, 210],
    Letter: [216, 279],
    Legal: [216, 356],
  }
  const [szeles, magas] = MM[lapMeret(layout)]
  return lapTajolas(layout) === 'landscape' ? [magas, szeles] : [szeles, magas]
}

/**
 * A LAP ALAPVETÉSE: a böngésző saját `body`-margójának kinullázása.
 *
 * MIÉRT KELL, ÉS MIÉRT EZ VOLT AZ IGAZI HIBA: a generált dokumentumban eddig
 * EGYETLEN `body`-szabály sem volt, tehát a böngésző alapértelmezett
 * `body { margin: 8px }`-e érvényesült. 8 px = 2,12 mm, felül és alul együtt
 * 4,2 mm. Egy teljes lapot kitöltő címke-ív (296,8 mm) így 2,12 mm-rel lejjebb
 * kezdődött, az alja 298,9 mm-nél volt egy 297 mm-es lapon — és mivel a
 * cellákon `break-inside: avoid` van, nem a kilógó 1,9 mm csúszott át, hanem
 * AZ EGÉSZ UTOLSÓ SOR a következő lapra. Ez volt a tulajdonos panasza:
 * „nyomtatásnál az utolsó sort másik lapra teszi."
 *
 * A `labelSheetCss` 0,2 mm-es kerekítési tartaléka ehhez közelébe sem ért: a
 * valódi ok hússzor nagyobb volt nála.
 *
 * MIÉRT A SABLON CSS-E ELŐTT megy ki: ez alapvetés, nem felülírás. A sablon
 * továbbra is állíthat `body`-t (a szállítólevél és a CMR például maga is
 * nullázza), és a layout margóját a `marginCss` írja rá UTÁNA.
 *
 * AZ ÉLŐ ELŐNÉZET SZÁNDÉKOSAN NEM EZT HASZNÁLJA: ott a `body` MAGA a lap-doboz
 * (fehér lap szürke „asztalon", `margin: 10px auto`-val középre). A papíron
 * nincs asztal, a lap a `body` — ez az egyetlen pont, ahol a kettő
 * szerkezetileg eltér, és ez a különbség a szemléltetésé, nem a geometriáé.
 */
export function lapAlapCss(): string {
  return 'html, body { margin: 0; padding: 0; }'
}

/**
 * A lapméret `@page` szabályként.
 *
 * A párja a `pdfEngine` `preferCSSPageSize: true`-ja: e NÉLKÜL a Chromiumnak
 * átadott `format` felülírja ezt, és minden sablon A4 ÁLLÓBAN nyomtat — akkor
 * is, ha a szerkesztőben fekvőre van állítva. Pontosan ez volt a „Raklap v3"
 * hibája.
 */
export function pageCss(layout: Record<string, unknown>): string {
  return `@page { size: ${lapMeret(layout)} ${lapTajolas(layout)}; }`
}

/** Egy layout-margó mm-ben. HIÁNYZÓ érték = 0, nem egy kitalált alapérték. */
function margo(ertek: unknown): number {
  if (ertek === null || ertek === undefined || ertek === '') return 0
  const n = Number(ertek)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

/** A négy margó mm-ben, felső/jobb/alsó/bal sorrendben (a CSS rövidítés rendje). */
export function lapMargok(layout: Record<string, unknown>): [number, number, number, number] {
  return [
    margo(layout.marginTop),
    margo(layout.marginRight),
    margo(layout.marginBottom),
    margo(layout.marginLeft),
  ]
}

/**
 * A margók a lap BELSŐ TÉRKÖZEKÉNT. Üres sztring, ha mind a négy nulla.
 *
 * MIÉRT PADDING ÉS NEM `@page { margin }`: a Chromiumnak átadott margó-paraméter
 * (CDP `printToPDF`) FELÜLÍRJA a CSS-ből jövő `@page` margót, a
 * `preferCSSPageSize` pedig csak a lap MÉRETÉRE hat, a margóra nem. Ha a margót
 * elhagynánk a hívásból, a Chromium 1 cm-es ALAPÉRTÉKET tenne minden sablonra.
 * Ezért a motor nulla margón marad (teljes lap), a margót pedig a lap törzsének
 * belső térköze adja — és így az előnézet is ugyanezt tudja használni.
 *
 * HIÁNYZÓ MARGÓ = 0, és ez szándékos: a meglévő sablonok (szállítólevél, CMR,
 * a két etikett) layoutjában NINCS `marginTop` — ezek ma nulla margóval
 * nyomtatnak, és ezután is úgy kell. Egy kitalált 10 mm-es alapérték dupla
 * margót adna azoknak, amelyek a margót a saját CSS-ükben kezelik.
 */
export function marginCss(layout: Record<string, unknown>): string {
  const [t, r, b, l] = lapMargok(layout)
  if (t === 0 && r === 0 && b === 0 && l === 0) return ''
  return `body { box-sizing: border-box; padding: ${t}mm ${r}mm ${b}mm ${l}mm; }`
}

/* ------------------------------------------------------------------ *
 * Címke-ív (rács)
 * ------------------------------------------------------------------ */

/**
 * KEREKÍTÉSI TARTALÉK mm-ben, amit az ív magasságából levonunk.
 *
 * MIÉRT: a böngésző CSS-pixelben számol. 297 mm = 1122,52 px 96 dpi-n, és egy
 * pontosan lapmagas elem a kerekítés irányától függően fél pixellel túlnyúlhat
 * — olyankor MINDEN ív után beszúr egy üres lapot, vagy az utolsó sort átviszi.
 *
 * MIÉRT 1 ÉS NEM 0,2: a korábbi 0,2 mm = 0,76 CSS-pixel, vagyis épp a
 * kerekítés határán volt. Az 1 mm 3,78 pixel tartalékot ad, és az ÁRA
 * láthatatlan: egy 4×10-es íven soronként 0,1 mm (29,68 → 29,58 mm).
 *
 * EZ A HANGOLÓ CSAVAR. Ha valaha mégis üres lap jönne az ívek közé, vagy
 * átcsúszna egy sor, ezt az egy számot kell emelni — nem a sablonokat.
 * (Az utolsó sor átcsúszását a tulajdonos tapasztalta; az ANNAK a mért oka a
 * böngésző 8 px-es alapértelmezett body-margója volt, ld. `lapAlapCss`, nem
 * ez a tartalék.)
 */
const IV_TARTALEK_MM = 1

/** Egy layout-szám, hiányzó vagy értelmetlen értéknél az alapértékkel. */
function szam(ertek: unknown, alap: number): number {
  if (ertek === null || ertek === undefined || ertek === '') return alap
  const n = Number(ertek)
  return Number.isFinite(n) ? n : alap
}

/** A címke-rács mérete a layoutból. Az alapértékek a v4 szerkesztőjéével egyeznek. */
export function racsMeret(layout: Record<string, unknown>): {
  cols: number
  rows: number
  padH: number
  padV: number
} {
  return {
    cols: Math.max(1, szam(layout.gridCols, 2)),
    rows: Math.max(1, szam(layout.gridRows, 5)),
    padH: Math.max(0, szam(layout.cellPaddingH, 0)),
    padV: Math.max(0, szam(layout.cellPaddingV, 0)),
  }
}

/**
 * A címke-ív CSS-e: a rács KITÖLTI a lapot, és egy címke SEM lóghat át a
 * következő lapra.
 *
 * MIÉRT A KÖZÖS CSOMAGBAN: ugyanezt a rácsot a SZERVER építi nyomtatáskor
 * (`buildLabelSheet`) és a SZERKESZTŐ az élő előnézetben (`elonezetHtml`). Ha
 * mindkettő maga számolná, a papír és a képernyő elválna — pont az a hiba,
 * ami miatt ez a réteg létrejött.
 *
 * MIT JAVÍT: korábban a rács se magasságot, se SOROKAT nem kapott, tehát a
 * sorok a TARTALOMHOZ nyúltak. Egy 4×10-es etikett így a lap harmadát
 * foglalta el, és amint egy címke tartalma magasabb lett a vártnál, az ív
 * alja átcsúszott a következő lapra. Mostantól a 4×10 azt jelenti, amit
 * mond: négy oszlop és tíz EGYENLŐ sor tölti ki a lapot.
 *
 * A MAGASSÁG a választott lapméretből jön, MÍNUSZ a margók — tehát fekvő
 * tájolásnál és margó mellett is helyes —, és mínusz az `IV_TARTALEK_MM`
 * kerekítési tartalék (az indoklás ott).
 *
 * A `break-after` és a `page-break-after` is kiírva: a Chromium verziói közt
 * vándorolt, melyiket veszi figyelembe.
 */
export function labelSheetCss(layout: Record<string, unknown>): string {
  const { cols, rows, padH, padV } = racsMeret(layout)
  const [, lapMagas] = lapMillimeter(layout)
  const [margoFent, , margoLent] = lapMargok(layout)
  const ivMagas = Math.max(10, lapMagas - margoFent - margoLent - IV_TARTALEK_MM)
  return `
    .label-page {
      display: grid;
      grid-template-columns: repeat(${cols}, 1fr);
      grid-template-rows: repeat(${rows}, 1fr);
      height: ${ivMagas}mm;
      page-break-after: always;
      break-after: page;
    }
    .label-page:last-child { page-break-after: auto; break-after: auto; }
    .label-cell {
      box-sizing: border-box;
      height: 100%;
      min-width: 0;
      padding: ${padV}mm ${padH}mm;
      overflow: hidden;
      page-break-inside: avoid;
      break-inside: avoid;
    }`
}
