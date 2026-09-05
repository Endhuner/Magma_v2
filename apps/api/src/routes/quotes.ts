/**
 * Ajánlati lapok — CRUD a gyárral (12. terv 1. feladat, 69–73. döntés).
 *
 * Miért a gyár (19. döntés): a `quotes` táblának van `id` és `updatedAt`
 * oszlopa, és MINDEN mutáció egyetlen sor egyetlen írása — nincs
 * több-entitásos tranzakció, nincs származtatott mező, nincs pár-szabály. A
 * tételsorok és a fagyasztott fej-paraméterek JSON-mezőben élnek (`items`,
 * `calc`), amire a gyárnak kész `jsonFields` mechanizmusa van. A
 * verzióellenőrzés (428/409), az audit, a lomtár és az SSE ingyen jön.
 *
 * SZÁMÍTOTT OLVASÓ ITT NINCS (ellentétben a `priceLists.ts`-szel): a
 * `calcQuoteSheet` a kliensen fut, a sor SAJÁT fagyasztott fejével. A számolt
 * oszlopok szándékosan nem tárolódnak — két igazság így nem születhet
 * (70. döntés).
 *
 * JOGOSULTSÁG (73. döntés): az URL-szegmens `quotes`, az erőforrás
 * `price-lists`. Az ajánlat a vevői darabár, a gépek lövésára, a leégés-arány
 * és az árfolyam — pontosan ugyanaz a kereskedelmi know-how, amit az
 * árlista-sor véd. Ez a `document-templates → templates` esete
 * (`crudFactory.ts` `permissionResource`).
 */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  QUOTE_MAX_ROWS,
  quoteHeadSchema,
  quoteInsertSchema,
  quoteRowSchema,
} from '@produktivpro/contracts'
import { quotes } from '../db/schema.js'
import { registerCrudRoutes } from '../lib/crudFactory.js'

/**
 * A JSON-mezők SÉMÁJA nem elhagyható: a generált kontraktus az `items`-t és a
 * `calc`-ot `z.string()`-nek látja, a `jsonFields` pedig csak (de)szerializál —
 * séma nélkül bármilyen szemét beírható lenne egy PÉNZÜGYI mezőbe. Ugyanaz az
 * érv, mint a `priceLists.ts` `jsonMezok`-jánál.
 */
const jsonMezok = {
  items: z.array(quoteRowSchema).max(QUOTE_MAX_ROWS).optional(),
  calc: quoteHeadSchema.optional(),
}

const alapSchema = quoteInsertSchema
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend(jsonMezok)

export async function quotesRoutes(app: FastifyInstance): Promise<void> {
  registerCrudRoutes(app, {
    resource: 'quotes',
    table: quotes,
    insertSchema: alapSchema,
    updateSchema: alapSchema.partial(),
    auditEntity: 'quote',
    jsonFields: ['items', 'calc'],
    nameField: 'customerName',
    // A `number` itt szabad szöveges „Hivatkozás" (a Wordben kiküldött ajánlat
    // azonosítója) — generált sorszám NINCS, az 50. döntés készlete nem bővül.
    searchFields: ['customerName', 'number', 'notes'],
    sortable: ['customerName', 'createdAt', 'updatedAt'],
    defaultSort: '-createdAt',
    permissionResource: 'price-lists',
  })
}
