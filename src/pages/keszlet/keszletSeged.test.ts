/** A /keszlet tiszta segédei (10. terv 2. feladat). */
import { describe, expect, it } from 'vitest'
import { alacsonyTetelek, keszletStatusz, polcHely, szurtTetelek } from './keszletSeged'

describe('polcHely — helykód-értelmezés', () => {
  it('ÁLLVÁNY-SZINT-REKESZ; nem illeszkedő → null („hely nélküli")', () => {
    expect(polcHely('A-2-3')).toEqual({ allvany: 'A', szint: 2, rekesz: 3 })
    expect(polcHely('raktár hátul')).toBeNull()
    expect(polcHely('')).toBeNull()
    expect(polcHely('A-2')).toBeNull()
  })
})

describe('keszletStatusz — fix küszöbök (v3 9.2)', () => {
  it('0 → nincs, <50 → alacsony, <200 → közepes, különben megfelelő', () => {
    expect(keszletStatusz(0)).toBe('nincs')
    expect(keszletStatusz(49)).toBe('alacsony')
    expect(keszletStatusz(199)).toBe('kozepes')
    expect(keszletStatusz(200)).toBe('megfelelo')
  })
})

describe('alacsonyTetelek — lowStock-banner', () => {
  it('csak beállított küszöbű terméknél, quantity < küszöb', () => {
    expect(
      alacsonyTetelek([
        { quantity: 10, lowStockThreshold: 20 },
        { quantity: 10, lowStockThreshold: null },
        { quantity: 30, lowStockThreshold: 20 },
      ]),
    ).toHaveLength(1)
  })
})

describe('szurtTetelek — kereső', () => {
  const tetelek = [
    { productName: 'Zárófedél', drawingNumber: 'RSZ-1', customerNameSnapshot: 'Seidel', location: 'A-2-3' },
    { productName: 'Kupak', drawingNumber: 'K-9', customerNameSnapshot: 'Váradi Kft', location: '' },
  ]

  it('terméknév/rajzszám/vevő/hely, ékezet-érzéketlen', () => {
    expect(szurtTetelek(tetelek, 'zarofedel')).toHaveLength(1)
    expect(szurtTetelek(tetelek, 'rsz-1')).toHaveLength(1)
    expect(szurtTetelek(tetelek, 'varadi')).toHaveLength(1)
    expect(szurtTetelek(tetelek, 'a-2-3')).toHaveLength(1)
    expect(szurtTetelek(tetelek, '')).toHaveLength(2)
    expect(szurtTetelek(tetelek, 'nincsilyen')).toHaveLength(0)
  })
})
