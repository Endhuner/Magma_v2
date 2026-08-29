import { describe, expect, it } from 'vitest'
import { cronMatches, isValidCron, nextCronRun, parseCron } from './cron.js'

describe('cron-nyelvtan', () => {
  it("a '0 6,18 * * *' napi kétszer, 6 és 18 órakor illeszkedik", () => {
    const cron = parseCron('0 6,18 * * *')
    expect(cronMatches(cron, new Date(2026, 7, 29, 6, 0))).toBe(true)
    expect(cronMatches(cron, new Date(2026, 7, 29, 18, 0))).toBe(true)
    expect(cronMatches(cron, new Date(2026, 7, 29, 18, 1))).toBe(false)
    expect(cronMatches(cron, new Date(2026, 7, 29, 7, 0))).toBe(false)
  })

  it('a következő futás a megadott időpont UTÁN van, percre pontosan', () => {
    const cron = parseCron('0 6,18 * * *')
    expect(nextCronRun(cron, new Date(2026, 7, 29, 12, 30, 45))).toEqual(
      new Date(2026, 7, 29, 18, 0, 0, 0),
    )
    // Este 18:00 UTÁN a következő már a másnap reggeli.
    expect(nextCronRun(cron, new Date(2026, 7, 29, 18, 0, 0))).toEqual(
      new Date(2026, 7, 30, 6, 0, 0, 0),
    )
  })

  it('a */15 lépés és a tartomány is működik', () => {
    const cron = parseCron('*/15 9-17 * * *')
    expect(cronMatches(cron, new Date(2026, 7, 29, 9, 15))).toBe(true)
    expect(cronMatches(cron, new Date(2026, 7, 29, 17, 45))).toBe(true)
    expect(cronMatches(cron, new Date(2026, 7, 29, 18, 0))).toBe(false)
    expect(cronMatches(cron, new Date(2026, 7, 29, 9, 20))).toBe(false)
  })

  it('a cron 7-es vasárnapja ugyanaz, mint a 0', () => {
    const cron = parseCron('0 3 * * 7')
    // 2026-08-30 vasárnap.
    expect(cronMatches(cron, new Date(2026, 7, 30, 3, 0))).toBe(true)
    expect(cronMatches(cron, new Date(2026, 7, 31, 3, 0))).toBe(false)
  })

  it('szűkített nap ÉS hét esetén VAGY-kapcsolat (POSIX-szabály)', () => {
    const cron = parseCron('0 6 1 * 1')
    // 2026-09-01 kedd → csak a hónap napja illeszkedik.
    expect(cronMatches(cron, new Date(2026, 8, 1, 6, 0))).toBe(true)
    // 2026-09-07 hétfő → csak a hét napja illeszkedik.
    expect(cronMatches(cron, new Date(2026, 8, 7, 6, 0))).toBe(true)
    // 2026-09-02 szerda → egyik sem.
    expect(cronMatches(cron, new Date(2026, 8, 2, 6, 0))).toBe(false)
  })

  it('a soha nem illeszkedő kifejezésre null jön vissza (nem végtelen ciklus)', () => {
    // Február 30. nem létezik.
    expect(nextCronRun(parseCron('0 6 30 2 *'), new Date(2026, 0, 1))).toBeNull()
  })

  it('az érvénytelen kifejezés dob, és az isValidCron ugyanarra mond nemet', () => {
    for (const bad of ['0 6 * *', '61 6 * * *', '0 6 0 * *', '0 6 * * *  extra', '*/0 6 * * *']) {
      expect(isValidCron(bad)).toBe(false)
    }
    expect(() => parseCron('0 6 * *')).toThrow(/öt mezős/)
    // Amit az ütemező megért, azt a config is elfogadja — egy nyelvtan van.
    for (const good of ['0 6,18 * * *', '*/15 9-17 * * 1-5', '0 3 * * 7']) {
      expect(isValidCron(good)).toBe(true)
      expect(() => parseCron(good)).not.toThrow()
    }
  })
})
