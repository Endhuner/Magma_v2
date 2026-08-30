/**
 * `keretAllas` — az éves szabadságkeret állása a jóváhagyott + függő
 * kérelmekből és a most igényelt időszakból. Ugyanazt a `workdaysBetween` /
 * `usedLeaveWorkdays` magot hívja, mint a szerver `frameStatus`-a — itt csak
 * az összeállítás logikáját teszteljük, tiszta függvényként.
 */
import { describe, expect, it } from 'vitest'
import { workdayFnFor } from '@produktivpro/contracts'
import { keretAllas } from './SzabadsagokPage'

const workdayFn = workdayFnFor()

describe('keretAllas', () => {
  it('másik dolgozó kérelmei nem számítanak bele', () => {
    const allas = keretAllas(
      [{ employeeId: 'masik', fromDate: '2026-01-05', toDate: '2026-01-09', status: 'approved' }],
      'en',
      2026,
      workdayFn,
      '2026-02-02',
      '2026-02-04',
    )
    expect(allas.jovahagyott).toBe(0)
  })

  it('a jóváhagyott és a függő kérelem külön oszlopban összegződik', () => {
    const allas = keretAllas(
      [
        { employeeId: 'en', fromDate: '2026-01-05', toDate: '2026-01-09', status: 'approved' }, // 5 munkanap
        { employeeId: 'en', fromDate: '2026-02-02', toDate: '2026-02-03', status: 'pending' }, // 2 munkanap
      ],
      'en',
      2026,
      workdayFn,
      '2026-03-02',
      '2026-03-02',
    )
    expect(allas.jovahagyott).toBe(5)
    expect(allas.fuggo).toBe(2)
    expect(allas.igenyelt).toBe(1)
    expect(allas.tervezett).toBe(8)
  })

  it('elutasított kérelem sem a jóváhagyottba, sem a függőbe nem számít', () => {
    const allas = keretAllas(
      [{ employeeId: 'en', fromDate: '2026-01-05', toDate: '2026-01-09', status: 'rejected' }],
      'en',
      2026,
      workdayFn,
      '2026-02-02',
      '2026-02-02',
    )
    expect(allas.jovahagyott).toBe(0)
    expect(allas.fuggo).toBe(0)
  })
})
