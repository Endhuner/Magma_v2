/**
 * A kliens-oldali szint-feloldás zárva bukása (biztonsági vizsgálat, F9).
 *
 * A hook maga React-környezetet kérne; a mérendő logika viszont az egy
 * elágazás, ami eldönti, mit mutassunk, amíg a szerver hallgat.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_ROLE_PERMISSIONS, fullLevels } from '@produktivpro/contracts'
import { hatalyosSzintek } from './permissions'

describe('hatalyosSzintek', () => {
  it('betöltés közben `null` — NEM a szerep alapértelmezése', () => {
    expect(hatalyosSzintek('loading', undefined)).toBeNull()
    expect(hatalyosSzintek('auth', undefined)).toBeNull()
    expect(hatalyosSzintek('anon', undefined)).toBeNull()
  })

  it('a szerver válasza nyer', () => {
    expect(hatalyosSzintek('auth', DEFAULT_ROLE_PERMISSIONS.operator)).toEqual(
      DEFAULT_ROLE_PERMISSIONS.operator,
    )
  })

  it('bypass módban az ál-admin teljes jogú (nincs kihez fordulni)', () => {
    expect(hatalyosSzintek('bypass', undefined)).toEqual(fullLevels())
  })
})
