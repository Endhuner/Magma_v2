/**
 * Vevői árlisták — CRUD a gyárral + két SZÁMÍTOTT olvasó (11. terv 1. feladat,
 * 66–68. döntés).
 *
 * Miért a gyár (19. döntés): a `price_lists` táblának van `id` és `updatedAt`
 * oszlopa, és MINDEN mutáció egyetlen sor egyetlen írása — nincs több-entitásos
 * tranzakció, nincs származtatott mező. A tételsorok JSON-mezőben élnek
 * (`items`, `mpHistory`), amire a gyárnak kész `jsonFields` mechanizmusa van.
 *
 * A KÉT SZÁMÍTOTT GET viszont nem CRUD: kézzel írt, vékony olvasók ugyanebben
 * a fájlban, a `deliveryNotes.ts` `shipped-summary`-jének mintájára.
 *
 * ARCHITEKTÚRA (a v3-hoz képest): a párosítás a SZERVEREN fut. A v3 a teljes
 * árlista- és terméktörzset lehúzta a böngészőbe, és ott párosított; itt a két
 * GET kész eredményt ad, tehát a hívó képernyőnek NEM kell `products: read` +
 * `orders: read` lista-jog, csak az egy `price-lists: read` (a `KIND_READS`
 * képesség-jog mintája).
 *
 * Útvonal-ütközés: a Fastify routerében a statikus szegmens (`/rows`,
 * `/order-prices`) megelőzi a paramétereset (`/:id`) a regisztrációs
 * sorrendtől függetlenül — a teszt ezt is méri, hogy ne néma hiedelem legyen.
 */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  buildProductIndex,
  mpHistorySchema,
  PRICE_LIST_MAX_ITEMS,
  PRICE_LIST_MAX_MP_HISTORY,
  normKey,
  priceListInsertSchema,
  priceListItemSchema,
  pricesForOrder,
  resolveItemSource,
  type PriceListItemLike,
  type PriceListLike,
  type PriceProductLike,
} from '@produktivpro/contracts'
import { getSqlite } from '../db/connection.js'
import { priceLists } from '../db/schema.js'
import { requireAuth } from '../lib/authGuards.js'
import { registerCrudRoutes } from '../lib/crudFactory.js'
import { requirePermission } from '../lib/permissions.js'

/**
 * A JSON-mezők SÉMÁJA nem elhagyható: a generált kontraktus az `items`-t
 * TEXT-nek látja (`z.string()`), a `jsonFields` pedig csak (de)szerializál —
 * validálás nélkül bármilyen szemét beírható lenne egy PÉNZÜGYI mezőbe.
 */
const jsonMezok = {
  items: z.array(priceListItemSchema).max(PRICE_LIST_MAX_ITEMS).optional(),
  mpHistory: z.array(mpHistorySchema).max(PRICE_LIST_MAX_MP_HISTORY).optional(),
}

/**
 * A három ÁRKÉPZŐ szám nem lehet negatív. A generált kontraktus csak `REAL`-t
 * lát, a kliens `mpErvenyes` őre pedig a felületen zár — de a bizalmi határ a
 * SZERVER: egy negatív anyagár negatív korrekciót, azon át negatív darabárat
 * és munkadíjat szülne a `/rows` és az `/order-prices` válaszában.
 */
const alapSchema = priceListInsertSchema
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    ...jsonMezok,
    // `.optional()`: mindhárom oszlopnak van DB-alapértéke, tehát a generált
    // insert-séma is opcionálisnak látja — a POST-ot nem szűkíthetjük.
    burnRate: z.number().nonnegative().optional(),
    mpbEurPerKg: z.number().nonnegative().optional(),
    currentMpEurPerKg: z.number().nonnegative().optional(),
  })

/** Egy árlista sora úgy, ahogy a DB adja (a JSON-mezők még stringek). */
interface ArlistaSor {
  id: string
  customer_name: string
  burn_rate: number
  mpb_eur_per_kg: number
  current_mp_eur_per_kg: number
  items: string
  mp_history: string
  updated_at: string
}

/** Sérült JSON egy árlistában nem dönti el az egész lapot — üresnek látszik. */
function jsonTomb<T>(nyers: string): T[] {
  try {
    const ertek: unknown = JSON.parse(nyers === '' ? '[]' : nyers)
    return Array.isArray(ertek) ? (ertek as T[]) : []
  } catch {
    return []
  }
}

function arlistaSorok(): ArlistaSor[] {
  return getSqlite()
    .prepare(
      `SELECT id, customer_name, burn_rate, mpb_eur_per_kg, current_mp_eur_per_kg,
              items, mp_history, updated_at
         FROM price_lists
        ORDER BY customer_name`,
    )
    .all() as ArlistaSor[]
}

/**
 * A terméktörzs rajzszám-indexe. A művelet RÉSZE, nem külön lista-jog: a
 * hívónak `price-lists: read`-je van, a termékeket a szerver olvassa el
 * helyette (képesség-jog).
 */
function termekIndex(): Map<string, PriceProductLike[]> {
  const sorok = getSqlite()
    .prepare(
      `SELECT id, customer_name_snapshot, drawing_number, product_name, weight_per_piece
         FROM products`,
    )
    .all() as Array<{
    id: string
    customer_name_snapshot: string
    drawing_number: string
    product_name: string
    weight_per_piece: number | null
  }>
  return buildProductIndex(
    sorok.map((p) => ({
      id: p.id,
      customerNameSnapshot: p.customer_name_snapshot,
      drawingNumber: p.drawing_number,
      productName: p.product_name,
      weightPerPiece: p.weight_per_piece,
    })),
  )
}

/** Az árlisták a számítómag alakjában (a `pricesForOrder` bemenete). */
function magAlak(sorok: readonly ArlistaSor[]): PriceListLike[] {
  return sorok.map((pl) => ({
    customerName: pl.customer_name,
    burnRate: pl.burn_rate,
    mpbEurPerKg: pl.mpb_eur_per_kg,
    currentMpEurPerKg: pl.current_mp_eur_per_kg,
    items: jsonTomb<PriceListItemLike>(pl.items),
  }))
}

export async function priceListsRoutes(app: FastifyInstance): Promise<void> {
  registerCrudRoutes(app, {
    resource: 'price-lists',
    table: priceLists,
    insertSchema: alapSchema,
    updateSchema: alapSchema.partial(),
    auditEntity: 'priceList',
    jsonFields: ['items', 'mpHistory'],
    nameField: 'customerName',
    searchFields: ['customerName', 'notes'],
    sortable: ['customerName', 'updatedAt'],
    defaultSort: 'customerName',
  })

  // ---------- AZ ÁRAK KÉPERNYŐ LAPOS TÁBLÁJA ----------
  //
  // Soronként a tétel + a lista paraméterei (hogy a kliens élőben tudjon
  // újraszámolni), listánként egy összefoglaló (a PATCH verziófejlécével).
  // A duplikátum- és a cikkszám-nélküli JELÖLÉST is a szerver számolja: egy
  // hely, a 0010 migráció utáni maradékra.
  app.get(
    '/price-lists/rows',
    { preHandler: [requireAuth, requirePermission('price-lists', 'read')] },
    async () => {
      const sorok = arlistaSorok()
      const index = termekIndex()

      const rows: Array<Record<string, unknown>> = []
      const lists: Array<Record<string, unknown>> = []

      for (const pl of sorok) {
        const tetelek = jsonTomb<PriceListItemLike>(pl.items)
        const mpHistory = jsonTomb<{ label: string; mp: number; setAt: string }>(pl.mp_history)

        // Cikkszámonkénti darabszám: ami a 0010 után is többször szerepel, azt
        // gép NEM dönthette el (eltérő név vagy ár) — jelöljük, az ember törli.
        const cikkszamDb = new Map<string, number>()
        for (const t of tetelek) {
          const kulcs = normKey(t.partNumber)
          cikkszamDb.set(kulcs, (cikkszamDb.get(kulcs) ?? 0) + 1)
        }

        for (const [sorszam, tetel] of tetelek.entries()) {
          const forras = resolveItemSource(tetel, pl.customer_name, index)
          const kulcs = normKey(tetel.partNumber)
          rows.push({
            listId: pl.id,
            // A tétel HELYE a tárolt `items` tömbben — a jelölt sor törléséhez
            // ez az egyetlen pontos azonosító. Névre/súlyra nem lehet: azok a
            // terméktörzsből FELOLDOTT értékek, két azonos cikkszámú sor ugyanazt
            // a nevet kaphatja. A törlő a listát újraolvassa, és ezt az indexet
            // ejti ki — a verzió-fejléc őrzi, hogy közben ne mozduljon.
            sorszam,
            customer: pl.customer_name,
            partNumber: tetel.partNumber,
            name: forras.name,
            weightG: forras.weightG,
            basePricePer100Eur: tetel.basePricePer100Eur ?? null,
            lotSize: (tetel as { lotSize?: unknown }).lotSize ?? null,
            linked: forras.linked,
            productId: forras.productId ?? null,
            // A kliens ebből számol élőben (a mag ugyanezekkel a nevekkel hívható).
            burnRate: pl.burn_rate,
            mpbEurPerKg: pl.mpb_eur_per_kg,
            currentMpEurPerKg: pl.current_mp_eur_per_kg,
            duplikatumJelolt: kulcs !== '' && (cikkszamDb.get(kulcs) ?? 0) > 1,
            // Cikkszám nélkül a `pricesForOrder` SOHA nem talál (normKey('')
            // === '') — a sor valódi árat hordoz, de rendeléshez nem köthető.
            parositatlan: kulcs === '',
            ikerPartNumber:
              kulcs === '' ? (iker(tetel, tetelek)?.partNumber ?? null) : null,
          })
        }

        lists.push({
          id: pl.id,
          customerName: pl.customer_name,
          burnRate: pl.burn_rate,
          mpbEurPerKg: pl.mpb_eur_per_kg,
          currentMpEurPerKg: pl.current_mp_eur_per_kg,
          // A PATCH verziófejlécéhez kell — enélkül a kliens nem tud MP-t menteni.
          updatedAt: pl.updated_at,
          tetelDb: tetelek.length,
          utolsoMp: mpHistory.length > 0 ? mpHistory[mpHistory.length - 1] : null,
        })
      }

      return { rows, lists }
    },
  )

  // ---------- A RENDELÉS-LISTA ÁR-OSZLOPAI ----------
  //
  // MINDEN rendelésre fut, státusz-szűrés NÉLKÜL: a lista év- és
  // állapot-szűrője kliens-oldali, egy szerver-oldali szűkítés a lezárt évek
  // soraiban némán kötőjelet adna. A térkép a PÁROSÍTATLANOKAT nem
  // tartalmazza — a kliens ebből tud kötőjelet írni, nem 0 €-t.
  app.get(
    '/price-lists/order-prices',
    { preHandler: [requireAuth, requirePermission('price-lists', 'read')] },
    async () => {
      const listak = magAlak(arlistaSorok())
      const index = termekIndex()
      const rendelesek = getSqlite()
        .prepare(`SELECT id, customer_name_snapshot, product_name FROM orders`)
        .all() as Array<{ id: string; customer_name_snapshot: string; product_name: string }>

      const prices: Record<string, { currentPerPiece: number; laborPerPiece: number }> = {}
      for (const r of rendelesek) {
        const ar = pricesForOrder(
          { customerNameSnapshot: r.customer_name_snapshot, productName: r.product_name },
          listak,
          index,
        )
        if (ar !== null) prices[r.id] = ar
      }
      const parositott = Object.keys(prices).length
      return { prices, parositott, parositatlan: rendelesek.length - parositott }
    },
  )
}

/**
 * A cikkszám nélküli sor NÉVRE egyező, cikkszámos ikertestvére (ha van) — az
 * Árak képernyő ezt írja ki, hogy a törlés az ember EGY kattintása legyen, ne
 * néma adatvesztés (68. döntés).
 */
function iker(
  tetel: PriceListItemLike,
  tetelek: readonly PriceListItemLike[],
): PriceListItemLike | undefined {
  const nev = normKey(tetel.name)
  if (nev === '') return undefined
  return tetelek.find((t) => normKey(t.partNumber) !== '' && normKey(t.name) === nev)
}
