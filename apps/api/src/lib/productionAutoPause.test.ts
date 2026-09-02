/**
 * Auto-Szünetel (56. döntés): 2 teljes munkanap műszak nélkül → a Gyártásban
 * rendelés Szünetel-re vált, systemActor-ral, production_log + audit sorral.
 * A tiszta szabályt a contracts `ordersToAutoPause` tesztje méri — itt azt,
 * hogy az ÍRÁS + napló tényleg megtörténik, és mást nem érint.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

// A config singleton Vitest alatt null (ld. helpers.ts fejléce) — a
// `systemActor()` a defaultAuditUser-t olvassa, ezért itt is mockolni kell.
vi.mock('../config.js', () => ({
  config: {
    devAuthBypass: true,
    jwtSecret: 'teszt-titok-'.padEnd(48, 'x'),
    sessionTtlSeconds: 3600,
    cookieSecure: false,
    defaultAuditUser: 'rendszer',
    pdfEngine: 'chromium',
    pdfChromiumPath: '/hamis/chromium',
    pdfArchiveDir: null,
    degraded: {},
  },
}))

import { getSqlite } from '../db/connection.js'
import { runProductionAutoPause } from './productionAutoPause.js'
import { buildTestApp } from '../test/helpers.js'

function seed(): void {
  const conn = getSqlite()
  conn.prepare(`insert into customers (id, name) values ('vevo-1', 'Fém Kft.')`).run()
  conn
    .prepare(
      `insert into products (id, customer_id, customer_name_snapshot, product_name)
       values ('termek-1', 'vevo-1', 'Fém Kft.', 'Fedél')`,
    )
    .run()
  const rendeles = conn.prepare(
    `insert into orders (id, customer_id, customer_name_snapshot, product_id, product_name, order_number, status)
     values (?, 'vevo-1', 'Fém Kft.', 'termek-1', 'Fedél', ?, ?)`,
  )
  rendeles.run('rend-regi', 'R-1', 'Gyártásban') // utolsó műszak: régen → szünetel
  rendeles.run('rend-friss', 'R-2', 'Gyártásban') // tegnapi műszak → marad
  rendeles.run('rend-ures', 'R-3', 'Gyártásban') // műszak nélkül → marad
  rendeles.run('rend-szamla', 'R-4', 'Számlázva') // végleges → nem érinti

  const shift = conn.prepare(
    `insert into production_shifts (id, order_id, date, shift, shots_count, produced_quantity)
     values (?, ?, ?, 'de', 100, 100)`,
  )
  shift.run('m-regi', 'rend-regi', '2026-08-21') // péntek
  shift.run('m-friss', 'rend-friss', '2026-08-25') // kedd
  shift.run('m-szamla', 'rend-szamla', '2026-08-01')
}

beforeEach(async () => {
  await buildTestApp()
  seed()
})

describe('runProductionAutoPause', () => {
  it('a 2+ munkanapja műszak nélküli Gyártásban rendelést Szünetel-re írja, loggal és audittal', () => {
    // Szerda 08-26: a péntek (08-21) óta hétfő+kedd = 2 teljes munkanap telt el.
    const paused = runProductionAutoPause(new Date('2026-08-26T08:00:00'))
    expect(paused).toEqual(['rend-regi'])

    const status = (id: string): string =>
      (getSqlite().prepare(`select status from orders where id = ?`).get(id) as { status: string })
        .status
    expect(status('rend-regi')).toBe('Szünetel')
    expect(status('rend-friss')).toBe('Gyártásban')
    expect(status('rend-ures')).toBe('Gyártásban')
    expect(status('rend-szamla')).toBe('Számlázva')

    const log = getSqlite()
      .prepare(`select action from production_logs where order_id = 'rend-regi'`)
      .all() as Array<{ action: string }>
    expect(log.map((l) => l.action)).toEqual(['Szüneteltetés'])

    const audit = getSqlite()
      .prepare(`select action, user_name from audit_log where entity_id = 'rend-regi'`)
      .all() as Array<{ action: string; user_name: string }>
    expect(audit).toHaveLength(1)
    expect(audit[0]!.action).toBe('update')
    expect(audit[0]!.user_name).toBe('rendszer') // systemActor

    // Második futás: már Szünetel — nem ír újra (idempotens).
    expect(runProductionAutoPause(new Date('2026-08-26T09:00:00'))).toEqual([])
  })
})
