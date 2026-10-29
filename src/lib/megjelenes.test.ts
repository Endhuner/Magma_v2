// @vitest-environment jsdom
/**
 * A MEGJELENÉS-lista és a séma EGYEZÉSE (0013).
 *
 * A `lib/megjelenes.ts` szándékosan KIÍRJA a két értéket, nem a generált
 * szerződésből importálja: azt a modult a `main.tsx` az ELSŐ RENDER ELŐTT
 * hívja, és nem akarunk a betöltési útra egy egész szerződés-csomagot behúzni
 * egy kétértékű listáért.
 *
 * Ennek az ára, hogy a lista elcsúszhat a sémától. Ez a teszt az ellenszere:
 * ha a `schema.ts` `APPEARANCES`-ébe egy harmadik érték kerül (vagy egy eltűnik),
 * ITT bukik, nem a műhelyben.
 */
import { describe, expect, it } from 'vitest'
import { userSelectSchema } from '@produktivpro/contracts'
import { MEGJELENESEK, MEGJELENES_FELIRAT, applyMegjelenes } from './megjelenes'

describe('megjelenés — a lista és a séma', () => {
  it('a kiírt lista PONTOSAN a séma értékkészlete', () => {
    expect([...MEGJELENESEK]).toEqual([...userSelectSchema.shape.appearance.options])
  })

  it('mindegyik értéknek van emberi felirata', () => {
    for (const m of MEGJELENESEK) {
      expect(MEGJELENES_FELIRAT[m]).toBeTruthy()
    }
  })

  it("a 'v4' NEM ír ki attribútumot, a 'v3' igen", () => {
    const gyoker = document.documentElement

    applyMegjelenes('v3')
    expect(gyoker.getAttribute('data-appearance')).toBe('v3')

    // A v4 a `:root` alapértelmezése, és nincs hozzá CSS-blokk — egy kiírt, de
    // semmit nem jelentő attribútum csak azt a látszatot adná, hogy kapcsol.
    applyMegjelenes('v4')
    expect(gyoker.hasAttribute('data-appearance')).toBe(false)

    // Kilépéskor (null) ugyanígy: a belépőképernyő ne a távozó kolléga
    // kinézetét viselje.
    applyMegjelenes('v3')
    applyMegjelenes(null)
    expect(gyoker.hasAttribute('data-appearance')).toBe(false)
  })
})
