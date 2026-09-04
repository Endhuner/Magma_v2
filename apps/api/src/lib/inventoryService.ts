/**
 * Készlet-segédek — a gyártás és a szállítás KÖZÖS készlet-írói (10. terv
 * 1. feladat). A `findInventoryItem` és a `bookInventory` a
 * `productionService`-ből KÖLTÖZÖTT ide (nem másolat), két bővítéssel:
 *
 *  1. **Audit-pótlás:** a `bookInventory` a tétel-UPDATE után audit-sort ír
 *     (`inventory`/update, quantity-diff) a hívó tranzakcióján belül — a
 *     keszlet-feltárás kimondott adóssága volt, hogy a készlet-könyvelés
 *     nyom nélkül futott.
 *  2. **Broadcast-adat:** a `bookInventory` visszaadja az érintett tétel
 *     azonosítóját. MAGA nem broadcastol (tranzakción belül fut) — a hívók
 *     adnak ki `broadcast('inventory', 'update', itemId)`-t a commit UTÁN
 *     (44. döntés).
 *
 * A `receiveInventory` (raktári bevét, v3 9.3) viszont saját tranzakciót nyit:
 * a route közvetlenül hívja, és a commit után broadcastol.
 *
 * Az `inventory_transactions` append-only: kizárólag ez a modul írja, a
 * mutáló tranzakciókon belül (a `production_logs` precedense).
 */
import { randomUUID } from 'node:crypto'
import { getSqlite } from '../db/connection.js'
import { recordAudit, diffChanges, type AuditActor } from './auditService.js'
import { NotFoundError, ValidationError, withBusyRetry } from './errors.js'
import { registerTrashable } from './trashService.js'

// A készlet-tétel LOMTÁRAZÓDIK — a v3 törlése nem lomtárazott (ebből lett a
// 76 árva tranzakció). A tranzakció-napló nem: append-only, nincs törlése.
registerTrashable('inventory', { table: 'inventory_items', nameColumn: 'product_name' })

/** A készlet-kereséshez elég rendelés-szelet (a hívó teljes sora is jó). */
export interface InventoryOrderRef {
  id: string
  product_id: string
  product_name: string
  customer_id: string | null
  customer_name_snapshot: string
}

/** A készlet-kereséshez elég termék-szelet. */
export interface InventoryProductRef {
  id: string
  product_name: string
  drawing_number: string
  nest_count: number | null
  auto_update_inventory: number
}

interface ItemRef {
  id: string
  product_name: string
  quantity: number
}

function nowIso(): string {
  return new Date().toISOString()
}

/**
 * Készlet-tétel keresés — háromlépcsős, a schema.ts inventory_items
 * kommentje szerint: productId → vevő+rajzszám → vevő+terméknév; üres string
 * nem találat.
 */
export function findInventoryItem(
  order: InventoryOrderRef,
  product: InventoryProductRef | undefined,
): ItemRef | undefined {
  const sqlite = getSqlite()
  if (order.product_id !== '') {
    const byProduct = sqlite
      .prepare(
        `SELECT id, product_name, quantity FROM inventory_items
          WHERE item_type = 'termek' AND product_id = ?`,
      )
      .get(order.product_id) as ItemRef | undefined
    if (byProduct) return byProduct
  }
  const customerId = order.customer_id ?? ''
  const drawing = product?.drawing_number ?? ''
  if (customerId !== '' && drawing !== '') {
    const byDrawing = sqlite
      .prepare(
        `SELECT id, product_name, quantity FROM inventory_items
          WHERE item_type = 'termek' AND customer_id = ? AND drawing_number = ?`,
      )
      .get(customerId, drawing) as ItemRef | undefined
    if (byDrawing) return byDrawing
  }
  const name = order.product_name
  if (customerId !== '' && name !== '') {
    return sqlite
      .prepare(
        `SELECT id, product_name, quantity FROM inventory_items
          WHERE item_type = 'termek' AND customer_id = ? AND product_name = ?`,
      )
      .get(customerId, name) as ItemRef | undefined
  }
  return undefined
}

/** Quantity-diff audit egy tétel-mozdulásról — a hívó tranzakcióján belül. */
function auditQuantityChange(
  itemId: string,
  itemName: string,
  oldQuantity: number,
  newQuantity: number,
  actor: AuditActor,
): void {
  recordAudit(
    {
      entityType: 'inventory',
      entityId: itemId,
      entityName: itemName,
      action: 'update',
      changes: diffChanges('inventory', { quantity: oldQuantity }, { quantity: newQuantity }),
      actor,
    },
    getSqlite(),
  )
}

/**
 * Készlet-könyvelés egy tranzakción BELÜL: a tétel mennyisége és összlövése
 * a deltával mozdul, és születik egy inventory_transactions sor + audit-sor.
 * Ha nincs tétel és a darab-delta nem pozitív, nem hozunk létre újat. A termék
 * `auto_update_inventory = 0` kapcsolója kihagyja a könyvelést (v3-viselkedés).
 *
 * Visszatérés: az érintett tétel azonosítója (a hívó broadcast-adata), vagy
 * `undefined`, ha a könyvelés kimaradt.
 */
export function bookInventory(
  order: InventoryOrderRef,
  product: InventoryProductRef | undefined,
  pieceDelta: number,
  shotsDelta: number,
  type: 'in' | 'out',
  shiftId: string | null,
  actor: AuditActor,
  /**
   * A tranzakció-sor FORRÁS-jelölője (v3-formátum: 'Selejt (…)', 'Szállító …').
   * A `netDeductedForOrder` ebből tudja, hogy a sor NEM szállítás. MŰSZAK
   * NÉLKÜLI (`shiftId === null`) könyvelésnél KÖTELEZŐ — ld. lent.
   */
  notes = '',
): string | undefined {
  // FORRÁS-JELÖLŐ KIKÉNYSZERÍTVE (biztonsági felmérés, az F3 osztálya). A
  // `netDeductedForOrder` a szállítás-forrást a `shift_id IS NULL` + a
  // 'Selejt%' szöveges jelölő párosán ismeri fel. Ez eddig SZOKÁS volt, nem
  // szabály: egy jövőbeli, `notes` nélküli, műszak nélküli hívó (az alapérték
  // '') némán újra elfogyasztotta volna a rendelés szállítási plafonját, és a
  // különbség fantom-készletként maradt volna a polcon. Tartós megoldás egy
  // `source` oszlop lenne az `inventory_transactions`-ön; addig ez az őr a
  // GYÖKÉRNÉL (egy hely, minden hívó) zárja a rést.
  // ponytail: szöveges jelölő maradt, mert a v3-örökség sorai is ilyenek —
  // ha valaha `source` oszlop lesz, ez az őr költözik oda.
  if (shiftId === null && notes === '') {
    throw new ValidationError(
      'Műszak nélküli készlet-könyveléshez kötelező a forrás-jelölő (pl. „Selejt …", „Szállítólevél …").',
      { fields: { notes: 'Add meg a tranzakció forrását.' } },
    )
  }
  if (product !== undefined && product.auto_update_inventory === 0) return undefined
  const sqlite = getSqlite()
  const now = nowIso()

  let item = findInventoryItem(order, product)
  if (!item) {
    if (pieceDelta <= 0) return undefined
    const id = randomUUID()
    const name = order.product_name !== '' ? order.product_name : (product?.product_name ?? '')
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
        name,
        product?.drawing_number ?? '',
        order.customer_id,
        order.customer_name_snapshot,
        product?.nest_count ?? null,
        now,
        now,
      )
    item = { id, product_name: name, quantity: 0 }
  }

  // KÉSZLET >= 0 INVARIÁNS (keszlet-pénz F1). A `bookInventory` plafon nélkül
  // adott hozzá, míg a `deliveryService` `MAX(0, …)`-lal ír: az aszimmetriából
  // negatív polc lett (mérve: gyártás 500 → kiszállítás 500 → selejt 500 →
  // −500), amit a raktár-nézet kiad, a kiállítás hiány-dialógusa pedig
  // értelmetlen sorrá fordít. A polcon nem lehet kevesebb, mint semmi: a
  // könyvelés inkább HANGOSAN elbukik, mint hogy hamis egyenleget írjon.
  if (item.quantity + pieceDelta < 0) {
    throw new ValidationError(
      `A készlet nem mehet 0 alá: „${item.product_name}" — jelenleg ${item.quantity} db, a művelet ${Math.abs(pieceDelta)} db-ot vonna le.`,
      { fields: { quantity: `Legfeljebb ${item.quantity} db vonható le.` } },
    )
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
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    // Az előjel a sorban marad: 'in' pozitív bevét (javításnál lehet negatív
    // delta is), 'out' a kivét abszolút darabszáma — az irányt a type mondja.
    .run(randomUUID(), item.id, type, type === 'out' ? Math.abs(pieceDelta) : pieceDelta, order.id, shiftId, notes, actor.userId, nowIso())

  auditQuantityChange(item.id, item.product_name, item.quantity, item.quantity + pieceDelta, actor)
  return item.id
}

/**
 * A rendelésre EDDIG levont nettó (out − in) a műszak NÉLKÜLI tranzakciókon
 * (a v3 `partialShipment.ts:38-46` képlete). A `shift_id IS NULL` a
 * szállítás-forrás jelölője. Az árva (törölt tételre mutató) sorok
 * BELESZÁMÍTANAK — a plafon így csak kisebb lehet, dupla levonás nem
 * születhet (biztonságos irány; a v3 is így számolt).
 *
 * BIZTONSÁGI JAVÍTÁS (keszlet-pénz F3): a `shift_id IS NULL` MAGÁBAN nem elég
 * jelölő — a SELEJT is műszak nélkül könyvelhet ugyanarra a rendelésre, és így
 * némán elfogyasztotta a szállítási plafont: a jegy kevesebbet vont le, mint
 * amennyit dokumentált, a különbség fantom-készletként bennmaradt. A selejt-
 * sorokat ezért a v3 óta élő 'Selejt…' jelölő zárja ki (a v4 ezt a
 * `bookInventory` `notes` paraméterén írja; a v3-ból örökölt sorok formátuma
 * ugyanez: 'Selejt (dátum, N db) — indok'). A szállítás-sorok jelölője
 * 'Szállító…' / 'Szállítólevél…' — a jelöletlen (örökölt) sorok továbbra is
 * beleszámítanak, tehát a javítás nem tud dupla levonást teremteni.
 */
export function netDeductedForOrder(orderId: string): number {
  const row = getSqlite()
    .prepare(
      `SELECT COALESCE(SUM(CASE type WHEN 'out' THEN quantity WHEN 'in' THEN -quantity ELSE 0 END), 0) AS n
         FROM inventory_transactions
        WHERE order_id = ? AND shift_id IS NULL AND notes NOT LIKE 'Selejt%'`,
    )
    .get(orderId) as { n: number }
  return Math.max(0, row.n)
}

export interface ReceiveInput {
  /** Alapértelmezés: 'termek' (productId kötelező); 'alapanyag' névvel megy. */
  itemType?: 'termek' | 'alapanyag'
  productId?: string
  /** Alapanyag-ág: a tétel neve (ezen párosít a materialCalc név-egyezése). */
  materialName?: string
  quantity: number
  location?: string
  supplier?: string
  notes?: string
}

export interface ReceiveResult {
  itemId: string
  /** Új tétel született-e (a broadcast action-je ehhez igazodik). */
  created: boolean
}

/**
 * Raktári bevét EGY tranzakcióban (v3 9.3): ha a termékhez van tétel
 * (`productId` egyezés), `quantity += n` és a `location` frissül; ha nincs, új
 * tétel születik (`totalShots: 0`, `nestCount` a termékből, `location` a
 * megadott vagy a termék raktára). Tranzakció-sor `type 'in'`, `shift_id NULL`,
 * `order_id NULL` + audit. A hívó broadcastol a commit UTÁN.
 */
export function receiveInventory(input: ReceiveInput, actor: AuditActor): ReceiveResult {
  if (!(input.quantity > 0)) {
    throw new ValidationError('A bevételezett mennyiségnek pozitívnak kell lennie.', {
      fields: { quantity: 'Adj meg 0-nál nagyobb darabszámot.' },
    })
  }
  const sqlite = getSqlite()

  // Alapanyag-ág (v3 „Új tétel" alapanyag-típusa): termék-kötés nélkül, név
  // szerint upsertel — a név a materialCalc párosítási kulcsa. A további
  // kg-mozgásokat az anyag-műveletek viszik, ez csak a tétel születése/bevéte.
  if (input.itemType === 'alapanyag') {
    const nev = (input.materialName ?? '').trim()
    if (nev === '') {
      throw new ValidationError('Az alapanyag neve kötelező.', {
        fields: { materialName: 'Adj meg nevet (pl. „Z410 tömb").' },
      })
    }
    const run = sqlite.transaction((): ReceiveResult => {
      const now = nowIso()
      const existing = sqlite
        .prepare(
          `SELECT id, product_name, quantity FROM inventory_items
            WHERE item_type = 'alapanyag' AND product_name = ?`,
        )
        .get(nev) as ItemRef | undefined

      let itemId: string
      if (existing) {
        itemId = existing.id
        sqlite
          .prepare(
            `UPDATE inventory_items
                SET quantity = quantity + ?,
                    location = CASE WHEN ? <> '' THEN ? ELSE location END,
                    last_updated = ?
              WHERE id = ?`,
          )
          .run(input.quantity, input.location ?? '', input.location ?? '', now, existing.id)
        auditQuantityChange(existing.id, nev, existing.quantity, existing.quantity + input.quantity, actor)
      } else {
        itemId = randomUUID()
        sqlite
          .prepare(
            `INSERT INTO inventory_items
               (id, product_id, product_name, drawing_number, customer_id, customer_name_snapshot,
                quantity, total_shots, nest_count, item_type, location, last_updated, created_at)
             VALUES (?, '', ?, '', NULL, '', ?, 0, NULL, 'alapanyag', ?, ?, ?)`,
          )
          .run(itemId, nev, input.quantity, input.location ?? '', now, now)
        recordAudit(
          { entityType: 'inventory', entityId: itemId, entityName: nev, action: 'create', actor },
          sqlite,
        )
      }

      const reszek = ['Raktári bevét']
      if (input.supplier !== undefined && input.supplier !== '') reszek.push(`Beszállító: ${input.supplier}`)
      if (input.notes !== undefined && input.notes !== '') reszek.push(input.notes)
      sqlite
        .prepare(
          `INSERT INTO inventory_transactions (id, inventory_item_id, type, quantity, order_id, shift_id, notes, user_id, created_at)
           VALUES (?, ?, 'in', ?, NULL, NULL, ?, ?, ?)`,
        )
        .run(randomUUID(), itemId, input.quantity, reszek.join(' · '), actor.userId, now)

      return { itemId, created: existing === undefined }
    })
    return withBusyRetry(() => run.immediate())
  }

  if (input.productId === undefined || input.productId === '') {
    throw new ValidationError('A termék kiválasztása kötelező.', {
      fields: { productId: 'Válassz terméket.' },
    })
  }
  const productId = input.productId

  const run = sqlite.transaction((): ReceiveResult => {
    const product = sqlite
      .prepare(
        `SELECT id, customer_id, customer_name_snapshot, product_name, drawing_number,
                nest_count, warehouse
           FROM products WHERE id = ?`,
      )
      .get(productId) as
      | {
          id: string
          customer_id: string | null
          customer_name_snapshot: string
          product_name: string
          drawing_number: string
          nest_count: number | null
          warehouse: string
        }
      | undefined
    if (!product) throw new NotFoundError('A termék nem található.')

    const now = nowIso()
    const existing = sqlite
      .prepare(
        `SELECT id, product_name, quantity FROM inventory_items
          WHERE item_type = 'termek' AND product_id = ?`,
      )
      .get(productId) as ItemRef | undefined

    let itemId: string
    if (existing) {
      itemId = existing.id
      sqlite
        .prepare(
          `UPDATE inventory_items
              SET quantity = quantity + ?,
                  location = CASE WHEN ? <> '' THEN ? ELSE location END,
                  last_updated = ?
            WHERE id = ?`,
        )
        .run(input.quantity, input.location ?? '', input.location ?? '', now, existing.id)
      auditQuantityChange(
        existing.id,
        existing.product_name,
        existing.quantity,
        existing.quantity + input.quantity,
        actor,
      )
    } else {
      itemId = randomUUID()
      sqlite
        .prepare(
          `INSERT INTO inventory_items
             (id, product_id, product_name, drawing_number, customer_id, customer_name_snapshot,
              quantity, total_shots, nest_count, item_type, location, last_updated, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'termek', ?, ?, ?)`,
        )
        .run(
          itemId,
          product.id,
          product.product_name,
          product.drawing_number,
          product.customer_id,
          product.customer_name_snapshot,
          input.quantity,
          product.nest_count,
          input.location !== undefined && input.location !== '' ? input.location : product.warehouse,
          now,
          now,
        )
      recordAudit(
        {
          entityType: 'inventory',
          entityId: itemId,
          entityName: product.product_name,
          action: 'create',
          actor,
        },
        sqlite,
      )
    }

    // v3 notes-formátum: 'Raktári bevét' alap + beszállító + szabad megjegyzés.
    const reszek = ['Raktári bevét']
    if (input.supplier !== undefined && input.supplier !== '') reszek.push(`Beszállító: ${input.supplier}`)
    if (input.notes !== undefined && input.notes !== '') reszek.push(input.notes)
    sqlite
      .prepare(
        `INSERT INTO inventory_transactions (id, inventory_item_id, type, quantity, order_id, shift_id, notes, user_id, created_at)
         VALUES (?, ?, 'in', ?, NULL, NULL, ?, ?, ?)`,
      )
      .run(randomUUID(), itemId, input.quantity, reszek.join(' · '), actor.userId, now)

    return { itemId, created: existing === undefined }
  })

  return withBusyRetry(() => run.immediate())
}
