/**
 * A sablon-elrendezésből számolt lap-CSS mérése.
 *
 * MIÉRT KEMÉNY KÖVETELMÉNY: a tulajdonos beállította a „Raklap v3" sablont A4
 * FEKVŐRE, és állóban nyomtatódott. A `layout` mező TÁROLTA az értéket (az
 * élesből kiolvasva: `{"pageSize":"A4","orientation":"landscape", ...}`), de a
 * címkelap-építő csak a rácsot olvasta, a dokumentum-építő semmit, a
 * PDF-motor pedig be volt drótozva A4 állóra.
 *
 * Ez a modul azért a KÖZÖS csomagban van, mert ugyanezt a két szabályt a
 * szerver (nyomtatás) és a szerkesztő (élő előnézet) is használja — a
 * tulajdonos kérése pont az, hogy a kettő egyezzen. Két külön számolás esetén
 * az egyezés véletlen lenne.
 */
import { describe, expect, it } from 'vitest'
import {
  labelSheetCss,
  lapMargok,
  lapMeret,
  lapMillimeter,
  lapTajolas,
  marginCss,
  pageCss,
  racsMeret,
} from './templateLayout.ts'

/** Az ÉLES „Raklap v3" layoutja, szó szerint az adatbázisból (2026-10-29). */
const RAKLAP_V3 = {
  margins: { top: '10', right: '10', bottom: '10', left: '10' },
  gridRows: 5,
  gridCols: 1,
  cellPaddingH: 0,
  cellPaddingV: 0,
  description: '',
  pageSize: 'A4',
  orientation: 'landscape',
  marginTop: 5,
  marginRight: 5,
  marginBottom: 5,
  marginLeft: 1,
}

/** A szállítólevél ÉLES layoutja: van `margins`, de NINCS `marginTop`. */
const SZALLITOLEVEL = {
  margins: { top: '10', right: '10', bottom: '10', left: '10' },
  gridRows: null,
  gridCols: null,
  cellPaddingH: null,
  cellPaddingV: null,
  description: 'Alapértelmezett szállítólevél sablon',
}

describe('lapméret és tájolás', () => {
  it('a valódi Raklap v3 layoutból A4 FEKVŐ lesz', () => {
    expect(pageCss(RAKLAP_V3)).toBe('@page { size: A4 landscape; }')
    expect(lapMillimeter(RAKLAP_V3)).toEqual([297, 210])
  })

  it('hiányzó értéknél A4 ÁLLÓ — a meglévő sablonok viselkedése nem változik', () => {
    expect(pageCss({})).toBe('@page { size: A4 portrait; }')
    expect(pageCss(SZALLITOLEVEL)).toBe('@page { size: A4 portrait; }')
    expect(lapMillimeter({})).toEqual([210, 297])
  })

  it('kis-nagybetűtől független, és az ISMERETLEN érték visszaesik', () => {
    expect(pageCss({ pageSize: 'a4', orientation: 'LANDSCAPE' })).toBe('@page { size: A4 landscape; }')
    expect(lapMeret({ pageSize: 'letter' })).toBe('Letter')
    // Magyar szó vagy elírás: NEM kerül a CSS-be. Egy érvénytelen `@page`
    // szabályt a Chromium CSENDBEN eldobna, és megint A4 álló lenne.
    expect(pageCss({ pageSize: 'A4 fekvő', orientation: 'fekvő' })).toBe('@page { size: A4 portrait; }')
    expect(lapTajolas({ orientation: 42 })).toBe('portrait')
  })

  it('a fekvő lap a méretek MEGFORDÍTÁSA, nem egy külön tábla', () => {
    expect(lapMillimeter({ pageSize: 'A5' })).toEqual([148, 210])
    expect(lapMillimeter({ pageSize: 'A5', orientation: 'landscape' })).toEqual([210, 148])
  })
})

describe('margók', () => {
  it('a valódi Raklap v3 margói belső térközként jelennek meg', () => {
    expect(lapMargok(RAKLAP_V3)).toEqual([5, 5, 5, 1])
    expect(marginCss(RAKLAP_V3)).toBe('body { box-sizing: border-box; padding: 5mm 5mm 5mm 1mm; }')
  })

  it('HIÁNYZÓ margó = 0, és ilyenkor NINCS szabály — nem egy kitalált 10 mm', () => {
    // A szállítólevél, a CMR és a két etikett layoutjában nincs `marginTop`:
    // ezek ma NULLA margóval nyomtatnak, és ezután is úgy kell. A régi
    // `margins: {top: '10'}` kulcs NEM margó-forrás — azt a szerkesztő sosem
    // írta, a v3-ból maradt ott.
    expect(marginCss({})).toBe('')
    expect(marginCss(SZALLITOLEVEL)).toBe('')
    expect(lapMargok(SZALLITOLEVEL)).toEqual([0, 0, 0, 0])
  })

  it('az értelmetlen margó 0, nem NaN a CSS-ben', () => {
    expect(marginCss({ marginTop: 'nyolc', marginLeft: -5 })).toBe('')
    expect(marginCss({ marginTop: 3, marginRight: null, marginBottom: '', marginLeft: undefined })).toBe(
      'body { box-sizing: border-box; padding: 3mm 0mm 0mm 0mm; }',
    )
  })
})

describe('címke-ív — kitölti a lapot, és nem lóg át', () => {
  /** Az ÉLES „Etiket_v3(másolat)" layoutja: 4 × 10, A4 álló, margó nélkül. */
  const ETIKET = { gridRows: 10, gridCols: 4, cellPaddingH: 0, cellPaddingV: 0 }

  it('annyi EGYENLŐ sor, amennyit az Elrendezés kér, és a lap magasságában', () => {
    const css = labelSheetCss(ETIKET)
    expect(css).toContain('grid-template-columns: repeat(4, 1fr)')
    // EZ a kulcs: sorok NÉLKÜL a rács a tartalomhoz nyúlt, és az ív alja
    // átcsúszott a következő lapra.
    expect(css).toContain('grid-template-rows: repeat(10, 1fr)')
    // A4 álló = 297 mm, margó 0, mínusz a 0.2 mm kerekítési tartalék.
    expect(css).toContain('height: 296.8mm')
  })

  it('egy címke SEM törhet két lap közé, és nem nyúlhat a tartalomtól', () => {
    const css = labelSheetCss(ETIKET)
    expect(css).toContain('break-inside: avoid')
    expect(css).toContain('page-break-inside: avoid')
    expect(css).toContain('min-width: 0')
    expect(css).toContain('overflow: hidden')
    // Az UTOLSÓ ív után nincs lapdobás — különben üres lap jönne a végére.
    expect(css).toContain('.label-page:last-child { page-break-after: auto; break-after: auto; }')
  })

  it('a magasság a TÁJOLÁSBÓL és a MARGÓKBÓL számol, nem beégetett 297', () => {
    // Fekvő A4 = 210 mm magas; 5 + 5 mm margóval 200 mm az ív, mínusz 0.2.
    const css = labelSheetCss({ gridCols: 1, gridRows: 1, orientation: 'landscape', marginTop: 5, marginBottom: 5 })
    expect(css).toContain('height: 199.8mm')
    expect(css).toContain('grid-template-rows: repeat(1, 1fr)')
  })

  it('BÁRMILYEN rács kitölti a lapot — a tulajdonos kimondott követelménye', () => {
    // „ha 4x10 van oda irva akkor annyiba ha 2x2 ben akkor annyiban. ez
    // változhat. a többi méretet is onnan kell vennie de minig ki kell
    // tölteni az egész oldalt."
    //
    // A kitöltés MECHANIZMUSA a `repeat(n, 1fr)` + a lap magassága: n egyenlő
    // sáv pontosan annyi, amennyi a lap. Ezért azt mérjük, hogy MINDEN
    // rács-párosra a CSS ezt a hármat mondja — nem egy kiszámolt mm-értéket
    // hasonlítunk, mert az csak ugyanazt a formulát írná le kétszer.
    const ESETEK: Array<[number, number, Record<string, unknown>, number]> = [
      [4, 10, {}, 296.8],
      [2, 2, {}, 296.8],
      [1, 1, {}, 296.8],
      [3, 7, {}, 296.8],
      [2, 4, { orientation: 'landscape' }, 209.8],
      [2, 5, { marginTop: 10, marginBottom: 10 }, 276.8],
      [1, 1, { pageSize: 'A5' }, 209.8],
    ]
    for (const [cols, rows, extra, ivMagas] of ESETEK) {
      const css = labelSheetCss({ gridCols: cols, gridRows: rows, ...extra })
      expect(css).toContain(`grid-template-columns: repeat(${cols}, 1fr)`)
      expect(css).toContain(`grid-template-rows: repeat(${rows}, 1fr)`)
      expect(css).toContain(`height: ${ivMagas}mm`)
    }
  })

  it('a rács-méret alapértékei és a hibás értékek kezelése', () => {
    expect(racsMeret({})).toEqual({ cols: 2, rows: 5, padH: 0, padV: 0 })
    // Nulla vagy negatív oszlop/sor értelmetlen — legalább egy.
    expect(racsMeret({ gridCols: 0, gridRows: -3 })).toMatchObject({ cols: 1, rows: 1 })
    expect(racsMeret({ gridCols: 'három' })).toMatchObject({ cols: 2 })
    expect(racsMeret({ cellPaddingH: 2, cellPaddingV: 1.5 })).toMatchObject({ padH: 2, padV: 1.5 })
  })
})
