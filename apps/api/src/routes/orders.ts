/**
 * Rendelések — a CRUD-gyár harmadik tényleges hívója.
 *
 *   GET    /api/v1/orders?q=&from=&to=&status=&sort=&limit=&offset=
 *   GET    /api/v1/orders/:id
 *   POST   /api/v1/orders
 *   PATCH  /api/v1/orders/:id      ← KÖTELEZŐ verzió-fejléc
 *   DELETE /api/v1/orders/:id      ← lomtárba
 *
 * Az `insertSchema` a generált `orderInsertSchema` — `id`/`createdAt`/
 * `updatedAt` nélkül. A `customerId` és a `productId` a sémán keresztül
 * KÖTELEZŐ marad (spec 3.2): a rendelés vagy egy létező termékre mutat, vagy
 * létre sem jön — a hiányzó/hibás hivatkozást az idegenkulcs 409-re fordítja.
 */
import type { FastifyInstance } from 'fastify'
import { orderInsertSchema } from '@produktivpro/contracts'
import { getSqlite } from '../db/connection.js'
import { orders } from '../db/schema.js'
import { befagyasztVevoNev } from '../lib/customerSnapshot.js'
import { registerCrudRoutes } from '../lib/crudFactory.js'
import { broadcast } from '../lib/sseBroadcaster.js'
import { removePlanningForClosedOrder } from '../lib/planningService.js'

const insertSchema = orderInsertSchema.omit({ id: true, createdAt: true, updatedAt: true })

/** A termék MAI értéke a megadott oszlopból, vagy `null` ha nincs / nem pozitív. */
function termekSzam(productId: unknown, oszlop: 'pieces_per_box' | 'weight_per_piece' | 'boxes_per_pallet'): number | null {
  if (typeof productId !== 'string' || productId === '') return null
  const row = getSqlite()
    .prepare(`SELECT ${oszlop} AS ertek FROM products WHERE id = ?`)
    .get(productId) as { ertek?: unknown } | undefined
  const n = Number(row?.ertek)
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Rendelés-mező → a termék oszlopa, amiből befagy. */
const FAGYASZTOTT_TERMEK_MEZOK = {
  piecesPerBox: 'pieces_per_box',
  weightPerPiece: 'weight_per_piece',
  boxesPerPallet: 'boxes_per_pallet',
} as const

/**
 * A CÍMKE-ADATOK BEFAGYASZTÁSA a rendelésen — a horog a create/update
 * tranzakción belül fut, tehát minden hívóra egyformán hat (űrlap, import,
 * bármilyen API-kliens). Csak akkor ír, ha a hívó maga nem adott értéket:
 * a kézzel megadott érték mindig nyer.
 *
 * MIÉRT KELL: a rendelés eddig a mennyiségeket fagyasztotta be, a címke
 * viszont a terméktörzs MAI adatát olvasta. Az eredmény hamis papír volt
 * (10 doboz × az azóta megemelt 120 db/doboz = 1200 db egy 1000 db-os
 * rendelésen). A befagyasztás itt, a bizalmi határon történik — nem a
 * felületen, ami megkerülhető.
 *
 * A 0012 óta ugyanez áll a DARABSÚLYRA és a DOBOZ/RAKLAPRA (illesztési
 * vizsgálat, FGY-02): a raklapcímke nettó súlya és karton-elosztása ebből a
 * kettőből számol, tehát féloldalas fagyasztásnál ugyanaz a címke egyszerre
 * mutatott befagyasztott db/dobozt és MAI darabsúlyt — mérve „Nettó: 80 kg ·
 * Bruttó: 60 kg", vagyis fizikailag lehetetlen papírt.
 *
 * Idempotens értékadás, ezért a SQLITE_BUSY-retry újrafuttatása biztonságos
 * (ld. `beforeCreate` szerződése a `crudFactory`-ban).
 */
function befagyasztCimkeAdat(values: Record<string, unknown>): void {
  for (const [mezo, oszlop] of Object.entries(FAGYASZTOTT_TERMEK_MEZOK)) {
    if (values[mezo] !== undefined && values[mezo] !== null) continue
    const ertek = termekSzam(values.productId, oszlop)
    if (ertek !== null) values[mezo] = ertek
  }
}

export async function ordersRoutes(app: FastifyInstance): Promise<void> {
  registerCrudRoutes(app, {
    resource: 'orders',
    table: orders,
    insertSchema,
    updateSchema: insertSchema.partial(),
    auditEntity: 'order',
    nameField: 'orderNumber',
    searchFields: ['orderNumber', 'ownOrderNumber', 'designation', 'productName'],
    dateField: 'requiredDate',
    statusField: 'status',
    // Amit a tábla TÁROL, arra lehet rendezni — a lista tizenhét oszlopához
    // eddig négy rendezhető mező tartozott. A `RENDEZHETO` (`rendelesSeged.ts`)
    // ennek a készletnek a felületi fele; a kettőnek egyeznie kell.
    sortable: [
      'orderNumber',
      'ownOrderNumber',
      'orderDate',
      'requiredDate',
      'pickupDate',
      'status',
      'customerNameSnapshot',
      'productName',
      'designation',
      'material',
      'notes',
      'amountPc',
      'boxesCount',
      'palletsCount',
      'grossWeightKg',
      'requiredMaterialKg',
      'plannedProductionHours',
      'createdAt',
      'updatedAt',
    ],
    defaultSort: '-orderDate',
    beforeCreate: (values) => {
      befagyasztCimkeAdat(values)
      befagyasztVevoNev(values)
    },
    /**
     * Módosításkor CSAK termék-váltáskor fagyasztunk újra: az új termék
     * db/doboza az érvényes. Minden más szerkesztés (határidő, státusz,
     * megjegyzés) érintetlenül hagyja a rögzítéskori értéket — és a 0005
     * migráció által üresen hagyott sorok is üresek maradnak, hogy továbbra is
     * a termékre essenek vissza. Némán semmit nem töltünk fel utólag.
     */
    beforeUpdate: (before, patch, actor) => {
      // Lezárt rendelés (Kész/Kiszállítva/Számlázva) SZERVEREN kerül le a
      // gépről — a v3 kliens-oldali fire-and-forget fetch-e árva
      // hozzárendelést hagyhatott. Idempotens (gép nélkül nem csinál semmit),
      // tehát a BUSY-retry újrafuttatása is biztonságos. A broadcast
      // queueMicrotask-kal megy ki: a better-sqlite3 tranzakció szinkron,
      // így a microtask már a commit UTÁN fut (44. döntés).
      if (
        typeof patch.status === 'string' &&
        ['Kész', 'Kiszállítva', 'Számlázva'].includes(patch.status)
      ) {
        const levettuk = removePlanningForClosedOrder(String(before.id), getSqlite(), actor)
        if (levettuk) {
          queueMicrotask(() => {
            broadcast('machine-planning', 'delete', String(before.id))
            broadcast('machine-planning-log', 'create', String(before.id))
          })
        }
      }
      // Vevő-váltás → a régi vevő neve egy másik vevőre nézve hazugság.
      if (patch.customerId !== undefined && patch.customerId !== before.customerId) {
        befagyasztVevoNev(patch)
      }
      if (patch.productId === undefined || patch.productId === before.productId) return
      // Új termék → új befagyasztott értékek; ha az új terméknek nincs ilyen
      // adata, a mező KIÜRÜL. A régi termék adata egy másik termékre nézve
      // hazugság. A hívó által KÜLDÖTT mezőt itt sem írjuk felül.
      for (const [mezo, oszlop] of Object.entries(FAGYASZTOTT_TERMEK_MEZOK)) {
        if (patch[mezo] !== undefined) continue
        patch[mezo] = termekSzam(patch.productId, oszlop)
      }
    },
  })
}
