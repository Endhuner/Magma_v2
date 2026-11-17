/**
 * A /szallitas tiszta segédrétege (10. terv 4. feladat) — szűrés, statisztika,
 * örökölt-jelző, túligénylés-figyelmeztetés és a nézet-megjegyzés (52. döntés
 * mintája, a `rendelesSeged` / `keszletSeged` precedense).
 */
import { packagingForShipment } from '@produktivpro/contracts'
import { hatralek } from '../rendelesSeged'

/* ------------------------------------------------------------------ *
 * Szűrés
 * ------------------------------------------------------------------ */

/** A `GET /delivery-notes` sorának a szűréshez kellő szelete. */
export interface SzurhetoJegy {
  type: string
  sequenceNumber: string
  customer: string
  fileName: string
  issueDate: string | null
  createdAt: string
}

export type JegyTipusSzuro = 'mind' | 'delivery' | 'cmr'

export interface SzallitasSzuro {
  tipus?: JegyTipusSzuro
  /** Szabadszöveg: sorszám / vevő / fájlnév. */
  szoveg?: string
  /** Zárt dátum-intervallum (`YYYY-MM-DD`), üres = nincs határ. */
  tol?: string
  ig?: string
}

/** Ékezet-érzéketlen kulcs (a `keszletSeged` keresőjének idiómája). */
function kulcs(nyers: string): string {
  return nyers
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
}

/**
 * A jegy napja: a kiállítás dátuma, vagy — 9 örökölt jegyen üres — a
 * létrehozás napja. A szűrő és az „e havi" statisztika közös alapja.
 */
export function jegyDatum(jegy: Pick<SzurhetoJegy, 'issueDate' | 'createdAt'>): string {
  const issue = jegy.issueDate ?? ''
  return issue !== '' ? issue : jegy.createdAt.slice(0, 10)
}

export function szurtJegyek<T extends SzurhetoJegy>(
  jegyek: readonly T[],
  szuro: SzallitasSzuro,
): T[] {
  const tu = kulcs(szuro.szoveg ?? '')
  return jegyek.filter((j) => {
    if (szuro.tipus !== undefined && szuro.tipus !== 'mind' && j.type !== szuro.tipus) return false
    const nap = jegyDatum(j)
    if (szuro.tol !== undefined && szuro.tol !== '' && nap < szuro.tol) return false
    if (szuro.ig !== undefined && szuro.ig !== '' && nap > szuro.ig) return false
    if (tu !== '') {
      const talalat = [j.sequenceNumber, j.customer, j.fileName].some((mezo) =>
        kulcs(mezo).includes(tu),
      )
      if (!talalat) return false
    }
    return true
  })
}

/* ------------------------------------------------------------------ *
 * Statisztika — a SZŰRT halmazra (a kártya-felirat mondja is ki)
 * ------------------------------------------------------------------ */

export interface SzallitasStatisztika {
  ossz: number
  szl: number
  cmr: number
  /** A megadott hónapban (`YYYY-MM`) kelt jegyek darabszáma. */
  eHavi: number
}

export function statisztika(
  jegyek: readonly SzurhetoJegy[],
  honap: string,
): SzallitasStatisztika {
  let szl = 0
  let cmr = 0
  let eHavi = 0
  for (const j of jegyek) {
    if (j.type === 'cmr') cmr += 1
    else szl += 1
    if (jegyDatum(j).startsWith(honap)) eHavi += 1
  }
  return { ossz: jegyek.length, szl, cmr, eHavi }
}

/* ------------------------------------------------------------------ *
 * Örökölt jegy — pillanatkép nélkül (30 migrált jegy)
 * ------------------------------------------------------------------ */

/**
 * Pillanatkép nélküli (v3-ból örökölt) jegy: nyomtatása a MAI törzsből és
 * sablonból megy — ezt a lista badge-tooltipje mondja ki.
 *
 * A sorszám-feltétel a friss v4-jegyet védi: annak az ELSŐ nyomtatásig
 * szintén nincs pillanatképe (a pecsét írja, `sequenceStamp.ts`), de nem
 * örökölt — sorszáma viszont csak az örökölt (v3-ban már kinyomtatott)
 * jegynek van pillanatkép nélkül.
 */
export function orokolt(jegy: { customerSnapshotAt: string; sequenceNumber: string }): boolean {
  return jegy.customerSnapshotAt === '' && jegy.sequenceNumber !== ''
}

/* ------------------------------------------------------------------ *
 * Túligénylés — figyelmeztet, de enged (7.4 spec-szabály)
 * ------------------------------------------------------------------ */

/**
 * Kért > hátralék → figyelmeztetés-szöveg; különben `null`. A mentést NEM
 * tiltja — a levonást a szerver nettó-plafonja úgyis védi.
 */
export function tuligenyles(kert: number, hatralek: number): string | null {
  if (kert <= hatralek) return null
  return `A kért ${kert} db túllépi a ${hatralek} db hátralékot — a rendszer engedi, a készlet-levonást a rendelt mennyiség plafonja védi.`
}

/* ------------------------------------------------------------------ *
 * Sorszám-felirat (50. döntés: a pecsét az első nyomtatásé)
 * ------------------------------------------------------------------ */

export const NINCS_SORSZAM = '(nincs sorszám — az első nyomtatás adja)'

export function sorszamFelirat(sequenceNumber: string): string {
  return sequenceNumber !== '' ? sequenceNumber : NINCS_SORSZAM
}

/* ------------------------------------------------------------------ *
 * Dátum-gyorsgombok
 * ------------------------------------------------------------------ */

export type DatumGyors = 'mind' | 'ma' | '7nap' | '30nap' | 'egyeni'

/**
 * A gyorsgomb zárt tartománya a mai naphoz képest. Sztring-alapú dátum-matek
 * `Date`-tel, de UTC-délben — a dátum-only érték így nem csúszik át másik
 * napra semmilyen időzónában (a `rendelesSeged.datumMegjelenit` óvatossága).
 */
export function gyorsTartomany(gyors: DatumGyors, ma: string): { tol: string; ig: string } {
  if (gyors === 'mind' || gyors === 'egyeni') return { tol: '', ig: '' }
  const napok = gyors === 'ma' ? 0 : gyors === '7nap' ? 6 : 29
  const d = new Date(`${ma}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - napok)
  return { tol: d.toISOString().slice(0, 10), ig: ma }
}

/* ------------------------------------------------------------------ *
 * Nézet-megjegyzés (52. döntés)
 * ------------------------------------------------------------------ */

const NEZET_KULCS = 'pp-szallitas-nezet'

export interface SzallitasNezet {
  szoveg: string
  tipus: JegyTipusSzuro
  gyors: DatumGyors
  /** Egyéni tartomány — csak `gyors === 'egyeni'` mellett érdekes. */
  tol: string
  ig: string
}

export const ALAP_NEZET: SzallitasNezet = { szoveg: '', tipus: 'mind', gyors: 'mind', tol: '', ig: '' }

function ervenyes<T extends string>(ertek: unknown, keszlet: readonly T[], alap: T): T {
  return typeof ertek === 'string' && (keszlet as readonly string[]).includes(ertek)
    ? (ertek as T)
    : alap
}

function isoVagyUres(ertek: unknown): string {
  return typeof ertek === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ertek) ? ertek : ''
}

/** A mentett nézet, vagy az alapnézet — mezőnként ellenőrizve. */
export function nezetOlvas(): SzallitasNezet {
  let nyers: unknown
  try {
    const tarolt = localStorage.getItem(NEZET_KULCS)
    if (tarolt === null) return ALAP_NEZET
    nyers = JSON.parse(tarolt)
  } catch {
    return ALAP_NEZET
  }
  if (nyers === null || typeof nyers !== 'object') return ALAP_NEZET
  const m = nyers as Record<string, unknown>
  return {
    szoveg: typeof m.szoveg === 'string' ? m.szoveg : '',
    tipus: ervenyes(m.tipus, ['mind', 'delivery', 'cmr'] as const, 'mind'),
    gyors: ervenyes(m.gyors, ['mind', 'ma', '7nap', '30nap', 'egyeni'] as const, 'mind'),
    tol: isoVagyUres(m.tol),
    ig: isoVagyUres(m.ig),
  }
}

/** A nézet mentése. Privát módban némán elmarad. */
export function nezetIr(nezet: SzallitasNezet): void {
  try {
    localStorage.setItem(NEZET_KULCS, JSON.stringify(nezet))
  } catch {
    // Nem tudjuk elmenteni; a felület ettől még működik.
  }
}

/* ------------------------------------------------------------------ *
 * Csomagolás-előtöltés (illesztési javítás — lánc-2)
 * ------------------------------------------------------------------ */

/** A rendelés-sor csomagolás-szelete az előtöltéshez. */
export interface CsomagolasRendeles {
  amountPc: number
  boxesCount: number | null
  palletsCount: number | null
  grossWeightKg: number | null
  piecesPerBox: number | null
}

/**
 * A doboz/raklap/súly mezők előtöltése a MOST szállított darabszámhoz.
 *
 * A dialógus a szállított db-ot a HÁTRALÉKRA töltötte elő (tehát
 * részmennyiségre), a doboz/raklap/súly mezőket viszont változatlanul a
 * rendelés TELJES értékeivel — aki csak rábólintott, 200 db-ot küldött ki „10
 * dobozban, 2 raklapon, 230 kg-mal". A számítás ugyanaz a szerződés-magban élő
 * függvény, amit a szerver is futtat (`packagingForShipment`), tehát a papír és
 * az űrlap nem tud szétcsúszni.
 */
export function csomagolasElotoltes(
  rendeles: CsomagolasRendeles,
  qtyPc: number,
): { boxes: string; pallets: string; suly: string } {
  const csomag = packagingForShipment(rendeles, qtyPc)
  return {
    boxes: rendeles.boxesCount === null ? '' : String(csomag.boxes),
    pallets: rendeles.palletsCount === null ? '' : String(csomag.pallets),
    suly: rendeles.grossWeightKg === null ? '' : String(csomag.grossWeightKg),
  }
}

/* ------------------------------------------------------------------ *
 * Rendelés-kijelölés sorrendje (Új szállítólevél / CMR)
 * ------------------------------------------------------------------ */

/**
 * A KÉSZ rendelések előre, a többi a kapott sorrendben.
 *
 * A tulajdonos kérése: „a zöldek legyenek elől hogy azokat ki lehessen
 * könnyen választani". A „zöld" a `Kész` állapot (`tokens.css`: #37703f), és
 * ez üzletileg is a helyes sorrend: a Kész az, amit TÉNYLEGESEN ki lehet
 * szállítani — a Gyártásban / Felvéve / Szünetel csak kivételként kerül jegyre.
 *
 * STABIL, EGYKULCSOS rendezés. A szerver `orderNumber` szerint adja a listát,
 * a JS `sort` pedig stabil — tehát a Kész-csoporton BELÜL és a maradékon belül
 * is megmarad a rendelésszám szerinti sorrend. A maradék három állapot közt
 * SZÁNDÉKOSAN nem gyártunk rangsort: a kérés a zöldekről szólt, és egy
 * kitalált hierarchia csak félrevezetne.
 *
 * Nem helyben rendez: a hívó `useMemo`-ja a szerver-gyorsítótár tömbjét kapja,
 * amit mutálni nem szabad.
 */
export function keszElore<T extends { status: string }>(sorok: readonly T[]): T[] {
  return [...sorok].sort((a, b) => Number(b.status === 'Kész') - Number(a.status === 'Kész'))
}

/**
 * Mit írjunk az Új jegy listájának „Hátralék" cellájába.
 *
 * A tulajdonos szava (2026-11-10): „A Hátralék nem tudom mit takar, de a
 * rendelt mennyiségnek ott kellene lennie előtte hogy lássuk. A hátralék csak
 * akkor lehet ha már részszállítást csináltunk."
 *
 * Igaza van: szállítás ELŐTT a hátralék számszerűleg a TELJES rendelt
 * mennyiség — vagyis ugyanaz a szám, ami mellette a Rendelt oszlopban áll.
 * Kétszer kiírva ez nem információ, hanem zaj: az olvasó azt hiszi, két külön
 * dologról van szó, és épp ezért nem tudja, mit takar. Ilyenkor kötőjel áll
 * ott, és a szám csak akkor jelenik meg, amikor MOND is valamit.
 *
 * A NULLA viszont kiíródik: az nem „még nem szállítottunk", hanem „ez a
 * rendelés már teljesen ki van szállítva" — valódi információ.
 *
 * Az ELŐTÖLTÉST ez nem érinti: a kijelöléskor felkínált mennyiség továbbra is
 * a `hatralek()`, tehát szállítás előtt a teljes rendelt darabszám.
 */
export function hatralekCella(amountPc: number, szallitott: number): string {
  return szallitott > 0 ? String(hatralek(amountPc, szallitott)) : '—'
}

/**
 * Az ÚJ jegy „szállított db" előtöltése: a hátralék, NULLÁNÁL a teljes rendelt
 * mennyiség.
 *
 * A már teljesen kiszállított rendelésre kiállított MÁSODIK szállítólevél eddig
 * `0` db-ot fagyasztott be a pillanatképébe (`shipped_quantities`), és a papírra
 * `0` nyomtatódott a mennyiség helyére — a `??` a szerveren nem esik vissza egy
 * nullára (`apps/api/src/lib/templateRender.ts`). A „polc nem mozdult"
 * figyelmeztetés közben hallgatott, mert az `shipNow > 0` feltételre épül
 * (`apps/api/src/lib/deliveryService.ts`).
 *
 * Nulla RENDELT mennyiségnél marad a 0 — ott nincs mit felülírni.
 */
export function jegyElotoltesDb(amountPc: number, szallitott: number): number {
  return hatralek(amountPc, szallitott) || amountPc
}
