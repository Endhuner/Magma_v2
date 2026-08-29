import { describe, expect, it } from 'vitest'

import {
  localTimeToIso,
  normalizeName,
  parseDecimal,
  parseIntegerStrict,
  parseJsonArray,
  parseJsonObject,
  sequenceNumberValue,
  stripUnitSuffix,
} from './convert.js'

describe('parseDecimal — a kötött konverziós sorrend', () => {
  it('levágja a " kg" utótagot, majd a vesszőt pontra cseréli', () => {
    // A v3 orders.gross_weight_kg mind a 26 értéke ilyen alakú.
    expect(parseDecimal('12,5 kg')).toEqual({ ok: true, value: 12.5 })
  })

  it('a magyar vesszős tizedest NEM csonkolja — ez a ~30%-os néma súlyhiba', () => {
    // SQLite CAST-tal 3.0 és 1.0 lenne. Ezek valódi, élő products.weight_per_piece értékek.
    expect(parseDecimal('3,5')).toEqual({ ok: true, value: 3.5 })
    expect(parseDecimal('1,1')).toEqual({ ok: true, value: 1.1 })
  })

  it('levágja az " óra" utótagot', () => {
    expect(parseDecimal('8 óra')).toEqual({ ok: true, value: 8 })
    expect(parseDecimal('1389 óra')).toEqual({ ok: true, value: 1389 })
  })

  it('a gondolatjel HIBA, nem nulla', () => {
    const result = parseDecimal('—')
    expect(result.ok).toBe(false)
    // Ha ez valaha 0-t adna, a hiányzó adat csendben nullává válna.
    expect(result).not.toEqual({ ok: true, value: 0 })
  })

  it('az üres érték null — "nincs adat", nem nulla', () => {
    expect(parseDecimal('')).toEqual({ ok: true, value: null })
    expect(parseDecimal('   ')).toEqual({ ok: true, value: null })
    expect(parseDecimal(null)).toEqual({ ok: true, value: null })
    expect(parseDecimal(undefined)).toEqual({ ok: true, value: null })
  })

  it('a "0" nulla, NEM null', () => {
    expect(parseDecimal('0')).toEqual({ ok: true, value: 0 })
    expect(parseDecimal('0.0 kg')).toEqual({ ok: true, value: 0 })
    expect(parseDecimal(0)).toEqual({ ok: true, value: 0 })
  })

  it('a nem szám alakokat elutasítja, nem értelmezi félre', () => {
    for (const raw of ['n/a', '-', 'kg', '0x10', '1e5', 'kb. 25 kg', 'NaN', 'Infinity']) {
      expect(parseDecimal(raw).ok, raw).toBe(false)
    }
  })

  it('a vessző+pont együtt kétértelmű, ezért hiba', () => {
    expect(parseDecimal('1.234,5').ok).toBe(false)
  })

  it('a pontos tizedest változatlanul átengedi', () => {
    expect(parseDecimal('3853.1 kg')).toEqual({ ok: true, value: 3853.1 })
    expect(parseDecimal('0.225')).toEqual({ ok: true, value: 0.225 })
  })
})

describe('parseIntegerStrict', () => {
  it('egész értéket ad', () => {
    expect(parseIntegerStrict('10000')).toEqual({ ok: true, value: 10000 })
    expect(parseIntegerStrict('0')).toEqual({ ok: true, value: 0 })
    expect(parseIntegerStrict('')).toEqual({ ok: true, value: null })
  })

  it('a tizedesjegy hiba, nem kerekítés', () => {
    expect(parseIntegerStrict('3,5').ok).toBe(false)
    expect(parseIntegerStrict('2.7').ok).toBe(false)
  })
})

describe('stripUnitSuffix', () => {
  it('csak akkor vág, ha az utótag előtt szám vagy szóköz áll', () => {
    expect(stripUnitSuffix('6911.6 kg')).toBe('6911.6')
    expect(stripUnitSuffix('16 óra')).toBe('16')
    expect(stripUnitSuffix('Systec')).toBe('Systec')
    expect(stripUnitSuffix('kg')).toBe('kg')
  })
})

describe('normalizeName', () => {
  it('ékezet- és kisbetű-érzéketlen, a belső szóközöket összevonja', () => {
    expect(normalizeName('  Systec  Pos-Technology   Gmbh ')).toBe('systec pos-technology gmbh')
    expect(normalizeName('Árvíztűrő Tükörfúrógép')).toBe('arvizturo tukorfurogep')
    expect(normalizeName(null)).toBe('')
  })
})

describe('localTimeToIso', () => {
  it('a v3 helyi dátum+idő párost ISO UTC-re hozza', () => {
    // Valós sor: date=2026-07-12, in_time=05:44, created_at=2026-07-12T03:44:37.168Z (CEST, +2).
    expect(localTimeToIso('2026-07-12', '05:44', 'Europe/Budapest')).toEqual({
      ok: true,
      value: '2026-07-12T03:44:00.000Z',
    })
  })

  it('télen +1 órával számol, nem +2-vel', () => {
    expect(localTimeToIso('2026-01-12', '05:44', 'Europe/Budapest')).toEqual({
      ok: true,
      value: '2026-01-12T04:44:00.000Z',
    })
  })

  it('az üres időpont null (nyitott sáv), az érvénytelen hiba', () => {
    expect(localTimeToIso('2026-07-12', '', 'Europe/Budapest')).toEqual({ ok: true, value: null })
    expect(localTimeToIso('2026-07-12', '25:00', 'Europe/Budapest').ok).toBe(false)
    expect(localTimeToIso('2026.07.12', '05:44', 'Europe/Budapest').ok).toBe(false)
  })
})

describe('JSON-konverterek', () => {
  it('a sérült JSON hiba, nem néma üres érték', () => {
    expect(parseJsonArray('[]')).toEqual({ ok: true, value: [] })
    expect(parseJsonArray('')).toEqual({ ok: true, value: [] })
    expect(parseJsonArray('{"a":1}').ok).toBe(false)
    expect(parseJsonArray('[1,').ok).toBe(false)
    expect(parseJsonObject('{"a":1}')).toEqual({ ok: true, value: { a: 1 } })
    expect(parseJsonObject('[1]').ok).toBe(false)
  })
})

describe('sequenceNumberValue', () => {
  it('a SZL####/CMR#### alakból kiolvassa a számot', () => {
    expect(sequenceNumberValue('SZL0021', 'SZL')).toBe(21)
    expect(sequenceNumberValue('CMR0009', 'CMR')).toBe(9)
  })

  it('a v3 harmadik, sosem generált formátumát nem érti félre', () => {
    expect(sequenceNumberValue('SZL-2025-0001', 'SZL')).toBeNull()
  })
})
