/**
 * A Karbantartás lejárat-badge tiszta segédje (9. terv 5. feladat).
 */
import { describe, expect, it } from 'vitest'
import { esedekessegBadge } from './karbantartasSeged'

describe('esedekessegBadge', () => {
  it('lejárt = piros "N napja lejárt", ≤14 nap = sárga, különben semleges; üres dátum = nincs badge', () => {
    const ma = new Date('2026-09-02T08:00:00')
    expect(esedekessegBadge('2026-08-30', ma)).toEqual({
      szin: 'destructive',
      felirat: '3 napja lejárt',
    })
    expect(esedekessegBadge('2026-09-10', ma)).toEqual({ szin: 'warning', felirat: '8 nap múlva' })
    expect(esedekessegBadge('2026-12-01', ma)).toEqual({ szin: 'semleges', felirat: '2026-12-01' })
    expect(esedekessegBadge('', ma)).toBeNull()
  })

  it('a ma esedékes bejegyzés sárga "ma esedékes" feliratot kap', () => {
    expect(esedekessegBadge('2026-09-02', new Date('2026-09-02T23:00:00'))).toEqual({
      szin: 'warning',
      felirat: 'ma esedékes',
    })
  })
})
