/**
 * Az Etikett-áttekintő tiszta része (10. terv 6. feladat, v3 11.2.1).
 *
 * A szerver (`GET /api/v1/labels/overview`) MINDEN rendelést visszaad; a szűrés
 * innen kliens-oldali — a halmaz kicsi (32 valós rendelés), és a képernyő
 * amúgy is egyetlen lekérdezésből él.
 *
 * A négy doksi-oszlop KÉT külön természetű: az Etikett/Raklap KÉZI pipa
 * (`orders.label_done_at` / `pallet_label_done_at` — a PATCH írja), az SZL/CMR
 * viszont SZÁRMAZTATOTT jelző (a jegy létéből, `delivery_notes`). Ezért csak az
 * első kettő kattintható.
 *
 * Az állapot/év/kereső-szűrők a Rendelések képernyő segédjét ÚJRAHASZNÁLJÁK
 * (`rendelesSeged.ts`) — nincs második állapot-lista és második dátum-formázó.
 */
import { VEG_ALLAPOTOK, datumMegjelenit, isoDatum, type RendelesAllapot } from '../rendelesSeged'

/** Egy sor a `GET /labels/overview` válaszából. */
export interface EtikettSor {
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
  /** Kézi pipa — üres sztring = nincs kész. */
  labelDoneAt: string
  palletLabelDoneAt: string
  /** A pipa-PATCH verzió-fejlécéhez. */
  updatedAt: string
  /** SZÁRMAZTATOTT: van-e szállítólevél-jegy a rendelésre. */
  szl: boolean
  cmr: boolean
}

export interface EtikettNezet {
  q: string
  allapotok: RendelesAllapot[]
  /** `YYYY` vagy üres („Minden év"). */
  ev: string
  /**
   * „Kiszállítva/Számlázva elrejtése" — alapból BE (a műhelyt a nyitott munka
   * érdekli). Az élő adatban a 17 jegyes rendelés MIND Számlázva, tehát ezt
   * kikapcsolva látszanak a származtatott SZL/CMR jelzők.
   */
  keszElrejt: boolean
}

export const ALAP_ETIKETT_NEZET: EtikettNezet = {
  q: '',
  allapotok: [],
  ev: '',
  keszElrejt: true,
}

/**
 * A doksi-pipa állapota egy időbélyegből.
 *
 * A mező `NOT NULL DEFAULT ''`, tehát az „üres = nincs kész" a séma szabálya,
 * nem heurisztika. A felirat magyar dátum — az időpont-részt szándékosan
 * elhagyjuk (a `datumMegjelenit` zóna-mentes sztring-művelet).
 */
export function pipaAllapot(ertek: string | null | undefined): {
  kesz: boolean
  cimke: string
} {
  const kesz = typeof ertek === 'string' && ertek.trim() !== ''
  return { kesz, cimke: kesz ? datumMegjelenit(ertek) : '' }
}

/**
 * A kliens-oldali szűrés.
 *
 * SZABÁLY: a kifejezett állapot-választás FELÜLÍRJA az elrejtés-kapcsolót —
 * különben aki rákattint a Kiszállítva-ra, üres táblát kapna, és nem értené,
 * miért.
 */
export function szurtSorok(
  sorok: readonly EtikettSor[],
  nezet: EtikettNezet,
): EtikettSor[] {
  const keresett = nezet.q.trim().toLowerCase()
  const allapotSzuro = new Set<string>(nezet.allapotok)
  return sorok.filter((sor) => {
    if (allapotSzuro.size > 0) {
      if (!allapotSzuro.has(sor.status)) return false
    } else if (nezet.keszElrejt && (VEG_ALLAPOTOK as readonly string[]).includes(sor.status)) {
      return false
    }
    if (nezet.ev !== '' && isoDatum(sor.requiredDate).slice(0, 4) !== nezet.ev) return false
    if (keresett === '') return true
    return [
      sor.orderNumber,
      sor.ownOrderNumber,
      sor.customerName,
      sor.productName,
      sor.designation,
    ].some((mezo) => mezo.toLowerCase().includes(keresett))
  })
}
