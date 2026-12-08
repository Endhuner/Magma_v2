/**
 * A „van-e mit élesíteni" döntés. Ez az a hely, ahol egy hiba frissítést
 * REJTENE EL — ezért a tévedés irányát mondjuk ki: kétség esetén inkább
 * felajánlja (legfeljebb fölösleges újraépítés), mint hogy elhallgassa.
 */
import { describe, expect, it } from 'vitest'
import { vanUjVerzio } from './FrissitesPage'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

describe('vanUjVerzio', () => {
  it('nincs elérhető verzió (a figyelő még nem nézett a GitHubra) → nincs gomb', () => {
    expect(vanUjVerzio({ fut: { verzio: '4.49.0', commit: A }, elerheto: null })).toBe(false)
  })

  it('eltérő verzió → felajánlja, akkor is, ha a futó commit ismeretlen', () => {
    expect(vanUjVerzio({ fut: { verzio: '4.49.0', commit: null }, elerheto: { verzio: '4.50.0', commit: B } })).toBe(true)
  })

  it('azonos verzió, de ismert és eltérő commit (pl. README) → felajánlja', () => {
    expect(vanUjVerzio({ fut: { verzio: '4.49.0', commit: A }, elerheto: { verzio: '4.49.0', commit: B } })).toBe(true)
  })

  it('azonos verzió, ismeretlen commit → nincs gomb (a verzió-szabály dönt)', () => {
    expect(vanUjVerzio({ fut: { verzio: '4.49.0', commit: null }, elerheto: { verzio: '4.49.0', commit: B } })).toBe(false)
  })

  it('azonos verzió és azonos commit → a legfrissebb fut', () => {
    expect(vanUjVerzio({ fut: { verzio: '4.49.0', commit: A }, elerheto: { verzio: '4.49.0', commit: A } })).toBe(false)
  })
})
