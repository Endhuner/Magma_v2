import { describe, expect, it } from 'vitest'
import { formatHuDateTime } from './formatDate'

describe('formatHuDateTime', () => {
  it('ISO időbélyeget magyar dátum+idő alakra hoz', () => {
    expect(formatHuDateTime('2026-08-29T12:03:11.000Z')).toBe(
      new Intl.DateTimeFormat('hu-HU', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(new Date('2026-08-29T12:03:11.000Z')),
    )
  })

  it('hiányzó vagy érvénytelen bemenetre gondolatjelet ad', () => {
    expect(formatHuDateTime(null)).toBe('—')
    expect(formatHuDateTime(undefined)).toBe('—')
    expect(formatHuDateTime('nem-datum')).toBe('—')
    expect(formatHuDateTime('')).toBe('—')
  })
})
