/**
 * Az ütközés-dialógus adatának magja (409): melyik mező kerül a táblázatba.
 *
 * ILLESZTÉSI VIZSGÁLAT (FEL-01). A dialógus a patch kulcsait UNIÓZTA a teljes
 * szerver-rekord kulcsaival, tehát olyan sorokat is felsorolt, amikhez a
 * felhasználó hozzá sem nyúlt — és azokra a „A te verziód" oszlop valótlant
 * állított (a szerkesztés előtti alapértéket, vagy „—"-t egy hiányzó oszlopra).
 */
import { describe, expect, it } from 'vitest'
import { elteresekBol } from './queries'

const alap = {
  id: 'm-1',
  updatedAt: '2026-09-07T05:00:00.000Z',
  shotsCount: 2000,
  producedQuantity: 8000,
  notes: '',
}

const szerver = {
  id: 'm-1',
  updatedAt: '2026-09-07T05:01:00.000Z',
  shotsCount: 2500,
  producedQuantity: 10000,
  nestCount: 4,
  notes: 'Masik ember irta',
}

describe('elteresekBol', () => {
  it('csak azt sorolja fel, amit a felhasználó ténylegesen menteni akart', () => {
    const { elteresek, egyebek } = elteresekBol(alap, szerver, { shotsCount: 2222 })
    expect(elteresek).toEqual([{ mezo: 'shotsCount', sajat: 2222, szerver: 2500 }])
    // producedQuantity + nestCount + notes — a szerver mozdította el őket
    expect(egyebek).toBe(3)
  })

  it('a küldött, de nem ütköző mező nem kerül a táblázatba', () => {
    const { elteresek, egyebek } = elteresekBol(alap, szerver, { shotsCount: 2500, notes: 'x' })
    expect(elteresek.map((e) => e.mezo)).toEqual(['notes'])
    expect(egyebek).toBe(2)
  })

  it('a verzió-mezők sosem eltérések', () => {
    const { elteresek, egyebek } = elteresekBol(alap, szerver, {})
    expect(elteresek).toEqual([])
    expect(egyebek).toBe(4)
  })
})
