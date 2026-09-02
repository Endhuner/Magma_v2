/**
 * Gyártás-mutációk — a mentés-tranzakció EGYETLEN helye (9. terv 2. feladat).
 *
 * A v3-ban a műszakmentés automatika-lánca (túltermelés-szétosztás →
 * készlet-bevét → auto-státusz → termelési log) KLIENS-oldali hívásláncként
 * futott — párhuzamos kliensek fél-kész állapotot hagyhattak. Itt minden
 * mellékhatás EGY better-sqlite3 tranzakció: vagy minden megtörténik
 * (műszak-sor + készlet + rendelés-státusz + production_log + audit), vagy
 * semmi. A broadcast a commit UTÁN megy ki (44. döntés).
 *
 * Kulcsszabályok:
 *  - A gyártott darab a MENTÉSKORI fészekszámmal FAGY (db/doboz-precedens):
 *    a termék későbbi átírása nem számolja újra a régi műszakot.
 *  - Túltermelés (57. döntés): a felesleg a következő azonos termékű, nem
 *    végleges rendelésre könyvelődik folytonos vég-számlálóval; ha nincs
 *    ilyen, az eredetin marad túlteljesítésként.
 *  - Auto-státusz (56. döntés): az első legyártott darab a Felvéve/Szünetel
 *    rendelést Gyártásban-ra lépteti; Kész/Kiszállítva/Számlázva rendelést
 *    az automatika SOHA nem ír át (a Kész-hez ember kell — dialógus +
 *    POST /production/order-status).
 *  - A production_logs append-only: kizárólag ezek a tranzakciók írják.
 *
 * Ismert perem (kimondva): a lomtárból visszaállított műszak készletet NEM
 * könyvel újra (a generikus restoreFromTrash nem tud horgot) — a
 * visszaállítás admin-művelet, a készletet kézzel kell egyeztetni; a v3-ban
 * is így volt. Készlet-broadcast nincs: az `inventory` SSE-típusnak még
 * nincs erőforrása (a Készlet-terv dolga).
 */
import { randomUUID } from 'node:crypto'
import { isoDate, producedFrom, splitShift } from '@produktivpro/contracts'
import { getSqlite } from '../db/connection.js'
import { removePlanningForClosedOrder } from './planningService.js'
import { NotFoundError, ValidationError, withBusyRetry } from './errors.js'
import { recordAudit, diffChanges, type AuditActor } from './auditService.js'
import { broadcast } from './sseBroadcaster.js'
import { moveToTrash, registerTrashable } from './trashService.js'

// A műszak és a selejt LOMTÁRAZÓDIK (a v3 trash-ben 2 törölt műszak volt) —
// a regisztráció itt, a mutációkkal együtt (a gyáron kívül vagyunk).
registerTrashable('shift', { table: 'production_shifts', nameColumn: 'date' })
registerTrashable('defect', { table: 'production_defects', nameColumn: 'reason' })

/** A gyártási automatika által SOHA nem írható (végleges) státuszok. */
const VEGLEGES = ['Kész', 'Kiszállítva', 'Számlázva'] as const

function nowIso(): string {
  return new Date().toISOString()
}

interface OrderRow {
  id: string
  product_id: string
  order_number: string
  own_order_number: string
  product_name: string
  customer_id: string | null
  customer_name_snapshot: string
  amount_pc: number
  status: string
}

interface ProductRow {
  id: string
  product_name: string
  drawing_number: string
  nest_count: number | null
  auto_update_inventory: number
}

interface ShiftRow {
  id: string
  order_id: string
  date: string
  shift: string
  shots_count: number
  produced_quantity: number
  notes: string
  user_id: string | null
  end_shots_absolute: number | null
  machine_id: string | null
  created_at: string
  updated_at: string
}

function loadOrder(orderId: string): OrderRow {
  const row = getSqlite()
    .prepare(
      `SELECT id, product_id, order_number, own_order_number, product_name, customer_id,
              customer_name_snapshot, amount_pc, status
         FROM orders WHERE id = ?`,
    )
    .get(orderId) as OrderRow | undefined
  if (!row) throw new NotFoundError('A rendelés nem található.')
  return row
}

function loadProduct(productId: string): ProductRow | undefined {
  return getSqlite()
    .prepare(
      `SELECT id, product_name, drawing_number, nest_count, auto_update_inventory
         FROM products WHERE id = ?`,
    )
    .get(productId) as ProductRow | undefined
}

/** Egy rendelés eddig gyártott darabszáma. */
export function producedTotalOf(orderId: string): number {
  const row = getSqlite()
    .prepare(`SELECT COALESCE(SUM(produced_quantity), 0) AS n FROM production_shifts WHERE order_id = ?`)
    .get(orderId) as { n: number }
  return row.n
}

function defectsTotalOf(orderId: string): number {
  const row = getSqlite()
    .prepare(`SELECT COALESCE(SUM(quantity), 0) AS n FROM production_defects WHERE order_id = ?`)
    .get(orderId) as { n: number }
  return row.n
}

/**
 * Készlet-tétel keresés — háromlépcsős, a schema.ts inventory_items
 * kommentje szerint: productId → vevő+rajzszám → vevő+terméknév; üres string
 * nem találat.
 */
function findInventoryItem(
  order: OrderRow,
  product: ProductRow | undefined,
): { id: string } | undefined {
  const sqlite = getSqlite()
  if (order.product_id !== '') {
    const byProduct = sqlite
      .prepare(`SELECT id FROM inventory_items WHERE item_type = 'termek' AND product_id = ?`)
      .get(order.product_id) as { id: string } | undefined
    if (byProduct) return byProduct
  }
  const customerId = order.customer_id ?? ''
  const drawing = product?.drawing_number ?? ''
  if (customerId !== '' && drawing !== '') {
    const byDrawing = sqlite
      .prepare(
        `SELECT id FROM inventory_items
          WHERE item_type = 'termek' AND customer_id = ? AND drawing_number = ?`,
      )
      .get(customerId, drawing) as { id: string } | undefined
    if (byDrawing) return byDrawing
  }
  const name = order.product_name
  if (customerId !== '' && name !== '') {
    return sqlite
      .prepare(
        `SELECT id FROM inventory_items
          WHERE item_type = 'termek' AND customer_id = ? AND product_name = ?`,
      )
      .get(customerId, name) as { id: string } | undefined
  }
  return undefined
}

/**
 * Készlet-könyvelés egy tranzakción BELÜL: a tétel mennyisége és összlövése
 * a deltával mozdul, és születik egy inventory_transactions sor. Ha nincs
 * tétel és a darab-delta nem pozitív, nem hozunk létre újat. A termék
 * `auto_update_inventory = 0` kapcsolója kihagyja a könyvelést (v3-viselkedés).
 */
function bookInventory(
  order: OrderRow,
  product: ProductRow | undefined,
  pieceDelta: number,
  shotsDelta: number,
  type: 'in' | 'out',
  shiftId: string | null,
  actor: AuditActor,
): void {
  if (product !== undefined && product.auto_update_inventory === 0) return
  const sqlite = getSqlite()
  const now = nowIso()

  let item = findInventoryItem(order, product)
  if (!item) {
    if (pieceDelta <= 0) return
    const id = randomUUID()
    sqlite
      .prepare(
        `INSERT INTO inventory_items
           (id, product_id, product_name, drawing_number, customer_id, customer_name_snapshot,
            quantity, total_shots, nest_count, item_type, last_updated, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, 'termek', ?, ?)`,
      )
      .run(
        id,
        order.product_id,
        order.product_name !== '' ? order.product_name : (product?.product_name ?? ''),
        product?.drawing_number ?? '',
        order.customer_id,
        order.customer_name_snapshot,
        product?.nest_count ?? null,
        now,
        now,
      )
    item = { id }
  }

  sqlite
    .prepare(
      `UPDATE inventory_items
          SET quantity = quantity + ?, total_shots = COALESCE(total_shots, 0) + ?, last_updated = ?
        WHERE id = ?`,
    )
    .run(pieceDelta, shotsDelta, now, item.id)

  sqlite
    .prepare(
      `INSERT INTO inventory_transactions (id, inventory_item_id, type, quantity, order_id, shift_id, notes, user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)`,
    )
    // Az előjel a sorban marad: 'in' pozitív bevét (javításnál lehet negatív
    // delta is), 'out' a kivét abszolút darabszáma — az irányt a type mondja.
    .run(randomUUID(), item.id, type, type === 'out' ? Math.abs(pieceDelta) : pieceDelta, order.id, shiftId, actor.userId, nowIso())
}

/** Append-only termelési naplósor — kizárólag a tranzakciókon belülről. */
function writeProductionLog(
  orderId: string,
  productId: string | null,
  action: string,
  notes: string,
  actor: AuditActor,
): void {
  getSqlite()
    .prepare(
      `INSERT INTO production_logs (id, product_id, order_id, action, notes, user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(randomUUID(), productId, orderId, action, notes, actor.userId, nowIso())
}

/**
 * Auto-státusz (56. döntés): gyártott darab mellett a Felvéve/Szünetel
 * rendelés Gyártásban-ra lép. Végleges státuszt SOHA nem ír át, és a Kész-t
 * sem írja — az emberi döntés (order-status végpont). `true`, ha váltott.
 */
function autoStatusToGyartasban(order: OrderRow): boolean {
  if ((VEGLEGES as readonly string[]).includes(order.status)) return false
  if (order.status !== 'Felvéve' && order.status !== 'Szünetel') return false
  getSqlite()
    .prepare(`UPDATE orders SET status = 'Gyártásban', updated_at = ? WHERE id = ?`)
    .run(nowIso(), order.id)
  return true
}

function orderLabel(order: OrderRow): string {
  return order.order_number !== ''
    ? order.order_number
    : order.own_order_number !== ''
      ? order.own_order_number
      : order.id
}

/* ========================================================================= *
 * Műszak mentése
 * ========================================================================= */

export interface ShiftSaveInput {
  orderId: string
  date: string
  shift: 'de' | 'du'
  startShots: number
  endShots: number
  machineId?: string | null
  notes?: string
}

export interface ShiftSaveResult {
  shift: ShiftRow
  rollover: {
    orderId: string
    orderNumber: string
    ownOrderNumber: string
    shotsCount: number
    producedQuantity: number
  } | null
  producedTotal: number
}

/** A tranzakción kívül, commit UTÁN kiadandó SSE-események. */
type PendingBroadcast = [
  'shifts' | 'defects' | 'orders' | 'production-overview',
  'create' | 'update' | 'delete',
  string,
]

function emit(events: PendingBroadcast[]): void {
  for (const [type, action, id] of events) broadcast(type, action, id)
}

export function saveShift(input: ShiftSaveInput, actor: AuditActor): ShiftSaveResult {
  const sqlite = getSqlite()
  const events: PendingBroadcast[] = []

  const run = sqlite.transaction((): ShiftSaveResult => {
    const order = loadOrder(input.orderId)
    const product = loadProduct(order.product_id)
    const nest = product?.nest_count ?? null

    const shotsCount = Math.max(0, input.endShots - input.startShots)
    const producedSoFar = producedTotalOf(order.id)
    const needed = Math.max(0, order.amount_pc - producedSoFar)
    const endAbs = input.endShots

    // Túltermelés-szétosztás (57.): CSAK akkor vágunk, ha van hova átvezetni —
    // a következő azonos termékű, nem-végleges rendelés, orderDate szerint a
    // legkorábbi. Ha nincs, a felesleg az eredetin marad túlteljesítésként.
    const split = splitShift({ shotsCount, nestCount: nest, neededPieces: needed, endShotsAbsolute: endAbs })
    const target =
      split.rollover !== null
        ? (sqlite
            .prepare(
              `SELECT id, product_id, order_number, own_order_number, product_name, customer_id,
                      customer_name_snapshot, amount_pc, status
                 FROM orders
                WHERE product_id = ? AND id <> ? AND status NOT IN ('Kész','Kiszállítva','Számlázva')
                ORDER BY order_date ASC, created_at ASC
                LIMIT 1`,
            )
            .get(order.product_id, order.id) as OrderRow | undefined)
        : undefined

    const capped = target !== undefined ? split.capped : {
      shotsCount,
      producedQuantity: producedFrom(shotsCount, nest),
      endShotsAbsolute: endAbs,
    }

    const now = nowIso()
    const insertShift = sqlite.prepare(
      `INSERT INTO production_shifts
         (id, order_id, date, shift, shots_count, produced_quantity, notes, user_id,
          end_shots_absolute, machine_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )

    const shiftId = randomUUID()
    // Ismert perem: ha a célrendelésen már van műszak ugyanerre a (nap, műszak)
    // párra, a 0009-es UNIQUE index az EGÉSZ mentést 409-re buktatja — inkább
    // hangos ütközés, mint kétfelé könyvelt fél-mentés.
    insertShift.run(
      shiftId, order.id, input.date, input.shift, capped.shotsCount, capped.producedQuantity,
      input.notes ?? '', actor.userId, capped.endShotsAbsolute, input.machineId ?? null, now, now,
    )

    writeProductionLog(
      order.id, order.product_id, 'Műszak rögzítés',
      `${input.date} ${input.shift} — ${capped.shotsCount} lövés, ${capped.producedQuantity} db`,
      actor,
    )
    recordAudit(
      {
        entityType: 'shift',
        entityId: shiftId,
        entityName: `${orderLabel(order)} — ${input.date} ${input.shift}`,
        action: 'create',
        actor,
      },
      sqlite,
    )
    bookInventory(order, product, capped.producedQuantity, capped.shotsCount, 'in', shiftId, actor)
    events.push(['shifts', 'create', shiftId])

    let rollover: ShiftSaveResult['rollover'] = null
    if (target !== undefined && split.rollover !== null) {
      const rolloverId = randomUUID()
      insertShift.run(
        rolloverId, target.id, input.date, input.shift, split.rollover.shotsCount,
        split.rollover.producedQuantity, `Túltermelés-átvezetés a(z) ${orderLabel(order)} rendelésről.`,
        actor.userId, split.rollover.endShotsAbsolute, input.machineId ?? null, now, now,
      )
      writeProductionLog(
        target.id, target.product_id, 'Műszak rögzítés',
        `${input.date} ${input.shift} — ${split.rollover.shotsCount} lövés, ${split.rollover.producedQuantity} db (átvezetés: ${orderLabel(order)})`,
        actor,
      )
      recordAudit(
        {
          entityType: 'shift',
          entityId: rolloverId,
          entityName: `${orderLabel(target)} — ${input.date} ${input.shift} (átvezetés)`,
          action: 'create',
          actor,
        },
        sqlite,
      )
      bookInventory(target, product, split.rollover.producedQuantity, split.rollover.shotsCount, 'in', rolloverId, actor)
      autoStatusToGyartasban(target)
      // A rendelés-jelzés akkor is jár, ha a státusz nem váltott — a
      // haladás-számok (producedTotal) változtak, az élő nézet ebből frissül.
      events.push(['orders', 'update', target.id])
      events.push(['production-overview', 'update', target.id])
      events.push(['shifts', 'create', rolloverId])
      rollover = {
        orderId: target.id,
        orderNumber: target.order_number,
        ownOrderNumber: target.own_order_number,
        shotsCount: split.rollover.shotsCount,
        producedQuantity: split.rollover.producedQuantity,
      }
    }

    autoStatusToGyartasban(order)
    events.push(['orders', 'update', order.id]) // a haladás-számok is változtak
    // Külön áttekintő-jelzés: az operátor az 'orders' típust nem kapja meg
    // (orders: none), az élő nézete ebből frissül (production: read).
    events.push(['production-overview', 'update', order.id])

    const saved = sqlite
      .prepare(`SELECT * FROM production_shifts WHERE id = ?`)
      .get(shiftId) as ShiftRow
    return { shift: saved, rollover, producedTotal: producedTotalOf(order.id) }
  })

  const result = withBusyRetry(() => run.immediate())
  emit(events) // broadcast a tranzakción KÍVÜL (44. döntés)
  return result
}

/* ========================================================================= *
 * Műszak javítása és törlése
 * ========================================================================= */

export interface ShiftPatchInput {
  shotsCount?: number
  endShotsAbsolute?: number | null
  machineId?: string | null
  notes?: string
}

/**
 * Számláló-javítás: a darabszám a műszak SAJÁT fagyott arányával (darab/lövés
 * = a mentéskori fészekszám) számolódik újra — a termék MAI fészekszáma nem
 * szivárog vissza a régi ténybe. A készlet a DELTÁVAL mozdul, ugyanazzal a
 * shiftId-vel. Szétosztás (rollover) itt NINCS: a javítás tény-korrekció,
 * nem új gyártás.
 */
export function updateShift(current: ShiftRow, patch: ShiftPatchInput, actor: AuditActor): ShiftRow {
  const sqlite = getSqlite()
  const events: PendingBroadcast[] = []

  const run = sqlite.transaction((): ShiftRow => {
    const order = getSqlite()
      .prepare(
        `SELECT id, product_id, order_number, own_order_number, product_name, customer_id,
                customer_name_snapshot, amount_pc, status
           FROM orders WHERE id = ?`,
      )
      .get(current.order_id) as OrderRow | undefined
    const product = order !== undefined ? loadProduct(order.product_id) : undefined

    const newShots = patch.shotsCount ?? current.shots_count
    // A fagyott arány; 0 lövéses régi sornál a termék mai fészke a tartalék.
    const frozenNest =
      current.shots_count > 0
        ? current.produced_quantity / current.shots_count
        : (product?.nest_count ?? 1)
    const newProduced =
      patch.shotsCount !== undefined
        ? Math.round(producedFrom(newShots, frozenNest))
        : current.produced_quantity

    const now = nowIso()
    sqlite
      .prepare(
        `UPDATE production_shifts
            SET shots_count = ?, produced_quantity = ?, end_shots_absolute = ?,
                machine_id = ?, notes = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(
        newShots,
        newProduced,
        patch.endShotsAbsolute !== undefined ? patch.endShotsAbsolute : current.end_shots_absolute,
        patch.machineId !== undefined ? patch.machineId : current.machine_id,
        patch.notes ?? current.notes,
        now,
        current.id,
      )
    const after = sqlite.prepare(`SELECT * FROM production_shifts WHERE id = ?`).get(current.id) as ShiftRow

    const pieceDelta = newProduced - current.produced_quantity
    const shotsDelta = newShots - current.shots_count
    if (order !== undefined && (pieceDelta !== 0 || shotsDelta !== 0)) {
      bookInventory(order, product, pieceDelta, shotsDelta, 'in', current.id, actor)
    }
    if (order !== undefined) {
      writeProductionLog(
        order.id, order.product_id, 'Műszak módosítás',
        `${current.date} ${current.shift} — ${current.shots_count} → ${newShots} lövés`,
        actor,
      )
    }
    recordAudit(
      {
        entityType: 'shift',
        entityId: current.id,
        entityName: `${order !== undefined ? orderLabel(order) : current.order_id} — ${current.date} ${current.shift}`,
        action: 'update',
        changes: diffChanges('shift', current as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>),
        actor,
      },
      sqlite,
    )
    events.push(['shifts', 'update', current.id])
    if (order !== undefined) {
      events.push(['orders', 'update', order.id])
      events.push(['production-overview', 'update', order.id])
    }
    return after
  })

  const result = withBusyRetry(() => run.immediate())
  emit(events)
  return result
}

/**
 * Műszak törlése (kódolt adminjog): fordított készlet-mozgás + lomtár +
 * „Műszak törölve" production_log — EGY tranzakcióban. A beágyazott
 * `moveToTrash` savepoint-ként fut (az attendance DELETE precedense).
 */
export function deleteShift(id: string, actor: AuditActor): void {
  const sqlite = getSqlite()
  const events: PendingBroadcast[] = []

  const run = sqlite.transaction((): void => {
    const row = sqlite.prepare(`SELECT * FROM production_shifts WHERE id = ?`).get(id) as
      | ShiftRow
      | undefined
    if (!row) throw new NotFoundError('A műszak nem található.')

    const order = sqlite
      .prepare(
        `SELECT id, product_id, order_number, own_order_number, product_name, customer_id,
                customer_name_snapshot, amount_pc, status
           FROM orders WHERE id = ?`,
      )
      .get(row.order_id) as OrderRow | undefined
    if (order !== undefined) {
      const product = loadProduct(order.product_id)
      bookInventory(order, product, -row.produced_quantity, -row.shots_count, 'out', row.id, actor)
      writeProductionLog(
        order.id, order.product_id, 'Műszak törölve',
        `${row.date} ${row.shift} — ${row.shots_count} lövés, ${row.produced_quantity} db`,
        actor,
      )
    }
    moveToTrash({ entityType: 'shift', entityId: id, actor }, sqlite)
    events.push(['shifts', 'delete', id])
    if (order !== undefined) {
      events.push(['orders', 'update', order.id])
      events.push(['production-overview', 'update', order.id])
    }
  })

  withBusyRetry(() => run.immediate())
  emit(events)
}

/* ========================================================================= *
 * Selejt
 * ========================================================================= */

export interface DefectSaveInput {
  orderId: string
  quantity: number
  reason: string
  date?: string
  shiftId?: string | null
}

interface DefectRow {
  id: string
  order_id: string
  shift_id: string | null
  quantity: number
  reason: string
  date: string
  user_id: string | null
  created_at: string
  updated_at: string
}

/** Felső korlát: gyártott össz − eddigi selejt. Túllépés → 400. */
function assertDefectCap(orderId: string, quantity: number, exceptDefectId: string | null): void {
  const produced = producedTotalOf(orderId)
  const existing = defectsTotalOf(orderId)
  const except =
    exceptDefectId === null
      ? 0
      : ((getSqlite()
          .prepare(`SELECT quantity FROM production_defects WHERE id = ?`)
          .get(exceptDefectId) as { quantity: number } | undefined)?.quantity ?? 0)
  const cap = produced - (existing - except)
  if (quantity > cap) {
    throw new ValidationError('A selejt nem lehet több a gyártott mennyiségnél.', {
      fields: { quantity: `Legfeljebb ${Math.max(0, cap)} db rögzíthető.` },
    })
  }
}

/** Selejt DARABBAN rögzül — NINCS lövés×fészek átszámítás. Készlet-KIVÉT. */
export function saveDefect(input: DefectSaveInput, actor: AuditActor): DefectRow {
  const sqlite = getSqlite()
  const events: PendingBroadcast[] = []

  const run = sqlite.transaction((): DefectRow => {
    const order = loadOrder(input.orderId)
    assertDefectCap(order.id, input.quantity, null)
    const product = loadProduct(order.product_id)

    const id = randomUUID()
    const now = nowIso()
    sqlite
      .prepare(
        `INSERT INTO production_defects (id, order_id, shift_id, quantity, reason, date, user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id, order.id, input.shiftId ?? null, input.quantity, input.reason,
        input.date ?? isoDate(new Date()), actor.userId, now, now,
      )
    bookInventory(order, product, -input.quantity, 0, 'out', input.shiftId ?? null, actor)
    recordAudit(
      {
        entityType: 'defect',
        entityId: id,
        entityName: `${orderLabel(order)} — ${input.quantity} db (${input.reason})`,
        action: 'create',
        actor,
      },
      sqlite,
    )
    events.push(['defects', 'create', id])
    events.push(['orders', 'update', order.id]) // a napi selejt-csempe frissül
    events.push(['production-overview', 'update', order.id])
    return sqlite.prepare(`SELECT * FROM production_defects WHERE id = ?`).get(id) as DefectRow
  })

  const result = withBusyRetry(() => run.immediate())
  emit(events)
  return result
}

export interface DefectPatchInput {
  quantity?: number
  reason?: string
  date?: string
}

/** Selejt javítása (kódolt adminjog) — a készlet a deltával mozdul. */
export function updateDefect(current: DefectRow, patch: DefectPatchInput, actor: AuditActor): DefectRow {
  const sqlite = getSqlite()
  const events: PendingBroadcast[] = []

  const run = sqlite.transaction((): DefectRow => {
    const newQuantity = patch.quantity ?? current.quantity
    if (patch.quantity !== undefined) assertDefectCap(current.order_id, newQuantity, current.id)

    const now = nowIso()
    sqlite
      .prepare(
        `UPDATE production_defects SET quantity = ?, reason = ?, date = ?, updated_at = ? WHERE id = ?`,
      )
      .run(newQuantity, patch.reason ?? current.reason, patch.date ?? current.date, now, current.id)
    const after = sqlite.prepare(`SELECT * FROM production_defects WHERE id = ?`).get(current.id) as DefectRow

    const delta = newQuantity - current.quantity
    if (delta !== 0) {
      const order = loadOrder(current.order_id)
      bookInventory(order, loadProduct(order.product_id), -delta, 0, delta > 0 ? 'out' : 'in', current.shift_id, actor)
    }
    recordAudit(
      {
        entityType: 'defect',
        entityId: current.id,
        entityName: `${current.order_id} — ${newQuantity} db`,
        action: 'update',
        changes: diffChanges('defect', current as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>),
        actor,
      },
      sqlite,
    )
    events.push(['defects', 'update', current.id])
    events.push(['production-overview', 'update', current.order_id])
    return after
  })

  const result = withBusyRetry(() => run.immediate())
  emit(events)
  return result
}

/** Selejt törlése (kódolt adminjog): készlet-VISSZAVÉT + lomtár. */
export function deleteDefect(id: string, actor: AuditActor): void {
  const sqlite = getSqlite()
  const events: PendingBroadcast[] = []

  const run = sqlite.transaction((): void => {
    const row = sqlite.prepare(`SELECT * FROM production_defects WHERE id = ?`).get(id) as
      | DefectRow
      | undefined
    if (!row) throw new NotFoundError('A selejt-bejegyzés nem található.')
    const order = sqlite
      .prepare(
        `SELECT id, product_id, order_number, own_order_number, product_name, customer_id,
                customer_name_snapshot, amount_pc, status
           FROM orders WHERE id = ?`,
      )
      .get(row.order_id) as OrderRow | undefined
    if (order !== undefined) {
      bookInventory(order, loadProduct(order.product_id), row.quantity, 0, 'in', row.shift_id, actor)
    }
    moveToTrash({ entityType: 'defect', entityId: id, actor }, sqlite)
    events.push(['defects', 'delete', id])
    if (order !== undefined) events.push(['production-overview', 'update', order.id])
  })

  withBusyRetry(() => run.immediate())
  emit(events)
}

/* ========================================================================= *
 * Gyártásvezérlés (order-status)
 * ========================================================================= */

const STATUS_LOG_ACTION: Record<string, string> = {
  Gyártásban: 'Gyártás indítása',
  Szünetel: 'Szüneteltetés',
  Kész: 'Gyártás kész',
}

/**
 * Kézi gyártási státusz-léptetés. CSAK a gyártási állapotokat fogadja el
 * (a szállításiakat az 53. döntés szerint az ember lépteti a maga
 * moduljában); kiszállított/számlázott rendelésen nem működik.
 */
export function setOrderStatus(
  current: { id: string; status: string; order_number: string },
  status: 'Gyártásban' | 'Szünetel' | 'Kész',
  actor: AuditActor,
): void {
  if (current.status === 'Kiszállítva' || current.status === 'Számlázva') {
    throw new ValidationError('Kiszállított vagy számlázott rendelés gyártási állapota itt nem módosítható.')
  }
  const sqlite = getSqlite()
  let planningLevetel = false
  const run = sqlite.transaction((): void => {
    sqlite
      .prepare(`UPDATE orders SET status = ?, updated_at = ? WHERE id = ?`)
      .run(status, nowIso(), current.id)
    const productId = (
      sqlite.prepare(`SELECT product_id FROM orders WHERE id = ?`).get(current.id) as {
        product_id: string
      }
    ).product_id
    // A Kész rendelés már nem tervezendő: a levétel a státusz-váltással EGY
    // tranzakcióban (a v3 kliens-oldali fire-and-forget-je árvát hagyhatott).
    if (status === 'Kész') {
      planningLevetel = removePlanningForClosedOrder(current.id, sqlite, actor)
    }
    writeProductionLog(current.id, productId, STATUS_LOG_ACTION[status]!, '', actor)
    recordAudit(
      {
        entityType: 'order',
        entityId: current.id,
        entityName: current.order_number,
        action: 'update',
        changes: [
          {
            field: 'status',
            label: 'Állapot',
            before: current.status,
            after: status,
          },
        ],
        actor,
      },
      sqlite,
    )
  })
  withBusyRetry(() => run.immediate())
  broadcast('orders', 'update', current.id)
  broadcast('production-overview', 'update', current.id)
  if (planningLevetel) {
    broadcast('machine-planning', 'delete', current.id)
    broadcast('machine-planning-log', 'create', current.id)
  }
}
