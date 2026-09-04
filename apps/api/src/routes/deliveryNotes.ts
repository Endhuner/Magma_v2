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
    // PATCH SZŰKÍTVE: a pecsét-mezőkhöz (sequence_number, customer_*,
    // sender_*, template_*) és a készlet-konzisztens mezőkhöz
    // (shipped_quantities, order_ids) a gyáron át NEM lehet nyúlni — a
    // fagyasztás így marad sérthetetlen.
    updateSchema: z
      .object({
        issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
        fileName: z.string().max(200),
      })
      .partial()
      .strict(),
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
    // A KIÁLLÍTOTT (pecsételt) jegy dátuma sem írható át (bizonylat F2): a
    // sorszám-pecsét pont a visszamenőleges módosítás ellen véd, az issueDate
    // pedig a szűkített PATCH-sémán át rés volt — adó- és vámügyileg lényeges
    // mező, amiből a nyomtatvány kiállítási ÉS szállítási dátuma is derül.
    beforeUpdate: (before, patch) => {
      const stamped = String(before.sequenceNumber ?? '') !== ''
      if (stamped && patch.issueDate !== undefined && patch.issueDate !== before.issueDate) {
        throw new ForbiddenError(
          'A kiállított (sorszámmal pecsételt) bizonylat dátuma nem módosítható.',
        )
      }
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
