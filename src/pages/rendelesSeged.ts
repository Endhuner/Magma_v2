/**
 * A Rendelések képernyő tiszta segédrétege — minden, ami hálózat és React
 * nélkül tesztelhető (7. terv 4. feladat, 1. lépés).
 *
 * Három dolgot tart egy helyen:
 *
 *  1. **Az állapot-készlet és a sorrendje** (53. döntés). A hat érték a
 *     `schema.ts` `ORDER_STATUSES`-éből származik, de ITT MÁSOLAT: a generált
 *     `@produktivpro/contracts` a tábla-sémákat adja, az értékkészlet-
 *     konstansokat nem (a `packages/contracts/src/generated/schema.ts`-ben
 *     egyetlen státusz-literál sincs), a `apps/api/src/db/schema.ts`-t pedig a
 *     kliens nem importálhatja (better-sqlite3-at húzna a bundlebe). Ugyanaz a
 *     megoldás, amit a `ValtozasnaploPage` alkalmaz. A DB-oldali `check` és a
 *     szerver Zod-sémája a valódi őr — ez a lista csak a felület sorrendje.
 *
 *  2. **A lista-nézet megjegyzése eszközönként** (52. döntés). localStorage, a
 *     `density.ts` try/catch-idiómájával: privát módban vagy letiltott tárhely
 *     mellett az olvasás az alapnézetet adja, az írás némán elmarad — az oldal
 *     ettől MŰKÖDIK, csak nem emlékszik.
 *
 *  3. **Dátum-nyelvjárás.** A valós adatban a rendelés-dátumok két alakban
 *     állnak (`2026-05-26` és `2026/07/03`); a 0004 migráció egységesíti őket,
 *     de az olvasó oldal maradjon elnézőbb a szabálynál — egy régi mentésből
 *     visszaállított sor ne ürítse ki a dátum-mezőt.
 */

/* ------------------------------------------------------------------ *
 * Állapotok (53. döntés)
 * ------------------------------------------------------------------ */

/** A hat rendelés-állapot MUNKAFOLYAMAT szerinti sorrendben. */
export const RENDELES_ALLAPOTOK = [
  'Felvéve',
  'Gyártásban',
  'Kész',
  'Kiszállítva',
  'Számlázva',
  'Szünetel',
] as const

export type RendelesAllapot = (typeof RENDELES_ALLAPOTOK)[number]

/** Lezárt (végállapotú) rendelés — a 32-ből 22 ilyen, ezért nem alapnézet. */
export const VEG_ALLAPOTOK: readonly RendelesAllapot[] = ['Kiszállítva', 'Számlázva']

/** Az alapnézet állapotai: minden, ami még dolgozik (52. döntés). */
export const AKTIV_ALLAPOTOK: readonly RendelesAllapot[] = RENDELES_ALLAPOTOK.filter(
  (allapot) => !VEG_ALLAPOTOK.includes(allapot),
)

function ismertAllapot(ertek: unknown): ertek is RendelesAllapot {
  return typeof ertek === 'string' && (RENDELES_ALLAPOTOK as readonly string[]).includes(ertek)
}

/**
 * A kiválasztott állapotok kanonikus sorrendben, ismétlés és ismeretlen érték
 * nélkül.
 *
 * Nem kozmetika: ebből lesz a `?status=a,b,c` és vele a TanStack Query
 * kulcsa. Enélkül ugyanaz a szűrés két külön gyorsítótár-bejegyzést kapna
 * attól függően, milyen sorrendben kattintott a felhasználó.
 */
export function allapotokRendezve(valasztott: readonly unknown[]): RendelesAllapot[] {
  const halmaz = new Set(valasztott.filter(ismertAllapot))
  return RENDELES_ALLAPOTOK.filter((allapot) => halmaz.has(allapot))
}

/* ------------------------------------------------------------------ *
 * Dátum
 * ------------------------------------------------------------------ */

/**
 * Rendelés-dátum → `YYYY-MM-DD` (az `<input type="date">` egyetlen elfogadott
 * alakja). A `2026/07/03` nyelvjárást is átveszi; ami nem tíz karakteres
 * dátum, arra üres — a mező inkább legyen üres, mint hibás.
 */
export function isoDatum(nyers: string | null | undefined): string {
  if (!nyers) return ''
  const iso = nyers.slice(0, 10).replaceAll('/', '-')
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : ''
}

/**
 * Rendelés-dátum → `2026. 07. 03.` (magyar, listába). Üres vagy értelmezhetetlen
 * érték → `—`.
 *
 * ponytail: szándékosan sztring-művelet, nem `Intl` + `new Date` — a dátum-only
 * érték `Date`-en át UTC-éjfél lesz, és negatív időzóna-eltolásnál egy nappal
 * visszacsúszna. Itt nincs időpont, tehát nincs is mit zónázni.
 */
export function datumMegjelenit(nyers: string | null | undefined): string {
  const iso = isoDatum(nyers)
  return iso === '' ? '—' : `${iso.slice(0, 4)}. ${iso.slice(5, 7)}. ${iso.slice(8, 10)}.`
}

/* ------------------------------------------------------------------ *
 * Hátralék
 * ------------------------------------------------------------------ */

/**
 * Hátralék = rendelt − szállított, sosem negatív (a túlszállítás nem tartozás).
 *
 * A szállított forrása a `GET /delivery-notes/shipped-summary` (59. döntés):
 * rendelésenkénti VALÓS összeg a jegyek `shipped_quantities`-éből — örökölt,
 * mennyiség nélküli jegy = teljes szállítás, a CMR kimarad (a kísérő SZL viszi
 * a mennyiséget). Az elavult `orders.delivery_note` héj-mező nem forrás többé.
 */
export function hatralek(rendelt: number, szallitott: number): number {
  return Math.max(0, rendelt - szallitott)
}

/* ------------------------------------------------------------------ *
 * Termék-felirat
 * ------------------------------------------------------------------ */

/**
 * A termék-felirata — ELŐSZÖR A RAJZSZÁM.
 *
 * A tulajdonos kimondott szabálya: „a rajzszámot kell mindenhova beírni nem a
 * megnevezést. Ha nincsen rajzszám akkor lehet a megnevezés." A v3 ugyanezt
 * csinálta: `const ident = p.drawingNumber || p.productName`
 * (`magma_folyamat`, `src/App.tsx`), sőt a rendelés `productName` mezőjébe is
 * a RAJZSZÁM került (`orderPatch.productName = after.drawingNumber`).
 *
 * A sorrend korábban fordított volt (név, majd rajzszám) — azt a 102 valós
 * termékből 14 ÜRES `productName`-je indokolta, hogy ne legyen üres sor a
 * legördülőben. Az a gond a tartalékkal megoldva marad: a cikkszám a harmadik,
 * és ha egyik sincs, legalább azonosítható a sor.
 *
 * FONTOS: ez CSAK a felirat. A mentéskor a `productName` pillanatkép a termék
 * NYERS nevét kapja (üreset is), nem ezt a feliratot — ld. `RendelesekPage`.
 */
export function termekCimke(termek: {
  productName?: string
  drawingNumber?: string
  articleNumber?: string
}): string {
  const jelolt = [termek.drawingNumber, termek.productName, termek.articleNumber]
    .map((ertek) => (ertek ?? '').trim())
    .find((ertek) => ertek !== '')
  return jelolt ?? '(névtelen termék)'
}

/**
 * A rendelésbe MENTHETŐ termék-azonosító — rajzszám, tartalékban a név.
 *
 * KÉT OKBÓL nem a `termekCimke`:
 *   1. Nincs „(névtelen termék)" tartaléka. Az egy választó-felirat; mentve a
 *      szállítólevélre és a CMR-re is kinyomtatódna (`{{productName}}`,
 *      `apps/api/src/lib/templateRender.ts`), vevőnek menő papírra.
 *   2. Nincs cikkszám-tartaléka sem: a cikkszám belső nyilvántartási szám,
 *      a vevő a rajzszámot ismeri.
 *
 * A v3 pontosan ezt tette: `orderPatch.productName = after.drawingNumber`.
 * A rendelés MEGNEVEZÉS mezője (`designation`) külön, kézzel írt mező —
 * azt ez nem érinti.
 */
export function termekAzonosito(termek: { productName?: string; drawingNumber?: string }): string {
  return (termek.drawingNumber ?? '').trim() || (termek.productName ?? '').trim()
}

/**
 * A másodlagos felirat a választóban: a MEGNEVEZÉS, ha az nem maga a fő
 * felirat. Így a rajzszám mellett ott marad, hogy mi az — keresni pedig a
 * `KeresoValaszto` mind a kettőben keres.
 */
export function termekMellek(termek: { productName?: string; drawingNumber?: string }): string {
  const nev = (termek.productName ?? '').trim()
  return nev !== '' && nev !== termekCimke(termek) ? nev : ''
}

/* ------------------------------------------------------------------ *
 * A lista-nézet megjegyzése (52. döntés)
 * ------------------------------------------------------------------ */

const NEZET_KULCS = 'pp-rendelesek-nezet'

/**
 * A szerver `sortable` listájából az, amire a felületen fejléc mutat.
 *
 * SZABÁLY: amit a tábla TÁROL, arra lehet rendezni. A tulajdonos szava
 * (2026-11-10): „A rendeléseket sorrendjét nem lehet változtatni." A lista
 * tizenhét oszlopot mutat, ebből NÉGY fejléc volt kattintható — a többi néma
 * szöveg volt, pedig tárolt oszlopot mutat. A kimaradó három (`szallitott`,
 * `darabar`, `munkadij`) nem tábla-oszlop: más végpontból jön, ezért azokra az
 * SQL nem tud rendezni (ld. az `OSZLOPOK` megjegyzéseit).
 *
 * A listának EGYEZNIE kell a szerver `sortable` készletével (`orders.ts`) —
 * ott egy ismeretlen mező `400`-at ad, nem csendes rendezetlenséget.
 */
export const RENDEZHETO = [
  'status',
  'requiredDate',
  'orderDate',
  'pickupDate',
  'customerNameSnapshot',
  'productName',
  'designation',
  'material',
  'amountPc',
  'boxesCount',
  'palletsCount',
  'grossWeightKg',
  'requiredMaterialKg',
  'plannedProductionHours',
  'ownOrderNumber',
  'orderNumber',
  'notes',
] as const

/**
 * Oszlop-azonosító → a SZERVER rendező mezője, ahol a kettő NEM ugyanaz. A
 * cella mindkettőnél a rendelésen BEFAGYASZTOTT értéket mutatja, és rendezni is
 * azon kell: a vevő- és termék-törzs MAI sora más sorrendet adna, mint amit a
 * képernyő mutat.
 */
const OSZLOP_MEZO: Record<string, string> = {
  customer: 'customerNameSnapshot',
  product: 'productName',
}

/** A fejléc rendező mezője, vagy `null`, ha az oszlop nem szerver-mező. */
export function rendezesiMezo(oszlopId: string): string | null {
  const mezo = OSZLOP_MEZO[oszlopId] ?? oszlopId
  return (RENDEZHETO as readonly string[]).includes(mezo) ? mezo : null
}

export interface RendelesNezet {
  /** Szabad szöveg (`?q=`). */
  q: string
  /** Kiválasztott állapotok. ÜRES = nincs állapot-szűrés (minden látszik). */
  allapotok: RendelesAllapot[]
  /** Vevő-azonosító, `''` = minden vevő. */
  vevoId: string
  /** Határidő-tartomány (`?from=`/`?to=`), `YYYY-MM-DD` vagy `''`. */
  from: string
  to: string
  /** `mezo` vagy `-mezo`, a `RENDEZHETO` készletből. */
  sort: string
}

/** Amit az ELSŐ nyitás mutat: a még dolgozó rendelések, határidő szerint. */
export const ALAP_NEZET: RendelesNezet = {
  q: '',
  allapotok: [...AKTIV_ALLAPOTOK],
  vevoId: '',
  from: '',
  to: '',
  sort: 'requiredDate',
}

function szoveg(ertek: unknown): string {
  return typeof ertek === 'string' ? ertek : ''
}

function ervenyesSort(ertek: unknown): string {
  const nyers = szoveg(ertek)
  const mezo = nyers.startsWith('-') ? nyers.slice(1) : nyers
  return (RENDEZHETO as readonly string[]).includes(mezo) ? nyers : ALAP_NEZET.sort
}

/**
 * A mentett nézet, vagy az alapnézet.
 *
 * Mezőnként ellenőrzünk: egy régi verzióból ott maradt, félig ismerős objektum
 * (vagy egy kézzel elrontott localStorage-bejegyzés) NEM ejtheti szét az
 * oldalt — a hibás mező az alapértékére esik vissza.
 */
export function nezetOlvas(): RendelesNezet {
  let nyers: unknown
  try {
    const tarolt = localStorage.getItem(NEZET_KULCS)
    if (tarolt === null) return ALAP_NEZET
    nyers = JSON.parse(tarolt)
  } catch {
    // Privát mód, letiltott tárhely vagy sérült JSON — az alapnézet a helyes
    // válasz mind a háromra.
    return ALAP_NEZET
  }
  if (nyers === null || typeof nyers !== 'object') return ALAP_NEZET
  const mentett = nyers as Record<string, unknown>
  return {
    q: szoveg(mentett.q),
    // Az ÜRES tömb érvényes mentett állapot („minden állapot"), ezért csak a
    // nem-tömb esik vissza az alapértékre.
    allapotok: Array.isArray(mentett.allapotok)
      ? allapotokRendezve(mentett.allapotok)
      : [...AKTIV_ALLAPOTOK],
    vevoId: szoveg(mentett.vevoId),
    from: isoDatum(szoveg(mentett.from)),
    to: isoDatum(szoveg(mentett.to)),
    sort: ervenyesSort(mentett.sort),
  }
}

/** A nézet mentése. Privát módban némán elmarad — a nézet a munkamenetre él. */
export function nezetIr(nezet: RendelesNezet): void {
  try {
    localStorage.setItem(NEZET_KULCS, JSON.stringify(nezet))
  } catch {
    // Nem tudjuk elmenteni; a felület ettől még pontosan úgy működik.
  }
}

/* ------------------------------------------------------------------ *
 * Oszlop-készletek (8. terv, 4. pont)
 * ------------------------------------------------------------------ */

const OSZLOP_KULCS = 'pp-rendelesek-oszlopok'

/**
 * A választható oszlopok — MEGJELENÍTÉSI sorrendben.
 *
 * Ez a tömb egyszerre három dolog: a lehetséges értékek készlete (a mentett
 * készletek validálásához), a felület sorrendje (a táblázat mindig eszerint
 * rajzol, nem a bejelölés sorrendjében) és a fejléc-feliratok forrása.
 *
 * Az `id` NEM mindig szerver-mezőnév: a `customer` a `customerNameSnapshot`-ot,
 * a `product` a `productName`/`designation` párost mutatja. Ahol egyezik
 * (`requiredDate`, `orderNumber`, `status`, `orderDate`), ott a `RENDEZHETO`
 * készlettel is metszi egymást — attól lesz az az oszlop rendezhető.
 */
export const OSZLOPOK = [
  { id: 'status', cimke: 'Állapot' },
  { id: 'requiredDate', cimke: 'Határidő' },
  { id: 'orderDate', cimke: 'Rendelés dátuma' },
  { id: 'pickupDate', cimke: 'Átvétel' },
  // A cella a rendelésen BEFAGYASZTOTT nevet mutatja (`customerNameSnapshot`),
  // nem a vevőtörzs mai sorát — a fejléc ezt ki is mondja. Ez SZÁNDÉKOSAN
  // különbözik a szállítólevélen szereplő névtől: az a KIÁLLÍTÁSKORI név
  // (`delivery_notes.customer`). Két külön időpont, két külön igazság; a
  // képernyő és a papír így nem mond ellent egymásnak, csak mást datál.
  { id: 'customer', cimke: 'Vevő (rendeléskori)' },
  { id: 'product', cimke: 'Termék' },
  { id: 'designation', cimke: 'Megnevezés' },
  { id: 'material', cimke: 'Anyag' },
  { id: 'amountPc', cimke: 'Mennyiség' },
  // Szállított/rendelt a shipped-summary-ból (59. döntés) — nem szerver-mező,
  // ezért nem rendezhető; a cella a `RendelesekPage`-ben kap adatot.
  { id: 'szallitott', cimke: 'Szállított' },
  // Darabár és munkadíj a vevői árlistából (68. döntés) — nem szerver-mező,
  // ezért nem rendezhető; a cellák a `RendelesekPage`-ben kapnak adatot a
  // `GET /price-lists/order-prices` térképéből. Az ALAP_OSZLOPOK-ban
  // SZÁNDÉKOSAN nincsenek benne: pénzügyi adat, kérni kell.
  { id: 'darabar', cimke: 'Darabár (€/db)' },
  { id: 'munkadij', cimke: 'Munkadíj (€/db)' },
  { id: 'boxesCount', cimke: 'Dobozok' },
  { id: 'palletsCount', cimke: 'Raklapok' },
  { id: 'grossWeightKg', cimke: 'Bruttó súly (kg)' },
  { id: 'requiredMaterialKg', cimke: 'Szükséges anyag (kg)' },
  { id: 'plannedProductionHours', cimke: 'Tervezett óra' },
  { id: 'ownOrderNumber', cimke: 'Saját rend. szám' },
  { id: 'orderNumber', cimke: 'Vevő rend. száma' },
  // A régi `deliveryNote`/`cmr` oszlop KIVEZETVE (10. terv): az elavult
  // `orders.delivery_note`/`cmr` héj-mezőket semmi új nem írja, a jegyek a
  // Szállítás képernyőn élnek. Mentett nézetből az `oszlopokRendezve` ejti ki.
  { id: 'notes', cimke: 'Jegyzet' },
] as const

export type OszlopId = (typeof OSZLOPOK)[number]['id']

/**
 * Az alapértelmezett készlet: a 7. terv oszlopai, a kivezetett
 * szállítólevél/CMR héj-oszlopok helyén a valós Szállított oszloppal.
 */
export const ALAP_OSZLOPOK: readonly OszlopId[] = [
  'status',
  'requiredDate',
  'customer',
  'product',
  'amountPc',
  'szallitott',
  'ownOrderNumber',
  'orderNumber',
]

function ismertOszlop(ertek: unknown): ertek is OszlopId {
  return typeof ertek === 'string' && OSZLOPOK.some((o) => o.id === ertek)
}

/**
 * Oszlop-lista kanonikus sorrendben, ismétlés és ismeretlen név nélkül.
 *
 * Az `allapotokRendezve` párja. Itt sem kozmetika: egy régi verzióból ott
 * maradt oszlopnév (vagy egy elgépelt kézi bejegyzés) nem rajzolhat üres
 * fejlécet, és a fejléc-sorrend nem függhet a kattintások sorrendjétől.
 */
export function oszlopokRendezve(valasztott: readonly unknown[]): OszlopId[] {
  const halmaz = new Set(valasztott.filter(ismertOszlop))
  return OSZLOPOK.map((o) => o.id).filter((id) => halmaz.has(id))
}

/** Elnevezett, mentett oszlop-készlet (a v3 `OrderColumnFilter` mintája). */
export interface OszlopKeszlet {
  id: string
  nev: string
  oszlopok: OszlopId[]
}

export interface OszlopNezet {
  /** Az ÉPPEN látszó oszlopok. */
  oszlopok: OszlopId[]
  /** A névvel elmentett készletek. */
  keszletek: OszlopKeszlet[]
}

export const ALAP_OSZLOP_NEZET: OszlopNezet = {
  oszlopok: [...ALAP_OSZLOPOK],
  keszletek: [],
}

function keszletekErvenyes(nyers: unknown): OszlopKeszlet[] {
  if (!Array.isArray(nyers)) return []
  const keszletek: OszlopKeszlet[] = []
  for (const elem of nyers) {
    if (elem === null || typeof elem !== 'object') continue
    const k = elem as Record<string, unknown>
    const id = szoveg(k.id).trim()
    const nev = szoveg(k.nev).trim()
    const oszlopok = Array.isArray(k.oszlopok) ? oszlopokRendezve(k.oszlopok) : []
    // Névtelen vagy oszlop nélküli készlet nem választható — kiesik, nem
    // „javítjuk” alapértelmezettre: egy üres készletet a felhasználó nem
    // menthetett, tehát sérült bejegyzés.
    if (id === '' || nev === '' || oszlopok.length === 0) continue
    keszletek.push({ id, nev, oszlopok })
  }
  return keszletek
}

/**
 * A mentett oszlop-nézet, vagy az alapértelmezett.
 *
 * A `nezetOlvas` fegyelmét követi: mezőnként ellenőrzünk, a hibás mező az
 * alapértékére esik vissza, privát módban pedig az alapnézet jön — az oldal
 * ettől MŰKÖDIK, csak nem emlékszik.
 */
export function oszlopokOlvas(): OszlopNezet {
  let nyers: unknown
  try {
    const tarolt = localStorage.getItem(OSZLOP_KULCS)
    if (tarolt === null) return ALAP_OSZLOP_NEZET
    nyers = JSON.parse(tarolt)
  } catch {
    return ALAP_OSZLOP_NEZET
  }
  if (nyers === null || typeof nyers !== 'object') return ALAP_OSZLOP_NEZET
  const mentett = nyers as Record<string, unknown>
  const oszlopok = Array.isArray(mentett.oszlopok) ? oszlopokRendezve(mentett.oszlopok) : []
  return {
    // Az ÜRES oszlop-lista — az állapotokkal ellentétben — nem érvényes nézet:
    // oszlop nélkül nincs táblázat. Ilyenkor az alapértelmezett nyolc jön (a
    // két héj-oszlop — deliveryNote/cmr — helyén ma egyetlen `szallitott` áll).
    oszlopok: oszlopok.length === 0 ? [...ALAP_OSZLOPOK] : oszlopok,
    keszletek: keszletekErvenyes(mentett.keszletek),
  }
}

/** Az oszlop-nézet mentése. Privát módban némán elmarad. */
export function oszlopokIr(nezet: OszlopNezet): void {
  try {
    localStorage.setItem(OSZLOP_KULCS, JSON.stringify(nezet))
  } catch {
    // Nem tudjuk elmenteni; a felület ettől még pontosan úgy működik.
  }
}

/* ------------------------------------------------------------------ *
 * Összesítő (8. terv, 5. pont)
 * ------------------------------------------------------------------ */

/**
 * Amit a lista alja ÖSSZEAD — az `OSZLOPOK` sorrendjében.
 *
 * A tulajdonos hiánya (2026-11-10): „A v3-ban a rendelések alján volt egy
 * összesítés ahol a megrendelt termékek mennyiségét, súlyát és egyebeket mérte,
 * számolta." A BRUTTÓ SÚLY és a TERVEZETT ÓRA kimaradt ebből a készletből,
 * pedig mindkettő tárolt szám a rendelésen — a súly ráadásul épp az, amit a
 * szállítás tervezésekor néznek.
 *
 * A KAPCSOLÁS SZABÁLYA változatlan: ami LÁTSZIK, azt összegezzük — az oszlop
 * bekapcsolása és az összegzése egyetlen mozdulat. A rejtett oszlop összege
 * félrevezető lenne: egy számot mutatna olyasmiről, ami nincs a képernyőn.
 *
 * Ami SZÁNDÉKOSAN nincs itt: a `darabar` és a `munkadij` (nem a soron van,
 * hanem árlistából jön — külön ága van, `ertekOsszeg`), a `szallitott` (a
 * szállítójegyekből számolt, nem rendelés-mező), és minden szöveges oszlop.
 */
export const OSSZEGEZHETO = [
  'boxesCount',
  'palletsCount',
  'grossWeightKg',
  'requiredMaterialKg',
  'plannedProductionHours',
] as const

export type OsszegezhetoId = (typeof OSSZEGEZHETO)[number]

/** Egy összesítő-sor számai. Az `extrak` az `extraOszlopok` sorrendjét követi. */
export interface OsszesitoErtekek {
  /** Rendelések száma. */
  db: number
  /** `amountPc` összeg. */
  mennyiseg: number
  extrak: number[]
}

export interface OsszesitoSor extends OsszesitoErtekek {
  allapot: RendelesAllapot
}

/**
 * A rendelt ÉRTÉK — csak akkor születik meg, ha valamelyik ár-oszlop látszik
 * ÉS van ár-térkép. Nem az `OSSZEGEZHETO` mechanizmuson megy: az sor-mezőket
 * összegez (`sor[id]`), az ár viszont NINCS a soron — külön térképből jön.
 */
export interface OsszesitoErtek {
  /** Rendelt érték € = Σ (darab × darabár) a PÁROSULÓ sorokra. */
  osszeg: number
  /** Ebből munkadíj €. */
  munkadij: number
  /** Hány sor párosult árlistára, és hány NEM — enélkül a szám a teljes halmazénak látszana. */
  parositott: number
  parositatlan: number
}

export interface Osszesito {
  /** A LÁTHATÓ összegezhető oszlopok, az `OSSZEGEZHETO` sorrendjében. */
  extraOszlopok: { id: OsszegezhetoId; cimke: string }[]
  /** Csak azok az állapotok, amelyekre van sor — üres csoport nem foglal helyet. */
  soronkent: OsszesitoSor[]
  osszesen: OsszesitoErtekek
  /** `undefined`, ha az ár-oszlopok rejtve vannak vagy nincs ár-térkép. */
  ertek?: OsszesitoErtek
}

/** Az összesítőnek elég ennyit tudni egy rendelésről. */
export interface OsszesitoSorAdat {
  /** Az ár-térkép kulcsa. Csak az érték-számításhoz kell. */
  id?: string
  status: string
  amountPc?: number | null
  boxesCount?: number | null
  palletsCount?: number | null
  grossWeightKg?: number | null
  requiredMaterialKg?: number | null
  plannedProductionHours?: number | null
}

/**
 * Két tizedesre kerekít.
 *
 * A `requiredMaterialKg` tört szám: 30 sor naiv összeadása lebegőpontos
 * szemetet ad (`1234.5600000000002`), amit a felület úgy mutatna, ahogy van.
 */
function kerekit(szam: number): number {
  return Math.round(szam * 100) / 100
}

function osszeg(sorok: readonly OsszesitoSorAdat[], extrak: readonly OsszegezhetoId[]): OsszesitoErtekek {
  return {
    db: sorok.length,
    mennyiseg: kerekit(sorok.reduce((s, sor) => s + (sor.amountPc ?? 0), 0)),
    extrak: extrak.map((id) => kerekit(sorok.reduce((s, sor) => s + (sor[id] ?? 0), 0))),
  }
}

/**
 * Rendelésállomány-összesítő állapotonként (a v3 `OrdersPanel` mintája).
 *
 * FONTOS: a `sorok` a LÁTHATÓ, szűrt halmaz — nem az egész tábla. Az egész
 * táblára számolva a szűrő értelmét vesztené, a felület fel is írja, hogy a
 * szűrt sorokra vonatkozik.
 */
export function osszesito(
  sorok: readonly OsszesitoSorAdat[],
  oszlopok: readonly string[],
  /**
   * Rendelésenkénti darabár a `GET /price-lists/order-prices`-ból (68. döntés).
   * A térkép a PÁROSÍTATLAN rendeléseket NEM tartalmazza — ez nem hiány, hanem
   * az adat: aki nincs benne, annak nincs árlistás ára, nem 0 €-s.
   */
  arak?: Record<string, { currentPerPiece: number; laborPerPiece: number }>,
): Osszesito {
  const extraOszlopok = OSSZEGEZHETO.filter((id) => oszlopok.includes(id)).map((id) => ({
    id,
    cimke: OSZLOPOK.find((o) => o.id === id)?.cimke ?? id,
  }))
  const extrak = extraOszlopok.map((o) => o.id)
  return {
    extraOszlopok,
    ertek: ertekOsszeg(sorok, oszlopok, arak),
    soronkent: RENDELES_ALLAPOTOK.map((allapot) => ({
      allapot,
      ...osszeg(
        sorok.filter((sor) => sor.status === allapot),
        extrak,
      ),
    })).filter((sor) => sor.db > 0),
    osszesen: osszeg(sorok, extrak),
  }
}

/**
 * Egy oszlop VÉGÖSSZEGE a táblázat lábába, vagy `null`, ha nincs neki.
 *
 * Ugyanaz a szám, amit az állapot szerinti panel is mutat — egy számolás, két
 * helyen megjelenítve. Azért oszlop szerint kérhető vissza, mert a láb a
 * LÁTHATÓ oszlopok alá írja az összeget: a dátum és a vevő cellája üres marad,
 * NEM nulla. Rejtett oszlopnak itt nincs összege — a láb a képernyőn lévő
 * oszlopokról szól; ami mindig kell, az a lista alatti sávban van
 * (`allomanyOsszesites`), az oszlop-választástól függetlenül.
 */
export function oszlopVegosszeg(oszlopId: string, osszesites: Osszesito): number | null {
  if (oszlopId === 'amountPc') return osszesites.osszesen.mennyiseg
  const i = osszesites.extraOszlopok.findIndex((o) => o.id === oszlopId)
  return i === -1 ? null : (osszesites.osszesen.extrak[i] ?? null)
}

/** A lista alatti sáv hat száma. A v3 `OrdersTable` „Összesítés" sávja. */
export interface AllomanyOsszesites {
  /** Hány rendelésre vonatkozik (a szűrt halmaz mérete). */
  db: number
  darab: number
  dobozok: number
  raklapok: number
  bruttoSulyKg: number
  szuksegesAnyagKg: number
  tervezettOra: number
}

/**
 * A lista alatti ÁLLOMÁNY-ÖSSZESÍTÉS — a v3 `OrdersTable.tsx` „Összesítés"
 * sávjának logikája, a tulajdonos kérésére (2026-11-10: „A v3-ban a rendelések
 * alján volt egy összesítés ahol a megrendelt termékek mennyiségét, súlyát és
 * egyebeket mérte, számolta. […] Ugyanazzal a logikával.").
 *
 * KÉT dologban különbözik az `osszesito()`-tól, és mindkettő szándékos:
 *
 *  - NEM függ attól, mely oszlopok látszanak. A v3 mind a hat számot mindig
 *    kiírta; ezt a felhasználó a szállítás és az anyagrendelés tervezéséhez
 *    nézi, nem azért, mert épp bekapcsolta az oszlopot.
 *  - NEM bontja állapotra. Az állapot szerinti bontás a másik panel dolga.
 *
 * A v3 a KIJELÖLT sorokra szűkített, ha volt kijelölés (`selectedIds`). A v4
 * rendelés-listájában nincs sor-kijelölés, ezért itt mindig a szűrt halmaz jön
 * — ugyanaz az ág, amin a v3 is futott kijelölés nélkül.
 *
 * A v3 a `grossWeightKg`-t SZÖVEGBŐL olvasta (`parseKg`: az első szám, vesszős
 * tizedessel is). A v4-ben ezek a mezők már számok, a nyers szöveg külön
 * `…Raw` oszlopban él — a `null` itt nullaként számít, pontosan úgy, ahogy a
 * v3 üres sztringnél 0-t adott.
 */
export function allomanyOsszesites(sorok: readonly OsszesitoSorAdat[]): AllomanyOsszesites {
  const ossz = (kulcs: keyof OsszesitoSorAdat): number =>
    kerekit(sorok.reduce((s, sor) => s + ((sor[kulcs] as number | null | undefined) ?? 0), 0))
  return {
    db: sorok.length,
    darab: ossz('amountPc'),
    dobozok: ossz('boxesCount'),
    raklapok: ossz('palletsCount'),
    bruttoSulyKg: ossz('grossWeightKg'),
    szuksegesAnyagKg: ossz('requiredMaterialKg'),
    tervezettOra: ossz('plannedProductionHours'),
  }
}

/** Az ár-oszlopok — ha bármelyik látszik, a rendelt érték is összegződik. */
const AR_OSZLOPOK: readonly OszlopId[] = ['darabar', 'munkadij']

/**
 * A rendelt érték a PÁROSULÓ sorokra (68. döntés).
 *
 * Miért nem az `OSSZEGEZHETO` ága: az sor-mezőket ad össze (`sor[id]`), az ár
 * viszont nincs a soron — külön térképből jön, és a hiánya JELENTÉSES (nincs
 * árlistás ár, nem nulla). A `parositatlan` számláló ezért nem díszítés:
 * enélkül a szám a teljes szűrt halmazénak látszana.
 */
function ertekOsszeg(
  sorok: readonly OsszesitoSorAdat[],
  oszlopok: readonly string[],
  arak: Record<string, { currentPerPiece: number; laborPerPiece: number }> | undefined,
): OsszesitoErtek | undefined {
  if (arak === undefined || !AR_OSZLOPOK.some((id) => oszlopok.includes(id))) return undefined
  return rendeltErtek(sorok, arak)
}

/**
 * Ugyanaz a számolás, OSZLOP-FELTÉTEL NÉLKÜL — a lista alatti sávnak.
 *
 * A tulajdonos kérése (2026-11-10): „egyedül az árat hiányolom az
 * összesítésből. 81 987,35 € rendelt érték (8/10 áras), 33 347,13 € rendelt
 * munkadíj." A sáv többi száma sem függ az oszlop-választástól, ez sem függhet.
 *
 * A JOGOSULTSÁG ettől NEM lazul: az `arak` térkép csak akkor létezik, ha a
 * `price-lists` olvasás engedélyezett (a lekérdezés `enabled: latArat`), és a
 * szerver külön is véd. `arak === undefined` → a hívó ki sem írja a két mezőt.
 */
export function rendeltErtek(
  sorok: readonly OsszesitoSorAdat[],
  arak: Record<string, { currentPerPiece: number; laborPerPiece: number }>,
): OsszesitoErtek {
  let osszeg = 0
  let munkadij = 0
  let parositott = 0
  for (const sor of sorok) {
    const ar = sor.id === undefined ? undefined : arak[sor.id]
    if (ar === undefined) continue
    parositott += 1
    const darab = sor.amountPc ?? 0
    osszeg += darab * ar.currentPerPiece
    munkadij += darab * ar.laborPerPiece
  }
  return {
    osszeg: kerekit(osszeg),
    munkadij: kerekit(munkadij),
    parositott,
    parositatlan: sorok.length - parositott,
  }
}

/* ------------------------------------------------------------------ *
 * Év-szűrés (8. terv, 7. pont)
 * ------------------------------------------------------------------ */

/**
 * A rendelésekben előforduló évek (határidő szerint), csökkenő sorrendben.
 *
 * A valós adatban ma egyetlen év (2026) van, de a szerkezet általános: az évek
 * a rendelésekből jönnek, nem egy beégetett listából.
 */
export function evekHataridobol(sorok: readonly { requiredDate?: string | null }[]): string[] {
  const evek = new Set<string>()
  for (const sor of sorok) {
    const iso = isoDatum(sor.requiredDate)
    if (iso !== '') evek.add(iso.slice(0, 4))
  }
  return [...evek].sort().reverse()
}

/**
 * Év → a SZERVER `?from=&to=` határidő-tartománya. Üres év = „Minden év".
 *
 * Szándékosan a meglévő dátum-szűrőt állítja, nem egy új paramétert: így az
 * évre szűrés is a szerveren történik, és a kézi tartomány-választás sem tűnik
 * el a felületről.
 */
export function evTartomany(ev: string): { from: string; to: string } {
  return /^\d{4}$/.test(ev) ? { from: `${ev}-01-01`, to: `${ev}-12-31` } : { from: '', to: '' }
}

/** A tartományból visszaolvasott év — csak ha PONTOSAN egy teljes évet fed le. */
export function valasztottEv(from: string, to: string): string {
  const ev = from.slice(0, 4)
  return from === `${ev}-01-01` && to === `${ev}-12-31` ? ev : ''
}

/**
 * Csonkolás-figyelmeztetés az összesítőhöz (`null`, ha nincs mit jelezni).
 *
 * A lista egy oldalt kér (`limit: 500`), és a szerver `MAX_LIMIT`-je is 500.
 * Efölött az összesítő a MEGVÁGOTT halmazt összegezné — a darabszám ÉS az
 * anyagmennyiség is némán hibás lenne, pedig a felhasználó ez alapján rendel
 * alapanyagot. Inkább kimondjuk, mint hogy pontosnak látsszon.
 */
export function csonkolasUzenet(betoltott: number, osszes: number): string | null {
  const kimaradt = osszes - betoltott
  if (kimaradt <= 0) return null
  return (
    `FIGYELEM: csak az első ${betoltott.toLocaleString('hu-HU')} rendelés van betöltve, ` +
    `${kimaradt.toLocaleString('hu-HU')} sor kimaradt az összesítőből. ` +
    'Szűkíts a szűrőkkel (év, állapot, vevő, keresés), hogy a mennyiségek teljesek legyenek.'
  )
}

/* ------------------------------------------------------------------ *
 * Származtatott rendelés-mezők (9. terv, 2. pont)
 * ------------------------------------------------------------------ */

/**
 * A rendelés-űrlap ÖT kalkulált mezője, amit eddig KÉZZEL kellett beírni.
 *
 * A v3.5.1 ezeket a termék mentésekor visszamenőleg újraszámolta minden
 * érintett rendelésen; a v4-ből a számolás teljesen kimaradt, tehát az üresen
 * hagyott sorokat az alsó összesítő 0-ként adta össze — az anyagmennyiség
 * alapján viszont alapanyagot rendelnek. A javítás iránya NEM a visszamenőleges
 * átírás (az lezárt munkák adatát bántaná), hanem az, hogy FELVÉTELKOR
 * kitöltődjön, és onnantól a rendelésé maradjon.
 *
 * A képletek a MEGLÉVŐ ADATBÓL vannak levezetve (2026-08-31-i éles másolat,
 * 32 rendelés) — nem találgatás:
 *
 *   dobozszám    = felkerekít(darab ÷ db/doboz)                 19/19 sor egyezik
 *   raklapszám   = felkerekít(dobozszám ÷ doboz/raklap)         17/17 sor egyezik
 *   anyagigény   = kerekít(darab × darabsúly(g) ÷ 1000, 1 tizedes)  26/26 sor egyezik
 *   bruttó súly  = anyagigény + 20 kg × raklapszám              26/26 sor egyezik
 *
 * A BRUTTÓ SÚLY a 4.47.0-ig kézi mező volt, és üresen is maradt: az SZL0056-on
 * mind a két 6427-es rendelésnél `0.00 kg` nyomtatódott, pedig a terméken ott
 * volt a darabsúly. A 20 kg a raklap önsúlya — a termékhez nincs tárolt
 * csomagolás-önsúly, a 26 soron viszont a RAKLAPSZÁM magyarázza a különbséget
 * az anyagigényhez képest, kivétel nélkül (raklap nélküli sor: bruttó = nettó).
 *
 * A TERVEZETT ÓRA szándékosan HIÁNYZIK innen. A spec kimondja a v3-képletet
 * (`computePlannedProductionHours` = `(darab × ciklusidő ÷ fészekszám) ÷ 3600`),
 * de a mai adat KÉTFELÉ ÁLL: 10 rendelés a fészekszámmal osztva jön ki, 13
 * anélkül — sőt UGYANARRA A TERMÉKRE mindkét változatra van példa (a 4500105052
 * fészek nélkül 278, a 4500106127 fészekkel 69). Egyik képlet sem adja vissza a
 * tárolt értéket, tehát nincs mit levezetni: a mező KÉZI marad, nem gyártunk rá
 * hamis alapértelmezést.
 */
export const SZARMAZTATOTT = [
  'boxesCount',
  'palletsCount',
  'requiredMaterialKg',
  'grossWeightKg',
] as const

/** A raklap önsúlya kilóban — az éles adatból mérve, nem katalógusérték. */
const RAKLAP_SULY_KG = 20

export type SzarmaztatottId = (typeof SZARMAZTATOTT)[number]

/** A termék azon mezői, amikből a rendelés kalkulált mezői kijönnek. */
export interface SzarmaztatoTermek {
  piecesPerBox?: number | null
  boxesPerPallet?: number | null
  weightPerPiece?: number | null
}

/** Pozitív, véges szám vagy `null` — a 0 és a hiány itt UGYANAZ: nincs osztó. */
function pozitiv(ertek: number | null | undefined): number | null {
  return typeof ertek === 'number' && Number.isFinite(ertek) && ertek > 0 ? ertek : null
}

/**
 * A kalkuláció TERMÉK-forrása egy rendelésnél: a rendelésen RÖGZÍTETT db/doboz
 * nyer, a termék MAI értéke csak tartalék — PONTOSAN úgy, ahogy a címke olvassa
 * (`frozenPiecesPerBox`, `apps/api/src/lib/templateRender.ts`). Enélkül az
 * űrlap a termék mai értékéből számolt, a címke a rögzítettből: a 350→700-ra
 * emelt termék mellett a tárolt 143 doboz kézi értéknek látszott, és a
 * 100 000 db-ra átírt rendelésen is 143 doboz maradt állva (4.3.1, P1).
 *
 * A 0/negatív rögzített érték nem osztó — ugyanúgy a termékre esik vissza,
 * ahogy a szerver-oldali olvasó is teszi.
 */
export function rendelesTermek(
  termek: SzarmaztatoTermek | null | undefined,
  rogzitettDbDoboz: number | null | undefined,
): SzarmaztatoTermek | undefined {
  const rogzitett = pozitiv(rogzitettDbDoboz)
  if (rogzitett === null) return termek ?? undefined
  return { ...termek, piecesPerBox: rogzitett }
}

/**
 * A megrendelt darabszámból és a termékből számolt mezők.
 *
 * `null` = NEM SZÁMOLHATÓ (hiányzik a termékadat) — nem nulla. A hívó ilyenkor
 * üresen hagyja a mezőt; a `szam()` kötőjelet ír rá, és az összesítő sem ad
 * hozzá 0-t egy ismeretlen értékhez.
 */
export function szarmaztatott(
  darab: number,
  termek: SzarmaztatoTermek | null | undefined,
  /**
   * A KÉZZEL beírt dobozszám. A raklapszám a TÉNYLEGES dobozszámból jön: ha a
   * felhasználó felülírta a dobozokat, a raklapok arra a számra kerekítenek,
   * nem a képlet szerintire — különben a papíron 999 doboz állna 3 raklapon.
   */
  keziDoboz?: number | null,
  /** A KÉZZEL beírt raklapszám — a bruttó súly önsúly-része ehhez igazodik. */
  keziRaklap?: number | null,
): Record<SzarmaztatottId, number | null> {
  const dbDoboz = pozitiv(termek?.piecesPerBox)
  const dobozRaklap = pozitiv(termek?.boxesPerPallet)
  const darabsulyG = pozitiv(termek?.weightPerPiece)
  // A 0 darab ÉRVÉNYES bemenet (a mai adatban a 260094 rendelés ilyen, tárolt
  // anyagigénye 0.0) — a hívó dönti el, hogy az ÜRES mezőre egyáltalán számol-e.
  const ervenyesDarab = Number.isFinite(darab) && darab >= 0 ? darab : null

  const boxesCount =
    ervenyesDarab === null || dbDoboz === null ? null : Math.ceil(ervenyesDarab / dbDoboz)
  const tenylegesDoboz = pozitiv(keziDoboz) ?? boxesCount
  const palletsCount =
    tenylegesDoboz === null || dobozRaklap === null
      ? null
      : Math.ceil(tenylegesDoboz / dobozRaklap)
  const requiredMaterialKg =
    ervenyesDarab === null || darabsulyG === null
      ? null
      : Math.round((ervenyesDarab * darabsulyG) / 100) / 10
  const tenylegesRaklap = pozitiv(keziRaklap) ?? palletsCount
  return {
    boxesCount,
    palletsCount,
    requiredMaterialKg,
    // Nincs darabsúly → a bruttó sem számolható; a 0 itt HAMIS állítás volna.
    grossWeightKg:
      requiredMaterialKg === null
        ? null
        : Math.round((requiredMaterialKg + RAKLAP_SULY_KG * (tenylegesRaklap ?? 0)) * 10) / 10,
  }
}
