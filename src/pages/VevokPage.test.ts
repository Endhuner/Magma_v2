/**
 * A `nyelvOpciok` a fejléc-ítélet kódja: a szótár kulcsai kisbetűsek
 * (46. döntés), a valós adaton viszont `EN`/`HU`/`Magyar` is előfordul — a
 * választó nem veszítheti el ezt a mentetlen sorban (ld. `VevokPage.tsx`
 * fejléce).
 */
import { describe, expect, it } from 'vitest'
import { nyelvOpciok, nyomtatottCimJavaslat } from './VevokPage'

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

/**
 * A „Kitöltés a fenti mezőkből” gomb segédfüggvénye — a valós vevőkön mért
 * 11/13-os `"irsz város, utca"` minta (ld. `VevokPage.tsx` fejléce). Csak a
 * gombra kattintva fut, mentéskor SOSEM automatikusan.
 */
describe('nyomtatottCimJavaslat', () => {
  it('a mért 11/13-os mintát fűzi össze', () => {
    expect(
      nyomtatottCimJavaslat({ postalCode: '1112', city: 'Budapest', street: 'Fő utca 1' }),
    ).toBe('1112 Budapest, Fő utca 1')
  })

  it('üres mezőket is kezel, körbevágott eredménnyel', () => {
    expect(nyomtatottCimJavaslat({ postalCode: '', city: '', street: '' })).toBe(',')
  })
})
