/**
 * `isoToLocalInput` / `localInputToIso` — az ISO időbélyeg és a
 * `<input type="datetime-local">` mező értéke közti oda-vissza alakítás.
 * Tiszta függvények, DOM nélkül tesztelhetők.
 */
import { describe, expect, it } from 'vitest'
import { isoToLocalInput, localInputToIso } from './NapiListaPage'

describe('isoToLocalInput', () => {
  it('üres/null bemenetre üres string', () => {
    expect(isoToLocalInput(null)).toBe('')
  })

  it('érvénytelen ISO-ra üres string', () => {
    expect(isoToLocalInput('nem-datum')).toBe('')
  })

  it('ISO időbélyeget helyi `YYYY-MM-DDTHH:mm` alakra bont', () => {
    const iso = new Date(2026, 7, 29, 7, 5).toISOString()
    expect(isoToLocalInput(iso)).toBe('2026-08-29T07:05')
  })
})

describe('localInputToIso', () => {
  it('üres string → null', () => {
    expect(localInputToIso('')).toBeNull()
  })

  it('érvénytelen érték → null', () => {
    expect(localInputToIso('nem-datum')).toBeNull()
  })

  it('a datetime-local értéket ISO időbélyeggé alakítja, és oda-vissza stabil', () => {
    const iso = localInputToIso('2026-08-29T07:05')
    expect(iso).not.toBeNull()
    expect(isoToLocalInput(iso)).toBe('2026-08-29T07:05')
  })
})
