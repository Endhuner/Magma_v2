/**
 * Az üres≠nulla szám-konverzió pure helperei — a hálózat nélkül tesztelhető
 * rész. A vevő-szűrő komponens-mérése a `termekekVevoSzuro.test.tsx`-ben van:
 * a szűrés 4.3.1 óta SZERVER-oldali (`?customerId=`), kliens-oldali
 * segédfüggvény (`vevoSzerintSzurve`) nincs többé.
 */
import { describe, expect, it } from 'vitest'
import { szamMezobe, szamMezobol } from '@/lib/szamMezo'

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
