import { describe, expect, it } from 'vitest'
import { formatHuDateTime } from './formatDate'

describe('formatHuDateTime', () => {
  it('ISO időbélyeget magyar dátum+idő alakra hoz', () => {
    // Az időzóna futtatókörnyezetenként eltér, ezért az ALAKOT ellenőrizzük
    // (a korábbi verzió ugyanazzal az Intl-hívással "jósolta meg" a saját
    // eredményét — tautológia, semmit nem bukott volna el).
    expect(formatHuDateTime('2026-08-29T12:03:11Z')).toMatch(/^\d{4}\. \d{2}\. \d{2}\. \d{1,2}:\d{2}:\d{2}$/)
  })

  it('hiányzó vagy érvénytelen bemenetre gondolatjelet ad', () => {
    expect(formatHuDateTime(null)).toBe('—')
    expect(formatHuDateTime(undefined)).toBe('—')
    expect(formatHuDateTime('nem-datum')).toBe('—')
    expect(formatHuDateTime('')).toBe('—')
  })
})
