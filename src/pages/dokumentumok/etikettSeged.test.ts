/**
 * Az Etikett-áttekintő szűrése és pipa-származtatása (10. terv 6. feladat).
 */
import { describe, expect, it } from 'vitest'
import {
  ALAP_ETIKETT_NEZET,
  pipaAllapot,
  szurtSorok,
  type EtikettSor,
  type EtikettNezet,
} from './etikettSeged'

function sor(reszlet: Partial<EtikettSor>): EtikettSor {
  return {
    id: 'r',
    orderNumber: '',
    ownOrderNumber: '',
    customerName: '',
    productName: '',
    designation: '',
    status: 'Felvéve',
    requiredDate: '2026-02-01',
    boxesCount: null,
    palletsCount: null,
    labelDoneAt: '',
    palletLabelDoneAt: '',
    updatedAt: '2026-01-01T00:00:00.000Z',
    szl: false,
    cmr: false,
    ...reszlet,
  }
}

function nezet(reszlet: Partial<EtikettNezet> = {}): EtikettNezet {
  return { ...ALAP_ETIKETT_NEZET, ...reszlet }
}

describe('pipaAllapot', () => {
  it('üres mező = nincs kész, felirat nélkül', () => {
    expect(pipaAllapot('')).toEqual({ kesz: false, cimke: '' })
    expect(pipaAllapot(null)).toEqual({ kesz: false, cimke: '' })
  })

  it('időbélyeg = kész, magyar dátum-felirattal (időpont nélkül)', () => {
    expect(pipaAllapot('2026-09-01T08:00:00.000Z')).toEqual({
      kesz: true,
      cimke: '2026. 09. 01.',
    })
  })
})

describe('szurtSorok', () => {
  const sorok = [
    sor({ id: 'a', status: 'Felvéve', orderNumber: 'M-001', customerName: 'Seidel' }),
    sor({ id: 'b', status: 'Kiszállítva', orderNumber: 'M-002', customerName: 'Marelli' }),
    sor({ id: 'c', status: 'Kész', orderNumber: 'M-003', requiredDate: '2025-11-30' }),
    // Az élő adatban a 17 JEGYES rendelés MIND Számlázva — a szerver már nem
    // szűri ki őket, tehát az elrejtésnek itt is működnie kell.
    sor({ id: 'd', status: 'Számlázva', orderNumber: 'M-004', szl: true, cmr: true }),
  ]

  it('alapból elrejti a Kiszállítva-t ÉS a Számlázva-t („kész elrejtése" be)', () => {
    expect(szurtSorok(sorok, nezet()).map((s) => s.id)).toEqual(['a', 'c'])
  })

  it('a kapcsoló kikapcsolva mindent mutat', () => {
    expect(szurtSorok(sorok, nezet({ keszElrejt: false })).map((s) => s.id)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ])
  })

  it('a kifejezett állapot-választás FELÜLÍRJA az elrejtést', () => {
    expect(szurtSorok(sorok, nezet({ allapotok: ['Kiszállítva'] })).map((s) => s.id)).toEqual([
      'b',
    ])
  })

  it('év a határidőből', () => {
    expect(szurtSorok(sorok, nezet({ ev: '2025' })).map((s) => s.id)).toEqual(['c'])
  })

  it('keresés: rendelésszám és vevőnév, kis-nagybetűre érzéketlen', () => {
    expect(szurtSorok(sorok, nezet({ q: 'm-00' })).map((s) => s.id)).toEqual(['a', 'c'])
    expect(szurtSorok(sorok, nezet({ q: 'seidel' })).map((s) => s.id)).toEqual(['a'])
    expect(szurtSorok(sorok, nezet({ q: 'nincs ilyen' }))).toEqual([])
  })
})
