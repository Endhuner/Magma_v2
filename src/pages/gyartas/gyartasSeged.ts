/**
 * Az Élő gyártás tiszta segédrétege — minden, ami hálózat és React nélkül
 * tesztelhető (9. terv 2. feladat). A minta a `rendelesSeged.ts`-é:
 * szekcióba sorolás, kereső-szűrés, nézet-mentés eszközönként (52. döntés).
 */

/** A négy élő szekció EBBEN a sorrendben (Kiszállítva/Számlázva nem látszik). */
export const ELO_SZEKCIOK = ['Gyártásban', 'Felvéve', 'Szünetel', 'Kész'] as const

export type EloSzekcio = (typeof ELO_SZEKCIOK)[number]

export interface KereshetoRendeles {
  status: string
  productName: string
  customerName: string
  orderNumber: string
  ownOrderNumber: string
}

/** A rendelések a négy élő szekcióba sorolva, a szekció-sorrendet megtartva. */
export function szekciokba<T extends { status: string }>(orders: readonly T[]): Record<EloSzekcio, T[]> {
  const out = Object.fromEntries(ELO_SZEKCIOK.map((s) => [s, [] as T[]])) as Record<EloSzekcio, T[]>
  for (const o of orders) {
    if ((ELO_SZEKCIOK as readonly string[]).includes(o.status)) out[o.status as EloSzekcio].push(o)
  }
  return out
}

/** Szabadszöveg-szűrés: termék / vevő / rendelésszám / saját szám. */
export function szurtRendelesek<T extends KereshetoRendeles>(orders: readonly T[], q: string): T[] {
  const tu = q.trim().toLowerCase()
  if (tu === '') return [...orders]
  return orders.filter((o) =>
    [o.productName, o.customerName, o.orderNumber, o.ownOrderNumber].some((mezo) =>
      mezo.toLowerCase().includes(tu),
    ),
  )
}

/* ------------------------------------------------------------------ *
 * A nézet megjegyzése eszközönként (52. döntés)
 * ------------------------------------------------------------------ */

const NEZET_KULCS = 'pp-gyartas-nezet'

export interface GyartasNezet {
  q: string
  /** Mely szekciók látszanak. ÜRES = mind (nincs szűrés). */
  szekciok: EloSzekcio[]
}

export const ALAP_NEZET: GyartasNezet = { q: '', szekciok: [] }

function ismertSzekcio(ertek: unknown): ertek is EloSzekcio {
  return typeof ertek === 'string' && (ELO_SZEKCIOK as readonly string[]).includes(ertek)
}

/** A mentett nézet, vagy az alapnézet — mezőnként validálva (52. döntés). */
export function nezetOlvas(): GyartasNezet {
  let nyers: unknown
  try {
    const tarolt = localStorage.getItem(NEZET_KULCS)
    if (tarolt === null) return ALAP_NEZET
    nyers = JSON.parse(tarolt)
  } catch {
    return ALAP_NEZET
  }
  if (nyers === null || typeof nyers !== 'object') return ALAP_NEZET
  const mentett = nyers as Record<string, unknown>
  const nyersSzekciok: unknown[] = Array.isArray(mentett.szekciok) ? mentett.szekciok : []
  return {
    q: typeof mentett.q === 'string' ? mentett.q : '',
    szekciok: ELO_SZEKCIOK.filter((s) => nyersSzekciok.some((m) => ismertSzekcio(m) && m === s)),
  }
}

/** A nézet mentése. Privát módban némán elmarad — a nézet a munkamenetre él. */
export function nezetIr(nezet: GyartasNezet): void {
  try {
    localStorage.setItem(NEZET_KULCS, JSON.stringify(nezet))
  } catch {
    // Letiltott tárhely — az oldal működik, csak nem emlékszik.
  }
}
