import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../config.js', () => ({
  config: { loginMaxFailed: 5, loginLockoutSeconds: 60 },
}))

import {
  checkIpFlood,
  checkLockout,
  clearFailures,
  recordFailure,
  resetLockouts,
} from './lockout.js'

const IP = '192.168.1.77' // a közös műhely-tablet
const T0 = 1_700_000_000_000

beforeEach(() => {
  resetLockouts()
})

describe('zárolás — userId + IP kulcs', () => {
  it('öt hibás próba után zárol, és mindig ad retryAfterSec-et', () => {
    for (let i = 1; i <= 4; i++) {
      const s = recordFailure('dolgozo-a', IP, T0)
      expect(s.locked).toBe(false)
      expect(s.failedCount).toBe(i)
    }
    const otodik = recordFailure('dolgozo-a', IP, T0)
    expect(otodik.locked).toBe(true)
    expect(otodik.retryAfterSec).toBeGreaterThan(0)
    expect(otodik.retryAfterSec).toBeLessThanOrEqual(60)

    const most = checkLockout('dolgozo-a', IP, T0)
    expect(most.locked).toBe(true)
    expect(most.retryAfterSec).toBe(60)
  })

  it('20 dolgozó, EGY IP, vegyes PIN — a hatodik helyes PIN nem kap 429-et', () => {
    const dolgozok = Array.from({ length: 20 }, (_, i) => `dolgozo-${i}`)

    // Az első öt dolgozó fejenként ötször elrontja ugyanarról a tabletről.
    for (const id of dolgozok.slice(0, 5)) {
      for (let i = 0; i < 5; i++) recordFailure(id, IP, T0)
      expect(checkLockout(id, IP, T0).locked).toBe(true)
    }

    // A hatodik dolgozó helyes PIN-nel jön — nem lehet zárolva.
    expect(checkLockout('dolgozo-5', IP, T0).locked).toBe(false)

    // És a maradék tizennégy sem.
    for (const id of dolgozok.slice(5)) {
      expect(checkLockout(id, IP, T0).locked).toBe(false)
    }
  })

  it('a sikeres belépés CSAK a saját számlálót nullázza', () => {
    for (let i = 0; i < 4; i++) recordFailure('dolgozo-a', IP, T0)
    for (let i = 0; i < 4; i++) recordFailure('dolgozo-b', IP, T0)

    clearFailures('dolgozo-a', IP)

    expect(checkLockout('dolgozo-a', IP, T0).failedCount).toBe(0)
    expect(checkLockout('dolgozo-b', IP, T0).failedCount).toBe(4)

    // A "b" ötödik hibája már zárol, az "a" pedig újra a nulláról indul.
    expect(recordFailure('dolgozo-b', IP, T0).locked).toBe(true)
    expect(recordFailure('dolgozo-a', IP, T0).locked).toBe(false)
  })

  it('ugyanaz a dolgozó másik gépről nincs zárolva', () => {
    for (let i = 0; i < 5; i++) recordFailure('dolgozo-a', IP, T0)
    expect(checkLockout('dolgozo-a', IP, T0).locked).toBe(true)
    expect(checkLockout('dolgozo-a', '10.0.0.9', T0).locked).toBe(false)
  })

  it('a zárolás lejár, és a számláló nullázódik', () => {
    for (let i = 0; i < 5; i++) recordFailure('dolgozo-a', IP, T0)
    expect(checkLockout('dolgozo-a', IP, T0 + 59_000).locked).toBe(true)

    const utana = checkLockout('dolgozo-a', IP, T0 + 61_000)
    expect(utana.locked).toBe(false)
    expect(utana.failedCount).toBe(0)
  })

  it('a régi hibák elévülnek — négy elgépelés fél év alatt nem zárol', () => {
    for (let i = 0; i < 4; i++) recordFailure('dolgozo-a', IP, T0)
    const kesobb = recordFailure('dolgozo-a', IP, T0 + 3_600_000)
    expect(kesobb.failedCount).toBe(1)
    expect(kesobb.locked).toBe(false)
  })
})

describe('IP-elárasztás — laza limit', () => {
  it('egy normál műszakkezdés belefér, a szkennelés nem', () => {
    for (let i = 0; i < 120; i++) {
      expect(checkIpFlood(IP, T0).locked).toBe(false)
    }
    const tul = checkIpFlood(IP, T0)
    expect(tul.locked).toBe(true)
    expect(tul.retryAfterSec).toBeGreaterThan(0)
  })

  it('az ablak lejárta után újra enged', () => {
    for (let i = 0; i < 130; i++) checkIpFlood(IP, T0)
    expect(checkIpFlood(IP, T0 + 61_000).locked).toBe(false)
  })
})
