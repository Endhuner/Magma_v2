/**
 * A VEVŐNÉV befagyasztása a rendelésen és a terméken — a bizalmi határon.
 *
 * ILLESZTÉSI VIZSGÁLAT (FGY-03). Ez volt a fagyasztás egyetlen olyan példánya,
 * amit CSAK a felület írt: a szerver soha nem töltötte ki (API-n létrehozott
 * rendelés és termék ÜRES névvel született — az Etikett-áttekintő üres vevőt
 * mutatott, az árlista-párosítás kulcsa pedig hiányzott), vevő-váltáskor pedig
 * a RÉGI vevő neve maradt a soron, miközben UGYANAZ a PATCH a db/dobozt
 * szabályosan újrafagyasztotta.
 *
 * A `befagyasztDbDoboz` saját indoklása mondja ki az elvet, amit ez követ: „a
 * befagyasztás itt, a bizalmi határon történik — nem a felületen, ami
 * megkerülhető." A hívó által megadott név mindig nyer; idempotens
 * értékadás, tehát a SQLITE_BUSY-retry újrafuttatása biztonságos.
 */
import { getSqlite } from '../db/connection.js'

/** A vevő MAI neve, vagy `null` ha nincs ilyen vevő (vagy névtelen). */
export function vevoNev(customerId: unknown): string | null {
  if (typeof customerId !== 'string' || customerId === '') return null
  const row = getSqlite().prepare(`SELECT name FROM customers WHERE id = ?`).get(customerId) as
    | { name?: unknown }
    | undefined
  return typeof row?.name === 'string' && row.name !== '' ? row.name : null
}

export function befagyasztVevoNev(values: Record<string, unknown>): void {
  if (typeof values.customerNameSnapshot === 'string' && values.customerNameSnapshot !== '') return
  const nev = vevoNev(values.customerId)
  if (nev !== null) values.customerNameSnapshot = nev
}
