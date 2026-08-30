/**
 * `allapotaDolgozonak` — a négy állapot PRIORITÁSI sorrendje (spec 5.4):
 * Szabadságon → Bent van → Végzett → Még nem érkezett. Tiszta függvény,
 * DOM nélkül tesztelhető — a rács renderelését a live-check fedi.
 */
import { describe, expect, it } from 'vitest'
import { allapotaDolgozonak } from './KioszkPage'

const zart = { inAt: '2026-08-29T05:00:00.000Z', outAt: '2026-08-29T09:00:00.000Z' }
const nyitott = { inAt: '2026-08-29T05:00:00.000Z', outAt: null }

describe('allapotaDolgozonak', () => {
  it('szabadságon lévő dolgozó akkor is „Szabadságon”, ha van nyitott sávja', () => {
    expect(allapotaDolgozonak(true, [nyitott])).toBe('szabadsag')
  })

  it('nyitott sávnál „Bent van” — a szabadság-jelzés hiányában is elsőbbséget élvez a zárt sávok előtt', () => {
    expect(allapotaDolgozonak(false, [zart, nyitott])).toBe('bent')
  })

  it('csak zárt sávoknál „Végzett”', () => {
    expect(allapotaDolgozonak(false, [zart])).toBe('vegzett')
  })

  it('sáv nélkül „Még nem érkezett”', () => {
    expect(allapotaDolgozonak(false, [])).toBe('nem-erkezett')
  })
})
