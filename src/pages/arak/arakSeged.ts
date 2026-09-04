/**
 * Az Árak képernyő tiszta segédrétege (11. terv 2. feladat, 67–68. döntés).
 *
 * A KÉPLET nincs itt: azt a `calcPriceListItem` adja a contractsból — ugyanaz
 * a mag, amit a szerver (`/price-lists/rows`, `/price-lists/order-prices`) és
 * az ETL futtat. Itt csak az van, amit a képernyő tesz hozzá: szűrés,
 * a beírt anyagárral való ÉLŐ újraszámolás, a beviteli mező érvényessége és a
 * korrekció iránya.
 *
 * Miért számol a kliens egyáltalán: a felhasználó a mezőbe gépel, és MINDEN
 * sornak azonnal mozdulnia kell — mentés és szerver-kör nélkül. A mentett
 * érték utáni „igazi" számot a szerver adja vissza az SSE-invalidálás után,
 * tehát a két oldal nem tud tartósan elcsúszni.
 */
import { calcPriceListItem } from '@produktivpro/contracts'

/** Egy sor a `GET /price-lists/rows` `rows` tömbjéből. */
export interface ArakSor {
  listId: string
  /** A tétel HELYE a tárolt `items` tömbben — a törlés egyetlen pontos kulcsa. */
  sorszam: number
  customer: string
  partNumber: string
  name: string
  weightG: number | null
  basePricePer100Eur: number | null
  lotSize: string | number | null
  /** true = a megnevezés és a súly ÉLŐBEN a terméktörzsből jön. */
  linked: boolean
  productId: string | null
  burnRate: number
  mpbEurPerKg: number
  /** Az árlistán TÁROLT anyagár — a beírt érték ezt írja felül élőben. */
  currentMpEurPerKg: number
  /** Azonos cikkszám, eltérő megnevezés/ár — gép nem dönti el (68. döntés). */
  duplikatumJelolt: boolean
  /** Cikkszám nélküli sor: rendeléshez SOHA nem párosítható. */
  parositatlan: boolean
  /** Névre egyező, cikkszámos ikertestvér — hogy a törlés ne néma adatvesztés legyen. */
  ikerPartNumber: string | null
}

/** Egy árlista összefoglalója a `GET /price-lists/rows` `lists` tömbjéből. */
export interface ArakLista {
  id: string
  customerName: string
  burnRate: number
  mpbEurPerKg: number
  currentMpEurPerKg: number
  /** A PATCH verziófejlécéhez — enélkül a kliens nem tud anyagárat menteni. */
  updatedAt: string
  tetelDb: number
  utolsoMp: { label: string; mp: number; setAt: string } | null
}

export interface ArakValasz {
  rows: ArakSor[]
  lists: ArakLista[]
}

/* ------------------------------------------------------------------ *
 * Szűrés — ékezet-érzéketlen (a `keszletSeged` `kulcs`-mintája)
 * ------------------------------------------------------------------ */

function kulcs(nyers: string): string {
  return nyers
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export interface ArakSzuro {
  /** Árlista-AZONOSÍTÓ (`''` = mind). Nem a vevőnév: az nem egyedi. */
  lista: string
  szoveg: string
}

/** Cikkszám / megnevezés / vevő bármelyikére illeszkedő sorok. */
export function szurtSorok(sorok: readonly ArakSor[], szuro: ArakSzuro): ArakSor[] {
  const szo = kulcs(szuro.szoveg)
  return sorok.filter(
    (s) =>
      (szuro.lista === '' || s.listId === szuro.lista) &&
      (szo === '' ||
        [s.partNumber, s.name, s.customer].some((mezo) => kulcs(mezo).includes(szo))),
  )
}

/* ------------------------------------------------------------------ *
 * Élő újraszámolás
 * ------------------------------------------------------------------ */

/** Egy sor a kiszámolt árakkal. A `null` = NEM SZÁMOLHATÓ (nem nulla). */
export interface SzamoltArSor extends ArakSor {
  /** A számításban ténylegesen használt anyagár (a beírt, ha van). */
  hasznaltMp: number
  korrekcioPer100: number | null
  currentPer100: number | null
  currentPerPiece: number | null
  /** Munkadíj = anyagár nélküli ár (a képlet MP = 0-val). */
  laborPer100: number | null
}

/**
 * A sorok újraszámolva. A `beirtMp` árlistánként felülírja a TÁROLT anyagárat —
 * ez az, ami gépelés közben, mentés nélkül átvezet minden soron.
 *
 * Súly vagy alapár nélkül nincs szám: a `null` őszintébb, mint egy 0 €-s ár.
 */
export function arSorok(
  sorok: readonly ArakSor[],
  beirtMp: Readonly<Record<string, number>>,
): SzamoltArSor[] {
  return sorok.map((sor) => {
    const hasznaltMp = beirtMp[sor.listId] ?? sor.currentMpEurPerKg
    const { weightG, basePricePer100Eur } = sor
    if (weightG === null || basePricePer100Eur === null) {
      return {
        ...sor,
        hasznaltMp,
        korrekcioPer100: null,
        currentPer100: null,
        currentPerPiece: null,
        laborPer100: null,
      }
    }
    const params = { burnRate: sor.burnRate, mpbEurPerKg: sor.mpbEurPerKg }
    const item = { weightG, basePricePer100Eur }
    const most = calcPriceListItem(item, { ...params, currentMpEurPerKg: hasznaltMp })
    return {
      ...sor,
      hasznaltMp,
      korrekcioPer100: most.correctionPer100Eur,
      currentPer100: most.currentPricePer100Eur,
      currentPerPiece: most.currentPricePerPieceEur,
      // A munkadíj a tárolt ÉS a beírt anyagártól is független — a képlet
      // MP = 0-val fut. Ezt a mag tesztje invariánsként őrzi.
      laborPer100: calcPriceListItem(item, { ...params, currentMpEurPerKg: 0 })
        .currentPricePer100Eur,
    }
  })
}

/* ------------------------------------------------------------------ *
 * A beviteli mező őre
 * ------------------------------------------------------------------ */

/**
 * A beírt anyagár száma, vagy `null`.
 *
 * A magyar tizedesvessző ELFOGADOTT: a felhasználó a numpad vesszőjét üti, és
 * egy „3,57" nem lehet néma NaN egy pénzügyi mezőben.
 */
export function mpSzam(nyers: string): number | null {
  const trimmelt = nyers.trim().replace(',', '.')
  if (trimmelt === '') return null
  const szam = Number(trimmelt)
  return Number.isFinite(szam) ? szam : null
}

/**
 * Menthető-e a mező tartalma. Üres, betűs és negatív érték NEM ír — a mentés
 * elmarad, a mező pirosat mutat.
 *
 * A NULLA érvényes: „anyagár nélküli ár" legitim beállítás (a munkadíj-képlet
 * pontosan ez).
 */
export function mpErvenyes(nyers: string): boolean {
  const szam = mpSzam(nyers)
  return szam !== null && szam >= 0
}

/** A korrekció iránya a jelöléshez: drágult / olcsóbb / semleges. */
export function korrekcioIrany(korrekcio: number | null): 'warn' | 'ok' | 'semleges' {
  if (korrekcio === null || korrekcio === 0) return 'semleges'
  return korrekcio > 0 ? 'warn' : 'ok'
}

/* ------------------------------------------------------------------ *
 * Megjelenítés
 * ------------------------------------------------------------------ */

/** `null` → kötőjel; egyébként magyar szám, megadott tizedessel. */
export function euro(ertek: number | null | undefined, tizedes: number): string {
  if (ertek === null || ertek === undefined || !Number.isFinite(ertek)) return '—'
  return ertek.toLocaleString('hu-HU', {
    minimumFractionDigits: tizedes,
    maximumFractionDigits: tizedes,
  })
}

/* ------------------------------------------------------------------ *
 * A nézet megjegyzése eszközönként (52. döntés)
 * ------------------------------------------------------------------ */

const NEZET_KULCS = 'pp-arak-nezet'

export const ALAP_SZURO: ArakSzuro = { lista: '', szoveg: '' }

/** A mentett szűrő, vagy az alapértelmezett. Privát módban az alapértelmezett. */
export function nezetOlvas(): ArakSzuro {
  try {
    const tarolt = localStorage.getItem(NEZET_KULCS)
    if (tarolt === null) return ALAP_SZURO
    const nyers = JSON.parse(tarolt) as Record<string, unknown>
    return {
      lista: typeof nyers.lista === 'string' ? nyers.lista : '',
      szoveg: typeof nyers.szoveg === 'string' ? nyers.szoveg : '',
    }
  } catch {
    // Privát mód, letiltott tárhely vagy sérült JSON — az oldal ettől MŰKÖDIK.
    return ALAP_SZURO
  }
}

/** A szűrő mentése. Privát módban némán elmarad. */
export function nezetIr(szuro: ArakSzuro): void {
  try {
    localStorage.setItem(NEZET_KULCS, JSON.stringify(szuro))
  } catch {
    // Nem tudjuk elmenteni; a felület pontosan úgy működik.
  }
}
