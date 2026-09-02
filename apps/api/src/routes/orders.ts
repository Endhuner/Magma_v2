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
import { registerCrudRoutes } from '../lib/crudFactory.js'
import { broadcast } from '../lib/sseBroadcaster.js'
import { removePlanningForClosedOrder } from '../lib/planningService.js'

const insertSchema = orderInsertSchema.omit({ id: true, createdAt: true, updatedAt: true })

/** A termék MAI db/doboza, vagy `null` ha nincs / nem pozitív. */
function termekDbDoboz(productId: unknown): number | null {
  if (typeof productId !== 'string' || productId === '') return null
  const row = getSqlite()
    .prepare(`SELECT pieces_per_box AS ppb FROM products WHERE id = ?`)
    .get(productId) as { ppb?: unknown } | undefined
  const n = Number(row?.ppb)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * A db/doboz BEFAGYASZTÁSA a rendelésen — a horog a create/update
 * tranzakción belül fut, tehát minden hívóra egyformán hat (űrlap, import,
 * bármilyen API-kliens). Csak akkor ír, ha a hívó maga nem adott értéket:
 * a kézzel megadott db/doboz mindig nyer.
 *
 * MIÉRT KELL: a rendelés eddig a mennyiségeket fagyasztotta be, a címke
 * viszont a terméktörzs MAI db/dobozát olvasta. Az eredmény hamis papír volt
 * (10 doboz × az azóta megemelt 120 db/doboz = 1200 db egy 1000 db-os
 * rendelésen). A befagyasztás itt, a bizalmi határon történik — nem a
 * felületen, ami megkerülhető.
 *
 * Idempotens értékadás, ezért a SQLITE_BUSY-retry újrafuttatása biztonságos
 * (ld. `beforeCreate` szerződése a `crudFactory`-ban).
 */
function befagyasztDbDoboz(values: Record<string, unknown>): void {
  if (values.piecesPerBox !== undefined && values.piecesPerBox !== null) return
  const ppb = termekDbDoboz(values.productId)
  if (ppb !== null) values.piecesPerBox = ppb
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
    sortable: ['orderNumber', 'orderDate', 'requiredDate', 'status', 'createdAt', 'updatedAt'],
    defaultSort: '-orderDate',
    beforeCreate: (values) => befagyasztDbDoboz(values),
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
      if (patch.productId === undefined || patch.productId === before.productId) return
      if (patch.piecesPerBox !== undefined) return
      // Új termék → új befagyasztott érték; ha az új terméknek nincs db/doboza,
      // a mező KIÜRÜL. A régi termék adata egy másik termékre nézve hazugság.
      patch.piecesPerBox = termekDbDoboz(patch.productId)
    },
  })
}
