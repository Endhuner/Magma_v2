import { describe, expect, it } from 'vitest'
import { formatHuSzam } from './formatSzam'

describe('formatHuSzam', () => {
  it('ezresekre tagol', () => {
    expect(formatHuSzam(101250)).toMatch(/^101.250$/)
    expect(formatHuSzam(830167)).toMatch(/^830.167$/)
  })

  it('kis szám változatlan, érvénytelen bemenet kötőjel', () => {
    expect(formatHuSzam(0)).toBe('0')
    expect(formatHuSzam(42)).toBe('42')
    expect(formatHuSzam(null)).toBe('—')
    expect(formatHuSzam(undefined)).toBe('—')
    expect(formatHuSzam(Number.NaN)).toBe('—')
  })
})
