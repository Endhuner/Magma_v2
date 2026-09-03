/**
 * Etikett-áttekintő (10. terv 6. feladat, v3 11.2.1).
 *
 *   GET /api/v1/labels/overview  → { items } — dokumentum-készültségi sorok
 *   rendelésenként: Etikett · Raklapcímke (kézi pipa, `orders`-mezők) +
 *   SZL · CMR (SZÁRMAZTATOTT jelző a `delivery_notes`-ból).
 *
 * JOGOSULTSÁG — képesség-jog: a `pdf-label: read` önmagában elég (a
 * `KIND_READS` indoklása — a címkén a kezelő amúgy is látja a
 * rendelés/termék/vevő-nevet), az operátor `orders` lista-joga NEM nyílik
 * meg tőle. A pipa ÍRÁSA a meglévő orders-PATCH-en megy (`orders: write`).
 *
 * Az elavult `orders.delivery_note`/`cmr` héj-mezőt a végpont NEM olvassa:
 * a jelző forrása a jegy léte (`EXISTS … instr(order_ids, '"id"')` — 30
 * jegynél bőven elég; ha valaha lassul, join-tábla külön döntés). A lomtárba
 * tett jegy sora kikerül a táblából, tehát a jelző magától kialszik.
 */
import type { FastifyInstance } from 'fastify'
import { getSqlite } from '../db/connection.js'
import { requireAuth } from '../lib/authGuards.js'
import { requirePermission } from '../lib/permissions.js'

interface AttekintoSor {
  id: string
  orderNumber: string
  ownOrderNumber: string
  customerName: string
  productName: string
  designation: string
  status: string
  requiredDate: string
  boxesCount: number | null
  palletsCount: number | null
  labelDoneAt: string
  palletLabelDoneAt: string
  updatedAt: string
  szl: 0 | 1
  cmr: 0 | 1
}

export async function labelsRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/labels/overview',
    { preHandler: [requireAuth, requirePermission('pdf-label', 'read')] },
    async () => {
      // MINDEN rendelés jön — a szűrés kliens-oldali (a halmaz 32 sor).
      //
      // ELTÉRÉS A TERVTŐL, mérve: a terv szerint a szerver kihagyta volna a
      // Számlázva-t, csakhogy az élő adatban a 17 jegyes rendelés MIND
      // Számlázva — a származtatott SZL/CMR jelző így sosem látszott volna, és
      // a lezárt ügy papírjai visszakereshetetlenek lennének. A lista-UI
      // „Kiszállítva/Számlázva elrejtése" kapcsolója (alapból BE) adja ugyanazt
      // a nyugodt alapnézetet, de kikapcsolható.
      const rows = getSqlite()
        .prepare(
          `SELECT o.id, o.order_number AS orderNumber, o.own_order_number AS ownOrderNumber,
                  o.customer_name_snapshot AS customerName, o.product_name AS productName,
                  o.designation, o.status, o.required_date AS requiredDate,
                  o.boxes_count AS boxesCount, o.pallets_count AS palletsCount,
                  o.label_done_at AS labelDoneAt, o.pallet_label_done_at AS palletLabelDoneAt,
                  o.updated_at AS updatedAt,
                  EXISTS (SELECT 1 FROM delivery_notes dn
                           WHERE dn.type = 'delivery' AND instr(dn.order_ids, '"' || o.id || '"')) AS szl,
                  EXISTS (SELECT 1 FROM delivery_notes dn
                           WHERE dn.type = 'cmr' AND instr(dn.order_ids, '"' || o.id || '"')) AS cmr
             FROM orders o
            ORDER BY o.required_date DESC, o.order_number DESC`,
        )
        .all() as AttekintoSor[]

      return { items: rows.map((r) => ({ ...r, szl: r.szl === 1, cmr: r.cmr === 1 })) }
    },
  )
}
