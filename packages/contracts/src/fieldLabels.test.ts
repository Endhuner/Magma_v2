/**
 * A közös mezőcímke-szótár: a Változásnapló (szerver, audit-entitás névvel) és
 * az ütközés-dialógus (kliens, URL-szegmenssel) UGYANARRA a mezőre ugyanazt a
 * magyar feliratot kapja.
 */
import { describe, expect, it } from 'vitest'
import { displayValue, fieldLabelFor } from './fieldLabels.ts'

describe('fieldLabelFor', () => {
  it('audit-entitás névvel (szerver-oldali hívás)', () => {
    expect(fieldLabelFor('shift', 'shotsCount')).toBe('Lövésszám')
    expect(fieldLabelFor('order', 'amountPc')).toBe('Mennyiség (db)')
  })

  it('URL-szegmenssel is (kliens-oldali hívás) — ugyanaz a felirat', () => {
    expect(fieldLabelFor('shifts', 'shotsCount')).toBe('Lövésszám')
    expect(fieldLabelFor('orders', 'amountPc')).toBe('Mennyiség (db)')
    expect(fieldLabelFor('delivery-notes', 'shippedQuantities')).toBe('Szállított mennyiségek')
  })

  it('a műszakra befagyasztott fészekszám is nevesítve van', () => {
    expect(fieldLabelFor('shifts', 'nestCount')).toBe('Fészekszám')
  })

  it('közös mező → közös felirat; ismeretlen mező → maga a mezőnév', () => {
    expect(fieldLabelFor('shifts', 'notes')).toBe('Megjegyzés')
    expect(fieldLabelFor('nincs-ilyen', 'valamiIsmeretlen')).toBe('valamiIsmeretlen')
  })
})

describe('displayValue', () => {
  it('üres/hiányzó → kötőjel, logikai → Igen/Nem, szám → magyar tagolás', () => {
    expect(displayValue(null)).toBe('—')
    expect(displayValue('')).toBe('—')
    expect(displayValue(true)).toBe('Igen')
    expect(displayValue(101250)).toBe((101250).toLocaleString('hu-HU'))
    expect(displayValue(101250)).toMatch(/^101.250$/)
  })

  it('a hosszú JSON (pl. egy teljes tételsor-tömb) csonkolva megy ki', () => {
    const hosszu = displayValue(Array.from({ length: 40 }, (_, i) => ({ sor: i })))
    expect(hosszu.length).toBeLessThanOrEqual(80)
    expect(hosszu.endsWith('…')).toBe(true)
  })
})
