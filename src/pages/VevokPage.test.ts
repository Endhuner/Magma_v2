/**
 * A `nyelvOpciok` a fejléc-ítélet kódja: a szótár kulcsai kisbetűsek
 * (46. döntés), a valós adaton viszont `EN`/`HU`/`Magyar` is előfordul — a
 * választó nem veszítheti el ezt a mentetlen sorban (ld. `VevokPage.tsx`
 * fejléce).
 */
import { describe, expect, it } from 'vitest'
import { nyelvOpciok } from './VevokPage'

describe('nyelvOpciok', () => {
  it('üres értékre a három kanonikus opciót adja', () => {
    expect(nyelvOpciok('')).toEqual(['hu', 'en', 'de'])
  })

  it('kanonikus értékre nem told hozzá extrát', () => {
    expect(nyelvOpciok('en')).toEqual(['hu', 'en', 'de'])
  })

  it('nem-kanonikus (pl. nagybetűs) értéket extra opcióként megtart', () => {
    expect(nyelvOpciok('EN')).toEqual(['hu', 'en', 'de', 'EN'])
  })

  it('teljesen eltérő szót (v3-örökség) is megtart', () => {
    expect(nyelvOpciok('Magyar')).toEqual(['hu', 'en', 'de', 'Magyar'])
  })
})
