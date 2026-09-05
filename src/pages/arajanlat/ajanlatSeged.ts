/**
 * Az ajánlati lap tiszta segédrétege (12. terv 2. feladat, 69–73. döntés).
 *
 * A KÉPLET nincs itt: azt a contracts `calcQuoteRow` / `calcQuoteSheet`-je adja
 * — ugyanaz a mag, amit a „Csaba" munkalap cella-tesztjei mérnek. Itt csak az
 * van, amit a képernyő tesz hozzá:
 *
 *  - a mezők SZÖVEGKÉNT élnek, hogy a félkész bevitel is látszódjon
 *    (`bemenetbolSor` / `sorbolBemenet`),
 *  - előtöltés a terméktörzsből — JAVASLAT, nem kötés (`termekbolSor`),
 *  - a sor saját azonossága (`ujSorId`): a két valós Excel-sor UGYANAZ a
 *    `700-00039` rajzszám, két szerszám-változatban — a rajzszám tehát nem
 *    lehet kulcs.
 *
 * A `szam()` és a `hu()` a `kalkulatorSeged.ts`-ből jön (import, nem másolat):
 * ott már benne van a negatív-őr és a magyar tizedesvessző.
 */
import { quoteRowSchema, type QuoteRow } from '@produktivpro/contracts'
import type { Versioned } from '@/lib/queries'
import { szam } from './kalkulatorSeged'

/**
 * Az ajánlat rekord alakja a felületen — a két JSON-mező DESZERIALIZÁLVA.
 *
 * A generált kontraktus (`Quote`) az `items`-t és a `calc`-ot `z.string()`-nek
 * látja, mert a DB-ben TEXT; a `crudFactory` `jsonFields`-e viszont objektumot
 * ad vissza. Ugyanez a helyzet az `ArakPage` `Arlista` típusánál — a lokális
 * interfész a HELYES alakot mondja ki.
 */
export interface Ajanlat extends Versioned {
  customerName: string
  customerId: string
  /** Szabad szöveges „Hivatkozás" — generált ajánlatszám NINCS (50. döntés). */
  number: string
  notes: string
  /** Minimális rendelési tétel — SZABAD SZÖVEG (a `quotes.moq` oszlop). */
  moq: string
  createdAt: string
  /** `QuoteRow[]`, de egy idegen rekord bármi lehet — a `sorokBol` őrzi. */
  items: unknown
  /** A FAGYASZTOTT fej (`QuoteSheetHead`) — a `parseQuoteHead` olvassa be. */
  calc: unknown
}

/**
 * A tárolt `items` blob → tételsorok, UGYANAZZAL a sémával, amivel a szerver
 * zár. A lista egy IDEGEN (v3-ból örökölt) rekordon is meg kell hogy jelenjen:
 * ott a hiányos sor KIMARAD, nem `NaN`-t visz az összesítőbe.
 */
export function sorokBol(nyers: unknown): QuoteRow[] {
  if (!Array.isArray(nyers)) return []
  return nyers.flatMap((s) => {
    const p = quoteRowSchema.safeParse(s)
    return p.success ? [p.data] : []
  })
}

/**
 * Hány tételt NEM tudott beolvasni a `sorokBol`.
 *
 * A kihagyás magában néma adatvesztés lenne: a lap a MEGMARADT sorokat írja
 * vissza mentéskor, tehát egy beolvashatatlan tétel a következő mentéssel
 * VÉGLEG eltűnne. A szám alapján a lap figyelmeztet ÉS letiltja a mentést.
 */
export function kihagyottSorok(nyers: unknown): number {
  if (!Array.isArray(nyers)) return 0
  return nyers.length - sorokBol(nyers).length
}

/**
 * Egy tételsor a felületen — minden mező SZÖVEG, hogy a félkész bevitel is
 * látszódjon. A kivétel a `boolean` (a szerszám-beépítés kapcsolója): egy
 * pipából nincs „félkész" állapot, szöveggé mosva viszont a `'false'` igazzá
 * válna a következő betöltéskor.
 */
export type SorBemenet = {
  [K in keyof QuoteRow]: QuoteRow[K] extends boolean ? boolean : string
}

/**
 * A számmá alakítandó mezők. Explicit lista, mert a `bemenetbolSor` a bizalmi
 * határ kliens-oldali fele: egy elgépelt kulcs itt némán `NaN`-t adna a
 * mentésbe, amit a szerver 400-zal ver vissza — a felhasználó pedig nem tudná,
 * melyik mező a hibás.
 */
const SZAM_MEZOK = [
  'cavityCount',
  'weightG',
  'cycleTimeS',
  'yearlyQty',
  'postProcessEur',
  'coatingEur',
  'toolBlockEur',
  'toolMachiningEur',
  'toolSlideEur',
  'toolHotRunnerEur',
  'toolTrialEur',
  'toolAmortQty',
] as const satisfies ReadonlyArray<keyof QuoteRow>

export const URES_SOR: SorBemenet = {
  id: '',
  partNumber: '',
  name: '',
  material: '',
  toolSizeNote: '',
  note: '',
  cavityCount: '',
  weightG: '',
  cycleTimeS: '',
  yearlyQty: '',
  machineName: '',
  postProcessEur: '',
  coatingEur: '',
  toolBlockEur: '',
  toolMachiningEur: '',
  toolSlideEur: '',
  toolHotRunnerEur: '',
  toolTrialEur: '',
  // A mai viselkedés az alapértelmezés: a szerszám KÜLÖN tétel (75. döntés).
  toolInPiecePrice: false,
  toolAmortQty: '',
}

/** Új sor-azonosító. A `crypto.randomUUID` régi böngészőkön hiányozhat. */
export function ujSorId(): string {
  const c = globalThis.crypto as Crypto | undefined
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `s-${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`
}

/**
 * Mezők → mentendő sor. Az üres mező 0 (nem `NaN`): a félkész sor is menthető,
 * a számolt cellák pedig a hiányos-sor ágon kötőjelet mutatnak. A negatívot a
 * `szam()` közös őre vágja 0-ra — a szerver amúgy is elutasítaná.
 */
export function bemenetbolSor(b: SorBemenet): QuoteRow {
  const sor = {
    id: b.id === '' ? ujSorId() : b.id,
    partNumber: b.partNumber,
    name: b.name,
    material: b.material,
    toolSizeNote: b.toolSizeNote,
    note: b.note,
    machineName: b.machineName,
    toolInPiecePrice: b.toolInPiecePrice,
  } as QuoteRow
  for (const mezo of SZAM_MEZOK) sor[mezo] = szam(b[mezo])
  return sor
}

/**
 * Mentett sor → mezők. A NULLA üresen jön vissza: a `0` a „még nem írtam be"
 * állapot, és kiírva a mező kitöltöttnek látszana.
 */
export function sorbolBemenet(sor: QuoteRow): SorBemenet {
  const b: SorBemenet = {
    ...URES_SOR,
    id: sor.id,
    partNumber: sor.partNumber,
    name: sor.name,
    material: sor.material,
    toolSizeNote: sor.toolSizeNote,
    note: sor.note,
    machineName: sor.machineName,
    toolInPiecePrice: sor.toolInPiecePrice,
  }
  for (const mezo of SZAM_MEZOK) b[mezo] = sor[mezo] === 0 ? '' : String(sor[mezo])
  return b
}

/** A terméktörzs mezői, amiket az előtöltés használ (`products` sor). */
export interface TermekElotoltes {
  drawingNumber: string
  productName: string
  nestCount: number | null
  weightPerPiece: number | null
  cycleTime: number | null
  material: string
}

/** Szám vagy `null` → mező-szöveg. A hiányzó adat ÜRES marad, nem 0. */
function opcionalis(ertek: number | null | undefined): string {
  return typeof ertek === 'number' && Number.isFinite(ertek) ? String(ertek) : ''
}

/**
 * Előtöltés a terméktörzsből — JAVASLAT, nem kötés.
 *
 * A 102 termékből 77-ben (75%) van fészek + súly + ciklusidő + anyag EGYÜTT; a
 * maradék 25-nél a hiányzó mező ÜRESEN marad. Egy „automatikusnak látszó, de
 * 0-t író" mező rosszabb, mint a nyíltan üres: a 0 fészekszám néma hazug árat
 * adna.
 *
 * A kézzel írt árakat (utómunka, bevonat) és a szerszám-bontást NEM érinti —
 * azok soha nem jönnek a törzsből.
 */
export function termekbolSor(alap: SorBemenet, termek: TermekElotoltes): SorBemenet {
  return {
    ...alap,
    partNumber: termek.drawingNumber,
    name: termek.productName,
    material: termek.material,
    cavityCount: opcionalis(termek.nestCount),
    weightG: opcionalis(termek.weightPerPiece),
    cycleTimeS: opcionalis(termek.cycleTime),
  }
}

/**
 * Haszonkulcs: a mezőben KIÍRT százalék és a TÁROLT kulcs ugyanaz a szám.
 *
 * A kettőt külön kerekíteni pénzügyi képernyőn hazugság: a 4.28.0 a kiírást
 * egy tizedesre kerekítette, a tárolt értéket nem — 12,34% beírására a lap
 * „12,3%"-ot állított, miközben 1,1234-gyel árazott. Ezért a két irány EGY
 * helyen, UGYANARRA a századszázalékos rácsra kerekít: a lebegőpontos zaj
 * (0,15 × 100 = 15,000000000000002) eltűnik, a beírt század viszont megmarad.
 *
 * Egy MÁR MENTETT, finomabb kulcsot ez nem ír át — csak igazat mond róla.
 */
export function szazalekbolKulcs(szazalek: number): number {
  if (!Number.isFinite(szazalek) || szazalek <= 0) return 0
  return Math.round(szazalek * 100) / 10000
}

/** A tárolt kulcs → a mezőbe kiírt százalék (a `szazalekbolKulcs` párja). */
export function kulcsbolSzazalek(kulcs: number): number {
  if (!Number.isFinite(kulcs) || kulcs <= 0) return 0
  return Math.round(kulcs * 10000) / 100
}
