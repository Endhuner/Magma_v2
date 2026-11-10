/**
 * Kiállítás-szolgáltatás — a szállítólevél/CMR kiállítás EGYETLEN helye
 * (10. terv 3. feladat, 60. döntés): jegy-INSERT (CMR-nél pár!), készlet-
 * levonás, shipped_quantities és audit EGY szerver-tranzakcióban. A v3-ban ez
 * kliens-oldali hívássor volt — itt vagy minden megtörténik, vagy semmi.
 *
 * Szabályok:
 *  - EGY jegy EGY vevőé (v3 7.8): vegyes kijelölés → ValidationError.
 *  - A CMR-hez kísérő szállítólevél születik, `linked_note_id` KERESZTBE —
 *    a séma „vagy mindkettő, vagy egyik sem" szabályát (schema.ts) KIZÁRÓLAG
 *    ez a service tartja be. A levonás EGYSZER fut (a hátralék-matek a CMR-t
 *    kihagyja — shipmentCalc).
 *  - Levonás a v3 képletével: min(kért, rendelt − eddigi nettó, készleten);
 *    a `shift_id IS NULL` marad a szállítás-forrás jelölője.
 *  - KÉTFÁZISÚ HIÁNY (65. döntés): hiánynál NEM commitolunk — a
 *    `ShortageNeedsConfirmation` dobás visszagörgeti a tranzakciót, a route
 *    dialógus-adatot ad vissza; a kliens megerősítése után UGYANEZ a hívás
 *    `confirmShortage`-dzsal részlegesen levon, a hiány a tx-notes-ban és a
 *    jegy audit-sorában rögzítve.
 *  - Sorszámot NEM ír (50. döntés): a pecsét az első nyomtatásé
 *    (`sequenceStamp.ts`). Státuszt SEM ír (53.): a válasz `fullyShipped`
 *    mezője csak FELAJÁNLÁS-adat a kliensnek (59.).
 */
import { randomUUID } from 'node:crypto'
import { packagingForShipment, shippedForOrder, type ShipmentNoteLike } from '@produktivpro/contracts'
import { getSqlite } from '../db/connection.js'
import { recordAudit, diffChanges, type AuditActor, type AuditFieldChange } from './auditService.js'
import { NotFoundError, ValidationError, withBusyRetry } from './errors.js'
import { findInventoryItem, netDeductedForOrder, type InventoryProductRef } from './inventoryService.js'
import { broadcast } from './sseBroadcaster.js'

export interface IssueShippedRow {
  qtyPc: number
  boxes?: number | null
  pallets?: number | null
  grossWeightKg?: string | number | null
}

export interface IssueInput {
  type: 'delivery' | 'cmr'
  orderIds: string[]
  /** YYYY-MM-DD */
  issueDate: string
  shipped: Record<string, IssueShippedRow | undefined>
  confirmShortage?: boolean
}

export interface ShortageRow {
  orderId: string
  orderNumber: string
  productName: string
  /** A nettó-plafonnal már megvágott, levonandó mennyiség. */
  requested: number
  available: number
  shortage: number
}

/**
 * „A papír azt állítja, áru ment ki — a raktárban semmi nem mozdult."
 *
 * BIZTONSÁGI FELMÉRÉS, keszlet-pénz F5. A nettó-plafon (`rendelt − eddigi
 * nettó levonás`) helyesen védi a készletet a KÉTSZERES levonástól, de emiatt
 * egy MÁR TELJESEN LEVONT rendelésre kiállított újabb jegy `deduct = 0`-val
 * megy át — és mivel a `shortage` is 0, se hiány-dialógus, se bármilyen jelzés
 * nem született. A 60 másodperces ismétlés-védelem csak a dupla kattintást
 * fogja; azon kívül (és a jegyek TÖRLÉSE után, ami készletet sosem ad vissza)
 * a papír és a polc némán szétvált.
 *
 * NEM tiltjuk: a pótló/helyesbítő bizonylat kiállítása jogos eset, és a v3 is
 * engedte. De KIMONDJUK — a válaszban, a felületen és az auditban is.
 */
export interface NoMovementRow {
  orderId: string
  orderNumber: string
  productName: string
  /** Amennyit a papír állít. */
  shipNow: number
  /** A rendelésre EDDIG elkönyvelt nettó levonás (a plafon oka). */
  alreadyDeducted: number
  amountPc: number
}

/** A kiállított jegy kliens-alakja (camelCase, JSON-mezők parse-olva). */
export interface IssuedNoteView {
  id: string
  type: 'delivery' | 'cmr'
  sequenceNumber: string
  customer: string
  orderIds: string[]
  issueDate: string
  shippedQuantities: Record<string, IssueShippedRow>
  linkedNoteId: string | null
  createdAt: string
  updatedAt: string
}

export interface IssueResult {
  note: IssuedNoteView
  /** CMR-nél a kísérő szállítólevél; SZL-nél null. */
  linkedNote: IssuedNoteView | null
  /** FELAJÁNLÁS-adat (59. döntés): a kliens Kiszállítva-dialógusához. */
  orders: Array<{ id: string; orderNumber: string; updatedAt: string; fullyShipped: boolean }>
  /** A MEGERŐSÍTÉSSEL commitolt hiányok (üres, ha teljes volt a fedezet). */
  shortages: ShortageRow[]
  /** Amire a papír szerint áru ment ki, de a polc nem mozdult (F5). */
  noStockMovement: NoMovementRow[]
}

/**
 * BELSŐ kontroll-dobás (65. döntés): a tranzakció visszagörbül — SEMMI nem
 * íródott —, a route elkapja és 200-at ad `{ requiresConfirmation, shortages }`
 * törzzsel. Szándékosan nem AppError: nem hiba, hanem dialógus-adat.
 */
export class ShortageNeedsConfirmation extends Error {
  constructor(readonly shortages: ShortageRow[]) {
    super('Készlethiány — megerősítés szükséges.')
    this.name = 'ShortageNeedsConfirmation'
  }
}

interface OrderRow {
  id: string
  customer_id: string
  customer_name: string
  customer_name_snapshot: string
  product_id: string
  product_name: string
  order_number: string
  own_order_number: string
  designation: string
  material: string
  surface_treatment: string
  amount_pc: number
  boxes_count: number | null
  pallets_count: number | null
  gross_weight_kg: number | null
  pieces_per_box: number | null
  updated_at: string
}

/** Egy rendelés levonási terve — a 2. lépés (csak olvasás) eredménye. */
interface DeductPlanRow {
  order: OrderRow
  item: { id: string; product_name: string; quantity: number } | undefined
  /** A MOST szállított darab (kliens-érték, vagy a hátralék alapból). */
  shipNow: number
  requested: number
  available: number
  deduct: number
  shortage: number
}

/**
 * A rendelésre hivatkozó MEGMARADT jegyek. A lomtárazás a sort KITÖRLI a
 * `delivery_notes`-ból (a lomtár JSON-payloadban őrzi), tehát a törölt jegy
 * itt már nem szerepel — erre épül a jegy-törlés utáni állapot-visszaállítás
 * is (`routes/deliveryNotes.ts`).
 */
export function loadNotesForOrder(orderId: string): ShipmentNoteLike[] {
  const rows = getSqlite()
    .prepare(
      `SELECT type, order_ids, shipped_quantities FROM delivery_notes
        WHERE instr(order_ids, '"' || ? || '"') > 0`,
    )
    .all(orderId) as Array<{ type: string; order_ids: string; shipped_quantities: string | null }>
  return rows.map((r) => ({
    type: r.type,
    orderIds: JSON.parse(r.order_ids) as string[],
    shippedQuantities:
      r.shipped_quantities === null || r.shipped_quantities === ''
        ? null
        : (JSON.parse(r.shipped_quantities) as Record<string, { qtyPc?: number | null }>),
  }))
}

export function issueDeliveryNote(input: IssueInput, actor: AuditActor): IssueResult {
  const sqlite = getSqlite()
  const orderIds = [...new Set(input.orderIds)]
  const now = new Date().toISOString()

  const run = sqlite.transaction((): { result: IssueResult; itemIds: string[] } => {
    // 1. Rendelések betöltése (orders JOIN customers) — hiányzó rendelés →
    //    404; egynél több különböző vevő → 400 (v3 7.8: egy jegy egy vevőé).
    const orderStmt = sqlite.prepare(
      `SELECT o.id, o.customer_id, c.name AS customer_name, o.customer_name_snapshot,
              o.product_id, o.product_name, o.order_number, o.own_order_number, o.designation,
              o.material, o.surface_treatment, o.amount_pc, o.boxes_count, o.pallets_count,
              o.gross_weight_kg, o.pieces_per_box, o.updated_at
         FROM orders o JOIN customers c ON c.id = o.customer_id
        WHERE o.id = ?`,
    )
    const orders: OrderRow[] = orderIds.map((id) => {
      const row = orderStmt.get(id) as OrderRow | undefined
      if (!row) throw new NotFoundError('A rendelés nem található.')
      return row
    })
    if (new Set(orders.map((o) => o.customer_id)).size > 1) {
      throw new ValidationError('Több vevő rendelése van kijelölve.', {
        fields: { orderIds: 'Egy jegy egy vevőé — válassz azonos vevőjű rendeléseket.' },
      })
    }
    const customerName = orders[0].customer_name

    // 2. LEVONÁSI TERV (csak olvasás). Több rendelés ugyanarra a tételre:
    //    remaining-map, hogy ne ígérjük el kétszer ugyanazt a készletet.
    const productStmt = sqlite.prepare(
      `SELECT id, product_name, drawing_number, nest_count, auto_update_inventory
         FROM products WHERE id = ?`,
    )
    const remaining = new Map<string, number>()
    const plan: DeductPlanRow[] = []
    const nemMozdult: NoMovementRow[] = []
    for (const order of orders) {
      const product = productStmt.get(order.product_id) as
        | (InventoryProductRef & { auto_update_inventory: number })
        | undefined
      // A rendelésre ÉLŐ (nem lomtárazott) papírokon eddig szereplő mennyiség.
      const papirEddig = shippedForOrder(loadNotesForOrder(order.id), order.id, order.amount_pc)
      const shipNow = input.shipped[order.id]?.qtyPc ?? Math.max(0, order.amount_pc - papirEddig)

      // Kikapcsolt termék (auto_update_inventory = 0): a rendelés kimarad a
      // levonásból — se hiány-dialógus, se tx (v3-viselkedés).
      if (product !== undefined && product.auto_update_inventory === 0) {
        plan.push({ order, item: undefined, shipNow, requested: 0, available: 0, deduct: 0, shortage: 0 })
        continue
      }

      // A v3 képlete: levonandó = min(kért, max(0, rendelt − eddigi nettó), készleten).
      const eddigiNetto = netDeductedForOrder(order.id)
      // ILLESZTÉSI JAVÍTÁS (lánc-3) — PAPÍR-PLAFON. A rendelt mennyiséghez mért
      // plafon a KÉTSZERES levonást csak addig fogja, amíg a papírok is
      // megvannak. A rendszer saját javítási útja (a jegy nem PATCH-elhető:
      // „hibás jegyet törölni és újat kiállítani kell") viszont pont ezt
      // bontja meg: a törléssel a papír-oldal nullázódik, a készlet-oldal
      // SZÁNDÉKOSAN nem — az újrakiállítás így némán MÁSODSZOR is levont
      // (mérve: a papír 300 db-ot állít, a polcról 600 db tűnt el, nulla
      // figyelmeztetéssel). A levonás ezért a PAPÍROKHOZ is kötve van: az élő
      // jegyek összesen levont mennyisége nem lépheti túl azt, amit a papírok
      // (ezzel az újjal együtt) állítanak.
      const papirPlafon = Math.max(0, papirEddig + shipNow - eddigiNetto)
      const required = Math.min(shipNow, Math.max(0, order.amount_pc - eddigiNetto), papirPlafon)
      // F5: a plafon kimerült, de a papír mennyiséget állít — ez a néma
      // szétválás. A `shortage` itt 0 marad (nem hiány!), ezért külön kell
      // kimondani, különben nyomtalanul átmegy. A papír-plafon (lánc-3)
      // ugyanezen az őrön szólal meg: a törölt jegy újrakiállítása innentől
      // nem levon, hanem kimondja, hogy a polc nem mozdult.
      if (shipNow > 0 && required === 0) {
        nemMozdult.push({
          orderId: order.id,
          orderNumber: order.order_number,
          productName: order.product_name,
          shipNow,
          alreadyDeducted: eddigiNetto,
          amountPc: order.amount_pc,
        })
      }
      const item = findInventoryItem(order, product)
      // A polc alul 0-ra vágva (keszlet-pénz F1): a `bookInventory` őre óta
      // negatív egyenleg már nem keletkezhet, de a v3-ból ÖRÖKÖLT adatban
      // lehet ilyen sor — vágás nélkül a hiány-dialógus értelmetlen sort adott
      // („kért 0 / készleten −50 / hiány 50"), és a `deduct` negatívra fordult.
      const available = Math.max(0, item !== undefined ? (remaining.get(item.id) ?? item.quantity) : 0)
      const deduct = Math.min(required, available)
      if (item !== undefined) remaining.set(item.id, available - deduct)
      plan.push({ order, item, shipNow, requested: required, available, deduct, shortage: required - deduct })
    }

    // 4. ÍRÁS: jegy-INSERT. Sorszám NINCS (a pecsét az első nyomtatásé, 50.
    //    döntés); a vevő-név a kiállítás pillanatáé. CMR-nél MÁSODIK insert
    //    (kísérő SZL, azonos orderIds/shipped/issueDate), majd linked_note_id
    //    KERESZTBE — a „vagy mindkettő, vagy egyik sem" séma-szabály.
    // A jegy a KÉRT (szállított) mennyiséget tárolja — a túlszállítás látható
    // marad; kliens-sor híján a hátralék-alapú shipNow kerül be.
    //
    // A jegy a KIÁLLÍTÁS PILLANATÁT is elteszi (FGY-01): a fej-pillanatkép
    // (vevő, feladó, nyelv, sablon) mellé a TÉTELSOR is befagy — megnevezés,
    // anyag, felületkezelés, saját rendelési szám és a MOST szállított
    // mennyiséghez tartozó csomagolás. Enélkül a rendelés utólagos
    // szerkesztése visszamenőleg átírta a kiadott, sorszámozott papírt.
    const shippedJson = JSON.stringify(
      Object.fromEntries(
        plan.map((p) => {
          const megadott = input.shipped[p.order.id]
          const csomag = packagingForShipment(
            {
              amountPc: p.order.amount_pc,
              boxesCount: p.order.boxes_count,
              palletsCount: p.order.pallets_count,
              grossWeightKg: p.order.gross_weight_kg,
              piecesPerBox: p.order.pieces_per_box,
            },
            p.shipNow,
          )
          return [
            p.order.id,
            {
              qtyPc: megadott?.qtyPc ?? p.shipNow,
              boxes: megadott?.boxes ?? csomag.boxes,
              pallets: megadott?.pallets ?? csomag.pallets,
              grossWeightKg: megadott?.grossWeightKg ?? csomag.grossWeightKg,
              productName: p.order.product_name,
              designation: p.order.designation,
              material: p.order.material,
              surfaceTreatment: p.order.surface_treatment,
              ownOrderNumber: p.order.own_order_number,
            },
          ]
        }),
      ),
    )
    const insertNote = sqlite.prepare(
      `INSERT INTO delivery_notes
         (id, type, sequence_number, customer, order_ids, issue_date, shipped_quantities,
          export_date, created_at, updated_at)
       VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?)`,
    )
    const orderIdsJson = JSON.stringify(orders.map((o) => o.id))

    // 4/a. ISMÉTLÉS-VÉDELEM (keszlet-pénz F5). A kiállításnak nincs
    // idempotencia-kulcsa: egy dupla kattintás vagy hálózati retry NÉMÁN
    // második PAPÍRT gyártott (201, nulla készletmozgás — a nettó-plafon a
    // levonást megvédte, hiány-jelzés sem született, mert `shortage = 0`), a
    // `shipped-summary` viszont duplán számolta. Kulcs helyett a jegy SAJÁT
    // TERMÉSZETES kulcsa (típus + rendelések + dátum + szállított mennyiségek)
    // dönt egy rövid ablakon belül — a kliens nem küld semmi újat.
    // ponytail: 60 másodperces ablak, nem kulcs-tábla. Ha valaha valódi
    // idempotencia-kulcs kell (több kliens, sorbanálló retry), a kliens küldjön
    // `Idempotency-Key`-t, és ez a lekérdezés arra cserélődik.
    const ablakKezdet = new Date(Date.now() - 60_000).toISOString()
    const ismetles = sqlite
      .prepare(
        `SELECT id, linked_note_id, created_at, updated_at FROM delivery_notes
          WHERE type = ? AND customer = ? AND order_ids = ? AND issue_date = ?
            AND shipped_quantities = ? AND created_at >= ?
          ORDER BY created_at DESC LIMIT 1`,
      )
      .get(input.type, customerName, orderIdsJson, input.issueDate, shippedJson, ablakKezdet) as
      | { id: string; linked_note_id: string | null; created_at: string; updated_at: string }
      | undefined

    if (ismetles !== undefined) {
      const parJegy = sqlite
        .prepare(`SELECT id, type FROM delivery_notes WHERE id = ?`)
        .get(ismetles.linked_note_id ?? '') as { id: string; type: 'delivery' | 'cmr' } | undefined
      const ismetlesView = (
        id: string,
        type: 'delivery' | 'cmr',
        linked: string | null,
      ): IssuedNoteView => ({
        id,
        type,
        sequenceNumber: '',
        customer: customerName,
        orderIds: orders.map((o) => o.id),
        issueDate: input.issueDate,
        shippedQuantities: JSON.parse(shippedJson) as Record<string, IssueShippedRow>,
        linkedNoteId: linked,
        createdAt: ismetles.created_at,
        updatedAt: ismetles.updated_at,
      })
      return {
        result: {
          note: ismetlesView(ismetles.id, input.type, ismetles.linked_note_id),
          linkedNote:
            parJegy !== undefined ? ismetlesView(parJegy.id, parJegy.type, ismetles.id) : null,
          orders: orders.map((o) => ({
            id: o.id,
            orderNumber: o.order_number,
            updatedAt: o.updated_at,
            fullyShipped: shippedForOrder(loadNotesForOrder(o.id), o.id, o.amount_pc) >= o.amount_pc,
          })),
          shortages: [],
          // Az ismétlés-védelem UGYANAZT a jegyet adja vissza — nem született
          // új papír, tehát nincs mit szétválasztani.
          noStockMovement: [],
        },
        itemIds: [],
      }
    }

    // 3. KÉTFÁZISÚ HIÁNY (65. döntés): hiánynál megerősítés nélkül NEM
    //    commitolunk — a dobás mindent visszagörget (eddig csak olvastunk).
    //    A sorrend SZÁNDÉKOS: az ismétlés-védelem ELŐBB fut, hogy egy retry ne
    //    kapjon hiány-dialógust a saját, már elkönyvelt levonása miatt.
    const shortages: ShortageRow[] = plan
      .filter((p) => p.shortage > 0)
      .map((p) => ({
        orderId: p.order.id,
        orderNumber: p.order.order_number,
        productName: p.order.product_name,
        requested: p.requested,
        available: p.available,
        shortage: p.shortage,
      }))
    if (shortages.length > 0 && input.confirmShortage !== true) {
      throw new ShortageNeedsConfirmation(shortages)
    }

    const noteId = randomUUID()
    insertNote.run(noteId, input.type, customerName, orderIdsJson, input.issueDate, shippedJson, now, now, now)

    let linkedNoteId: string | null = null
    if (input.type === 'cmr') {
      linkedNoteId = randomUUID()
      insertNote.run(linkedNoteId, 'delivery', customerName, orderIdsJson, input.issueDate, shippedJson, now, now, now)
      const link = sqlite.prepare(`UPDATE delivery_notes SET linked_note_id = ? WHERE id = ?`)
      link.run(linkedNoteId, noteId)
      link.run(noteId, linkedNoteId)
    }

    // 5. LEVONÁS a terv szerint — CSAK egyszer (a CMR-pár sem duplázza).
    //    A bookInventory nem jó ide (upsertel és lövést könyvel): közvetlen
    //    UPDATE + tx-INSERT + audit, a v3 notes-formátumával.
    const updateItem = sqlite.prepare(
      `UPDATE inventory_items SET quantity = MAX(0, quantity - ?), last_updated = ? WHERE id = ?`,
    )
    const insertTx = sqlite.prepare(
      `INSERT INTO inventory_transactions (id, inventory_item_id, type, quantity, order_id, shift_id, notes, user_id, created_at)
       VALUES (?, ?, 'out', ?, ?, NULL, ?, ?, ?)`,
    )
    const itemIds: string[] = []
    for (const p of plan) {
      if (p.item === undefined || p.deduct <= 0) continue
      const notes =
        p.shortage > 0
          ? `Szállítólevél — részleges levonás (hiány: ${p.shortage} db)`
          : 'Szállítólevél — levonás'
      updateItem.run(p.deduct, now, p.item.id)
      insertTx.run(randomUUID(), p.item.id, p.deduct, p.order.id, notes, actor.userId, now)
      recordAudit(
        {
          entityType: 'inventory',
          entityId: p.item.id,
          entityName: p.item.product_name,
          action: 'update',
          changes: diffChanges(
            'inventory',
            { quantity: p.item.quantity },
            { quantity: Math.max(0, p.item.quantity - p.deduct) },
          ),
          actor,
        },
        sqlite,
      )
      itemIds.push(p.item.id)
    }

    // 6. Jegy-audit — CMR-párnál mindkét jegyre; a hiány-összegzés a
    //    changes-ben marad nyomozható (42. döntés: az audit nem törölhető).
    const shortageChanges: AuditFieldChange[] = shortages
      .map((s) => ({
        field: 'shortage',
        label: 'Hiány',
        before: '',
        after: `${s.productName || s.orderNumber}: ${s.shortage} db (kért: ${s.requested}, készleten: ${s.available})`,
      }))
      // F5: a készletmozgás NÉLKÜL kiállított sorok is a naplóba kerülnek —
      // az audit nem törölhető (42. döntés), tehát utólag is kideríthető,
      // melyik papír mögött nem volt raktár-mozgás, és miért.
      .concat(
        nemMozdult.map((n) => ({
          field: 'noStockMovement',
          label: 'Készletmozgás nélkül',
          before: '',
          after: `${n.productName || n.orderNumber}: a papír ${n.shipNow} db-ot állít, de a rendelésre már ${n.alreadyDeducted} db le van vonva a ${n.amountPc} db-ból — a polc nem mozdult.`,
        })),
      )
    const entityName = `${customerName} — ${orders.length} rendelés`
    recordAudit(
      { entityType: 'deliveryNote', entityId: noteId, entityName, action: 'create', changes: shortageChanges, actor },
      sqlite,
    )
    if (linkedNoteId !== null) {
      recordAudit(
        { entityType: 'deliveryNote', entityId: linkedNoteId, entityName, action: 'create', changes: shortageChanges, actor },
        sqlite,
      )
    }

    // 7. FELAJÁNLÁS-ADAT (59. döntés): az ÚJ jegyekkel együtt számolt valós
    //    szállított összeg — státuszt NEM írunk (53.); az updatedAt a kliens
    //    Kiszállítva-PATCH-ének verziófejléce.
    const resultOrders = orders.map((o) => ({
      id: o.id,
      orderNumber: o.order_number,
      updatedAt: o.updated_at,
      fullyShipped: shippedForOrder(loadNotesForOrder(o.id), o.id, o.amount_pc) >= o.amount_pc,
    }))

    const view = (id: string, type: 'delivery' | 'cmr', linked: string | null): IssuedNoteView => ({
      id,
      type,
      sequenceNumber: '',
      customer: customerName,
      orderIds: orders.map((o) => o.id),
      issueDate: input.issueDate,
      shippedQuantities: JSON.parse(shippedJson) as Record<string, IssueShippedRow>,
      linkedNoteId: linked,
      createdAt: now,
      updatedAt: now,
    })

    return {
      result: {
        note: view(noteId, input.type, linkedNoteId),
        linkedNote: linkedNoteId !== null ? view(linkedNoteId, 'delivery', noteId) : null,
        orders: resultOrders,
        shortages,
        noStockMovement: nemMozdult,
      },
      itemIds,
    }
  })

  const { result, itemIds } = withBusyRetry(() => run.immediate())

  // Broadcast a tranzakción KÍVÜL (44. döntés): jegy-create (párnál kettő) +
  // inventory-update az érintett tételekre.
  broadcast('delivery-notes', 'create', result.note.id)
  if (result.linkedNote !== null) broadcast('delivery-notes', 'create', result.linkedNote.id)
  for (const itemId of itemIds) broadcast('inventory', 'update', itemId)

  return result
}
