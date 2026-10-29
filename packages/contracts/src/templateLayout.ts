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
