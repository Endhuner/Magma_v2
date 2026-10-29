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
import { lapMargok, lapMeret, lapMillimeter, lapTajolas, marginCss, pageCss } from './templateLayout.ts'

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
