/**
 * Gyártástervezés — a hívó tranzakcióján BELÜL futó írás-segédek (9. terv
 * 4. feladat).
 *
 * MIÉRT lib és nem a routes/planning.ts: a `removePlanningForClosedOrder`-t a
 * `productionService` (order-status Kész-ág) és az `orders.ts` beforeUpdate-
 * horga is hívja. Ha ez a route-modulban élne, a service a route-on keresztül
 * behúzná az `authGuards` → `config` láncot — Vitest alatt a config-mock ELŐTT
 * (a tesztfájl a service-t a helpers előtt importálja), és minden kérés 500-zal
 * halna. A rétegzés amúgy is ezt kéri: service nem importál route-ot.
 */
import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { recordAudit, type AuditActor } from './auditService.js'

export interface AssignmentRow {
  id: string
  machine_id: string
  order_id: string
  position: number
}

/**
 * Append-only napló-sor. A rendelés megjelenítő-mezői ITT, a naplózás
 * pillanatában fagynak a sorba — a rendelés későbbi átírása nem érinti őket.
 * Törölt rendelésnél üres cache-mezőkkel is íródik a sor (a mozgás tény).
 */
export function irTervNaplo(
  sqlite: Database.Database,
  entry: {
    machineId: string
    orderId: string
    action: 'assigned' | 'removed' | 'moved'
    fromMachineId?: string
  },
  actor: AuditActor,
): string {
  const rendeles = sqlite
    .prepare(
      `select product_name, designation, own_order_number, customer_name_snapshot
         from orders where id = ?`,
    )
    .get(entry.orderId) as
    | { product_name: string; designation: string; own_order_number: string; customer_name_snapshot: string }
    | undefined
  const id = randomUUID()
  sqlite
    .prepare(
      `insert into machine_planning_log
         (id, machine_id, order_id, action, product_name, designation, own_order_number,
          customer, from_machine_id, user_id, user_name, timestamp)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      entry.machineId,
      entry.orderId,
      entry.action,
      rendeles?.product_name ?? '',
      rendeles?.designation ?? '',
      rendeles?.own_order_number ?? '',
      rendeles?.customer_name_snapshot ?? '',
      entry.fromMachineId ?? '',
      actor.userId ?? '',
      actor.userName,
      new Date().toISOString(),
    )
  return id
}

/** A gép sorának vége: max(position)+1, üres gépen 0. */
export function kovetkezoPosition(sqlite: Database.Database, machineId: string): number {
  const row = sqlite
    .prepare(
      `select coalesce(max(position) + 1, 0) as n from machine_planning_assignments where machine_id = ?`,
    )
    .get(machineId) as { n: number }
  return row.n
}

/**
 * Levétel a gépről a rendelés lezárásakor — IDEMPOTENS: hozzárendelés nélkül
 * nem csinál semmit (`false`). A hívó tranzakcióján belül fut (orders
 * beforeUpdate-horog, production/order-status Kész-ág, DELETE végpont) —
 * a v3 kliens-oldali fire-and-forget fetch-e árva hozzárendelést hagyhatott,
 * itt a levétel a státusz-váltással EGYÜTT ér célba vagy görged vissza.
 * Broadcastot NEM ad ki (44. döntés: az a commit utáni hívó dolga).
 */
export function removePlanningForClosedOrder(
  orderId: string,
  sqlite: Database.Database,
  actor: AuditActor,
): boolean {
  const row = sqlite
    .prepare(`select id, machine_id, order_id, position from machine_planning_assignments where order_id = ?`)
    .get(orderId) as AssignmentRow | undefined
  if (!row) return false
  sqlite.prepare(`delete from machine_planning_assignments where id = ?`).run(row.id)
  irTervNaplo(sqlite, { machineId: row.machine_id, orderId, action: 'removed' }, actor)
  recordAudit(
    {
      entityType: 'machinePlanning',
      entityId: row.id,
      entityName: `${orderId} ↮ ${row.machine_id}`,
      action: 'delete',
      actor,
    },
    sqlite,
  )
  return true
}
