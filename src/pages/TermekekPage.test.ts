/**
 * A vevő-szűrő és az üres≠nulla szám-konverzió pure helperei
 * (`TermekekPage.tsx` fejléc-ítélete) — a hálózat nélkül tesztelhető rész.
 */
import { describe, expect, it } from 'vitest'
import { szamMezobe, szamMezobol } from '@/lib/szamMezo'
import { vevoSzerintSzurve } from './TermekekPage'

describe('vevoSzerintSzurve', () => {
  const sorok = [
    { id: '1', customerId: 'a' },
    { id: '2', customerId: 'b' },
    { id: '3', customerId: 'a' },
  ]

  it('üres szűrőre minden sort visszaad', () => {
    expect(vevoSzerintSzurve(sorok, '')).toEqual(sorok)
  })

  it('vevő-azonosítóra csak a hozzá tartozó sorokat adja', () => {
    expect(vevoSzerintSzurve(sorok, 'a')).toEqual([sorok[0], sorok[2]])
  })

  it('nem létező azonosítóra üres listát ad', () => {
    expect(vevoSzerintSzurve(sorok, 'nincs-ilyen')).toEqual([])
  })
})

describe('szamMezobe / szamMezobol — üres ≠ nulla', () => {
  it('null/undefined → üres mező, NEM "0"', () => {
    expect(szamMezobe(null)).toBe('')
    expect(szamMezobe(undefined)).toBe('')
  })

  it('a valódi 0-t megtartja (nem tűnik el üresként)', () => {
    expect(szamMezobe(0)).toBe('0')
  })

  it('üres/csak-szóköz mező → null, NEM 0', () => {
    expect(szamMezobol('')).toBeNull()
    expect(szamMezobol('   ')).toBeNull()
  })

  it('a beírt 0-t megtartja számként (nem válik üresként null-lá)', () => {
    expect(szamMezobol('0')).toBe(0)
  })

  it('roundtrip: szám → mező → szám', () => {
    expect(szamMezobol(szamMezobe(27))).toBe(27)
  })
})
