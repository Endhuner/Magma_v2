/**
 * Auto-Szünetel ütemező (56. döntés, 9. terv 2. feladat) — a `startTrashCleanup`
 * mintájára: induláskor egyszer, utána óránként lefuttatja a szabályt.
 *
 * A SZABÁLY a contracts tiszta `ordersToAutoPause` függvénye: a Gyártásban
 * lévő rendelés, aminek az utolsó műszakja óta 2 teljes munkanap telt el
 * (munkanaptár, magyar ünnepekkel), `Szünetel`-re vált — systemActor-ral,
 * production_log + audit sorral, a commit UTÁN broadcast('orders')-szel.
 * Műszak nélküli és végleges státuszú rendelést nem érint.
 */
import { randomUUID } from 'node:crypto'
import type { Logger } from 'pino'
import { ordersToAutoPause } from '@produktivpro/contracts'
import { getSqlite } from '../db/connection.js'
import { getWorkdayFn } from './appSettings.js'
import { recordAudit, systemActor } from './auditService.js'
import { withBusyRetry } from './errors.js'
import { broadcast } from './sseBroadcaster.js'

/**
 * Egy futás: a szüneteltetendő rendelések átírása. A visszaadott lista a
 * ténylegesen átírt rendelés-azonosítók (a teszt és a napló ezt méri).
 */
export function runProductionAutoPause(now: Date = new Date(), log?: Logger): string[] {
  const sqlite = getSqlite()

  const orders = sqlite
    .prepare(`SELECT id, status, order_number, product_id FROM orders WHERE status = 'Gyártásban'`)
    .all() as Array<{ id: string; status: string; order_number: string; product_id: string }>

  const utolso = sqlite
    .prepare(`SELECT order_id, MAX(date) AS last FROM production_shifts GROUP BY order_id`)
    .all() as Array<{ order_id: string; last: string }>
  const lastByOrder = Object.fromEntries(utolso.map((u) => [u.order_id, u.last]))

  const toPause = ordersToAutoPause(orders, lastByOrder, getWorkdayFn(log), now)
  if (toPause.length === 0) return []

  const actor = systemActor()
  const paused: string[] = []
  const run = sqlite.transaction((): void => {
    for (const id of toPause) {
      const order = orders.find((o) => o.id === id)!
      sqlite
        .prepare(`UPDATE orders SET status = 'Szünetel', updated_at = ? WHERE id = ?`)
        .run(new Date().toISOString(), id)
      sqlite
        .prepare(
          `INSERT INTO production_logs (id, product_id, order_id, action, notes, user_id, created_at)
           VALUES (?, ?, ?, 'Szüneteltetés', ?, NULL, ?)`,
        )
        .run(
          randomUUID(),
          order.product_id,
          id,
          `Automatikus szüneteltetés: 2 munkanapja nincs műszak (utolsó: ${lastByOrder[id] ?? '—'}).`,
          new Date().toISOString(),
        )
      recordAudit(
        {
          entityType: 'order',
          entityId: id,
          entityName: order.order_number,
          action: 'update',
          changes: [
            { field: 'status', label: 'Állapot', before: 'Gyártásban', after: 'Szünetel' },
          ],
          notes: 'Automatikus szüneteltetés (2 munkanap műszak nélkül).',
          actor,
        },
        sqlite,
      )
      paused.push(id)
    }
  })
  withBusyRetry(() => run.immediate())

  // Jelzés a commit UTÁN (44. döntés).
  for (const id of paused) {
    broadcast('orders', 'update', id)
    broadcast('production-overview', 'update', id)
  }
  return paused
}

/** Óránként. */
const ORA_MS = 3_600_000

/** Induláskor egyszer, utána óránként — a `startTrashCleanup` mintája. */
export function startProductionAutoPause(log: Logger): NodeJS.Timeout {
  const futas = (): void => {
    try {
      const paused = runProductionAutoPause(new Date(), log)
      if (paused.length > 0) {
        log.info(`[gyártás] ${paused.length} rendelés automatikusan szüneteltetve`)
      }
    } catch (err) {
      // Nem állítjuk meg az ütemezést: egy óra múlva újra próbálja. De HANGOS.
      log.error({ err }, '[gyártás] az auto-szüneteltetés nem sikerült')
    }
  }

  futas()
  const timer = setInterval(futas, ORA_MS)
  timer.unref()
  return timer
}
