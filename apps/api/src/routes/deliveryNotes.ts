/**
 * Szállítólevelek — jegy-CRUD a gyárral + kiállítás kézzel írt route-ban
 * (10. terv 3. feladat).
 *
 * A jegy-lista/olvasás/szerkesztés/törlés tiszta CRUD → crudFactory. A
 * KIÁLLÍTÁS viszont több-entitásos tranzakció (1–2 jegy-INSERT, készlet-
 * levonás, shipped_quantities, audit) — a 19. döntés szerint kézzel írt
 * vékony route, a `deliveryService.issueDeliveryNote`-tal.
 *
 * Útvonal-ütközés: a Fastify routerében a statikus szegmens (`/issue`,
 * `/shipped-summary`) megelőzi a paramétereset (`/:id`) a regisztrációs
 * sorrendtől függetlenül — a teszt ezt is méri, hogy ne néma hiedelem legyen.
 */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  deliveryNoteInsertSchema,
  shippedForOrder,
  type ShipmentNoteLike,
} from '@produktivpro/contracts'
import { getSqlite } from '../db/connection.js'
import { deliveryNotes } from '../db/schema.js'
import { auditActorFrom } from '../lib/auditService.js'
import { requireAuth } from '../lib/authGuards.js'
import { registerCrudRoutes } from '../lib/crudFactory.js'
import { registerTrashHooks } from '../lib/trashService.js'
import { ShortageNeedsConfirmation, issueDeliveryNote } from '../lib/deliveryService.js'
import { ForbiddenError } from '../lib/errors.js'
import { requirePermission } from '../lib/permissions.js'

const issueBodySchema = z
  .object({
    type: z.enum(['delivery', 'cmr']),
    orderIds: z.array(z.string().trim().min(1).max(64)).min(1).max(20),
    issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    shipped: z
      .record(
        z.string(),
        z
          .object({
            qtyPc: z.number().int().min(0),
            boxes: z.number().int().min(0).nullable().optional(),
            pallets: z.number().int().min(0).nullable().optional(),
            grossWeightKg: z.union([z.number(), z.string().max(40)]).nullable().optional(),
          })
          .strict(),
      )
      .default({}),
    confirmShortage: z.boolean().optional(),
  })
  .strict()

export async function deliveryNotesRoutes(app: FastifyInstance): Promise<void> {
  registerCrudRoutes(app, {
    resource: 'delivery-notes',
    table: deliveryNotes,
    insertSchema: deliveryNoteInsertSchema.omit({ id: true, createdAt: true, updatedAt: true }),
    // PATCH TELJESEN ZÁRVA (ld. a `beforeUpdate` indoklását). A séma
    // SZÁNDÉKOSAN megengedő: így minden jegy-PATCH UGYANAZT a 403-at kapja,
    // nem mezőnként más választ (400 az ismeretlen mezőre, 403 a többire).
    updateSchema: z.object({}).passthrough(),
    // NYERS LÉTREHOZÁS ZÁRVA (biztonsági felmérés, bizonylat F1 / bemenet F1).
    // A gyár POST-ja a generált insert-sémán át MINDEN oszlopot engedett —
    // sorszámot, vevő-/feladó-pillanatképet, sablon-kötést, pillanatkép-
    // jelölőt —, tehát a pecsételés (`sequenceStamp.ts`, az egyetlen
    // tranzakcionális út) megkerülésével tetszőleges, akár DUPLIKÁLT sorszámú
    // bizonylat született, készlet-levonás és sorszám-foglalás nélkül. A jegy
    // KIZÁRÓLAG a kiállításból (`POST /delivery-notes/issue`) jöhet létre; az
    // azonosság-mezőket ott a pecsét írja. A kliens sem hív nyers POST-ot.
    beforeCreate: () => {
      throw new ForbiddenError(
        'Szállítólevél/CMR csak kiállítással jöhet létre (POST /delivery-notes/issue) — a sorszámot és a pillanatképet a kiállítás pecsételi.',
      )
    },
    // A JEGY-PATCH ZÁRVA. A dátum-zár korábban a PECSÉTHEZ volt kötve
    // (`sequenceNumber !== ''`), a pecsét viszont csak az ELSŐ NYOMTATÁSKOR
    // születik (50. döntés) — a kiállítás és a pecsét közötti ablakban a jegy
    // MÁR mozgatta a készletet és MÁR számít a shipped-summary-be, a dátuma
    // viszont még szabadon átírható volt. Chromium nélküli gépen (PDF-motor
    // 'off') ez az ablak SOSEM zárul: visszadátumozott, majd utólag lepecsételt
    // hivatalos bizonylat készíthető (2. biztonsági felmérés, F2 maradéka).
    // A zár ezért a PECSÉT helyett a KIÁLLÍTÁSHOZ kötött: a jegy a
    // születésekor kész, azon nincs mit javítani. A szűkített séma egyetlen
    // érdemi mezője az issueDate volt; a `fileName` a v3-ból örökölt, sehol nem
    // olvasott mező — vele együtt zár. A kliens sosem PATCH-elt jegyet
    // (SzallitasPage: lista + törlés + kiállítás), tehát felület nem sérül.
    beforeUpdate: () => {
      throw new ForbiddenError(
        'A kiállított bizonylat nem módosítható — hibás jegyet törölni és újat kiállítani kell.',
      )
    },
    auditEntity: 'deliveryNote',
    jsonFields: ['orderIds', 'exportData', 'extraItems', 'recipient', 'shippedQuantities'],
    nameField: 'sequenceNumber',
    searchFields: ['sequenceNumber', 'customer', 'fileName'],
    dateField: 'issueDate',
    statusField: 'type',
    sortable: ['createdAt', 'issueDate', 'sequenceNumber'],
    defaultSort: '-createdAt',
  })

  // A CMR–SZL PÁR a törlésen át is egyben marad (bizonylat F3). A „vagy
  // mindkettő, vagy egyik sem" szabályt eddig KIZÁRÓLAG a kiállítás-service
  // tartotta: a gyár puha törlése lógó hivatkozású félpárt hagyott (a CMR egy
  // már nem létező szállítólevélre mutatott). A pár másik fele NEM törlődik
  // vele — a jegy-törlés lomtárba tesz, és a két bizonylat önállóan is
  // értelmes —, csak a hivatkozás nyílik szét, majd a visszaállításkor
  // ismét összeáll.
  registerTrashHooks('deliveryNote', {
    afterTrash: (row) => {
      const parId = row.linked_note_id
      if (typeof parId !== 'string' || parId === '') return
      getSqlite()
        .prepare(`UPDATE delivery_notes SET linked_note_id = NULL WHERE id = ?`)
        .run(parId)
    },
    afterRestore: (row) => {
      const parId = row.linked_note_id
      if (typeof parId !== 'string' || parId === '' || parId === row.id) return
      // Csak akkor kötjük vissza, ha a pár másik fele LÉTEZIK és szabad —
      // különben egy időközben újrapárosított jegyet írnánk felül.
      getSqlite()
        .prepare(
          `UPDATE delivery_notes SET linked_note_id = ? WHERE id = ? AND linked_note_id IS NULL`,
        )
        .run(row.id, parId)
    },
  })

  // ---------- KIÁLLÍTÁS (60. döntés — EGY szerver-tranzakció) ----------
  app.post(
    '/delivery-notes/issue',
    { preHandler: [requireAuth, requirePermission('delivery-notes', 'write')] },
    async (req, reply) => {
      const input = issueBodySchema.parse(req.body)
      try {
        const result = issueDeliveryNote(input, auditActorFrom(req))
        void reply.code(201)
        return result
      } catch (err) {
        // KÉTFÁZISÚ HIÁNY (65. döntés): nem hiba, hanem dialógus-adat — a
        // tranzakció visszagörgetve, a kliens megerősítés után újrahív.
        if (err instanceof ShortageNeedsConfirmation) {
          return { requiresConfirmation: true, shortages: err.shortages }
        }
        throw err
      }
    },
  )

  // ---------- SZÁLLÍTOTT ÖSSZEG RENDELÉSENKÉNT (59. döntés) ----------
  //
  // Ez rendelés-adat: a Rendelések képernyő hátralék-oszlopa fogyasztja,
  // delivery-notes jog nélkül is — ezért `orders: read` a kapuja.
  app.get(
    '/delivery-notes/shipped-summary',
    { preHandler: [requireAuth, requirePermission('orders', 'read')] },
    async () => {
      const sqlite = getSqlite()
      const noteRows = sqlite
        .prepare(`SELECT type, order_ids, shipped_quantities FROM delivery_notes`)
        .all() as Array<{ type: string; order_ids: string; shipped_quantities: string | null }>
      const notes: ShipmentNoteLike[] = noteRows.map((r) => ({
        type: r.type,
        orderIds: JSON.parse(r.order_ids) as string[],
        shippedQuantities:
          r.shipped_quantities === null || r.shipped_quantities === ''
            ? null
            : (JSON.parse(r.shipped_quantities) as Record<string, { qtyPc?: number | null }>),
      }))

      const amountStmt = sqlite.prepare(`SELECT amount_pc AS n FROM orders WHERE id = ?`)
      const summary: Record<string, number> = {}
      for (const note of notes) {
        for (const orderId of note.orderIds) {
          if (orderId in summary) continue
          // Törölt (lomtárazott) rendelésre mutató jegy: nincs amountPc — a
          // sor kimarad, a kliens kötőjelet ír.
          const amount = amountStmt.get(orderId) as { n: number } | undefined
          if (amount === undefined) continue
          summary[orderId] = shippedForOrder(notes, orderId, amount.n)
        }
      }
      return summary
    },
  )
}
