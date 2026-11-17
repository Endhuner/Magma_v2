/**
 * `/rendelesek` — Rendelések (7. terv 4. feladat), a kereskedelmi mag súlypontja.
 *
 * A `VevokPage`/`TermekekPage` mintáját folytatja: szerver-oldali lista +
 * `OldalsavPanel` a teljes űrlappal (51. döntés), `useList`/`useCreate`/
 * `useUpdate`/`useRemove`, lokális hiba-toast NÉLKÜL (a globális
 * `mutationCache.onError` beszél), 409 → közös ütközés-dialógus.
 *
 * A tiszta rész — állapot-készlet és -sorrend, a nézet mentése/olvasása,
 * hátralék, dátum — a `rendelesSeged.ts`-ben van, teszttel.
 *
 * ÍTÉLET — MINDEN szűrő a szerveren fut. A `orders` route
 * (`apps/api/src/routes/orders.ts`) `q`-t, `from`/`to`-t (a `requiredDate`-en),
 * vesszős `status`-t, `sort`-ot ÉS a `crudFactory` generikus `?customerId=`
 * szűrőjét tudja — a vevő-szűrés is oda megy. Így a `total` a SZŰRT halmazra
 * vonatkozik, és a `csonkolasUzenet` mérhetően kimondja, ha az 500-as oldal
 * levágott valamit. A számláló a betöltött sorszámot mutatja, csonkolásnál a
 * `total`-lal együtt.
 *
 * ÍTÉLET — kézi sorrend nincs (54. döntés). A `pos` oszlop létezik az adatban,
 * de ez a felület nem olvassa és nem írja; rendezni csak a fejlécekkel lehet, a
 * szerver `sortable` készletéből.
 *
 * ÍTÉLET — a szállított mennyiség SZÁRMAZTATOTT adat (59. döntés): a
 * `GET /delivery-notes/shipped-summary` rendelésenkénti valós összegéből jön,
 * nem az elavult `orders.delivery_note`/`cmr` héj-mezőkből — azokat ez a
 * képernyő már se nem olvassa, se nem írja. A jegyeket a Szállítás képernyő
 * kezeli; az állapotot itt is EMBER lépteti (53. döntés).
 */
import { useState, type ReactElement, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Archive,
  CaretDown,
  CaretUp,
  CaretUpDown,
  ChartBar,
  Columns,
  MagnifyingGlass,
  Plus,
  Trash,
  Warning,
} from '@phosphor-icons/react'
import { type OrderPiecePrices } from '@produktivpro/contracts'
import { KeresoValaszto, type KeresoElem } from '@/components/KeresoValaszto'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { BTN, BTN2, FLD, TD, TH } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { useCanRead, useCanWrite } from '@/lib/permissions'
import { keys, useCreate, useList, useRemove, useUpdate, type Versioned } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'
import { szamMezobe, szamMezobol } from '@/lib/szamMezo'
import {
  AKTIV_ALLAPOTOK,
  ALAP_OSZLOPOK,
  OSZLOPOK,
  RENDELES_ALLAPOTOK,
  VEG_ALLAPOTOK,
  allapotokRendezve,
  csonkolasUzenet,
  datumMegjelenit,
  evTartomany,
  evekHataridobol,
  hatralek,
  isoDatum,
  nezetIr,
  nezetOlvas,
  osszesito,
  allomanyOsszesites,
  rendeltErtek,
  type AllomanyOsszesites,
  oszlopokIr,
  oszlopokOlvas,
  oszlopokRendezve,
  oszlopVegosszeg,
  rendelesTermek,
  rendezesiMezo,
  szarmaztatott,
  SZARMAZTATOTT,
  termekAzonosito,
  termekCimke,
  termekMellek,
  valasztottEv,
  type OszlopId,
  type OszlopNezet,
  type RendelesAllapot,
  type RendelesNezet,
  type SzarmaztatottId,
} from './rendelesSeged'

// ---------------------------------------------------------------------------
// Szerver-alak
// ---------------------------------------------------------------------------

/** A `orders` crudFactory sora (`apps/api/src/routes/orders.ts`). */
interface Rendeles extends Versioned {
  customerId: string
  customerNameSnapshot: string
  productId: string
  productName: string
  designation: string
  notes: string
  ownOrderNumber: string
  material: string
  orderNumber: string
  amountPc: number
  orderDate: string
  requiredDate: string
  pickupDate: string
  boxesCount: number | null
  palletsCount: number | null
  grossWeightKg: number | null
  requiredMaterialKg: number | null
  plannedProductionHours: number | null
  /**
   * A rendelésre RÖGZÍTETT db/doboz (0005 migráció) — a címke ebből nyomtat,
   * ezért az űrlap kalkulációja is ebből megy (`rendelesTermek`). `null` a
   * migráció által üresen hagyott 10 sornál: ott a termék mai értéke a tartalék.
   */
  piecesPerBox: number | null
  status: RendelesAllapot
}

interface VevoOpcio {
  id: string
  name: string
}

interface TermekOpcio {
  id: string
  customerId: string
  productName: string
  drawingNumber: string
  articleNumber: string
  /** A kalkulált rendelés-mezők forrásai (`szarmaztatott`). */
  piecesPerBox: number | null
  boxesPerPallet: number | null
  weightPerPiece: number | null
}

// ---------------------------------------------------------------------------
// Űrlap
// ---------------------------------------------------------------------------

interface RendelesUrlap {
  customerId: string
  productId: string
  designation: string
  ownOrderNumber: string
  orderNumber: string
  material: string
  amountPc: string
  orderDate: string
  requiredDate: string
  pickupDate: string
  boxesCount: string
  palletsCount: string
  grossWeightKg: string
  plannedProductionHours: string
  requiredMaterialKg: string
  /** A rendelésen rögzített db/doboz — üres = nincs rögzítve (termék-tartalék). */
  piecesPerBox: string
  status: RendelesAllapot
  notes: string
}

const URES_URLAP: RendelesUrlap = {
  customerId: '',
  productId: '',
  designation: '',
  ownOrderNumber: '',
  orderNumber: '',
  material: '',
  amountPc: '',
  orderDate: '',
  requiredDate: '',
  pickupDate: '',
  boxesCount: '',
  palletsCount: '',
  grossWeightKg: '',
  plannedProductionHours: '',
  requiredMaterialKg: '',
  piecesPerBox: '',
  status: 'Felvéve',
  notes: '',
}

function urlapRendelesbol(sor: Rendeles): RendelesUrlap {
  return {
    customerId: sor.customerId,
    productId: sor.productId,
    designation: sor.designation,
    ownOrderNumber: sor.ownOrderNumber,
    orderNumber: sor.orderNumber,
    material: sor.material,
    amountPc: String(sor.amountPc),
    orderDate: isoDatum(sor.orderDate),
    requiredDate: isoDatum(sor.requiredDate),
    pickupDate: isoDatum(sor.pickupDate),
    boxesCount: szamMezobe(sor.boxesCount),
    palletsCount: szamMezobe(sor.palletsCount),
    grossWeightKg: szamMezobe(sor.grossWeightKg),
    plannedProductionHours: szamMezobe(sor.plannedProductionHours),
    requiredMaterialKg: szamMezobe(sor.requiredMaterialKg),
    piecesPerBox: szamMezobe(sor.piecesPerBox),
    status: sor.status,
    notes: sor.notes,
  }
}

/**
 * Űrlap-mező felirattal.
 *
 * A `min-w-0` a 3. pont javítása: enélkül a mező tartalmának saját
 * minimum-szélessége (a `number` input és a hosszú felirat) szétfeszíti a
 * sort, és a „Bruttó súly (kg)" kilóg belőle. A többmezős sorok ezért
 * `grid grid-cols-2` rácsot használnak — ott a sáv `minmax(0, 1fr)`, tehát
 * a mezők egyenlő szélesek, és a harmadik mező a következő sorba kerül.
 *
 * Ezért NEM a közös `@/components/Mezo` (a Vevők/Termékek azonos másolatának
 * helye): az a `min-w-0` valódi, itt megmért eltérés — nem duplikátum.
 */
function Mezo({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-[6px] text-[13px] font-medium text-fg-2">
      {label}
      {children}
    </label>
  )
}

function Csoport({ cim, children }: { cim: string; children: ReactNode }): ReactElement {
  return (
    <section className="flex flex-col gap-[12px]">
      <h3 className="text-[12px] font-medium tracking-[0.05em] text-fg-2 uppercase">{cim}</h3>
      {children}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Oszlopok (8. terv, 4. pont)
// ---------------------------------------------------------------------------

/** Magyar szám-alak. A `null` üres mező marad — a `0` NEM ugyanaz (`szamMezo.ts`). */
function szam(ertek: number | null | undefined): string {
  return ertek === null || ertek === undefined ? '—' : ertek.toLocaleString('hu-HU')
}

/** Egy tizedes + mértékegység — a v3 `toFixed(1) + ' kg'` magyar alakja. */
function kg(ertek: number): string {
  return `${ertek.toLocaleString('hu-HU', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`
}

/**
 * Az állomány-összesítő sáv hat mezője — a v3 `OrdersTable` felirataival és
 * formátumával: a két kg EGY tizedessel, a gyártási idő EGÉSZ órára kerekítve.
 */
const SAV_MEZOK: { cimke: string; ertek: (a: AllomanyOsszesites) => string }[] = [
  { cimke: 'Összes darab', ertek: (a) => szam(a.darab) },
  { cimke: 'Dobozok száma', ertek: (a) => szam(a.dobozok) },
  { cimke: 'Raklapok száma', ertek: (a) => szam(a.raklapok) },
  { cimke: 'Bruttó súly', ertek: (a) => kg(a.bruttoSulyKg) },
  { cimke: 'Szükséges anyag', ertek: (a) => kg(a.szuksegesAnyagKg) },
  { cimke: 'Gyártási idő', ertek: (a) => `${szam(Math.round(a.tervezettOra))} óra` },
]

/** Fillérre pontos eurós összeg a sávba — a tulajdonos így olvassa („81 987,35 €"). */
function eurPontos(ertek: number): string {
  return `${ertek.toLocaleString('hu-HU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
}

/** Egész eurós összeg a lista aljára (a darabár hat tizedese ide sok lenne). */
function eurOsszeg(ertek: number): string {
  return `${Math.round(ertek).toLocaleString('hu-HU')} €`
}

/** Árlistás €/db, hat tizedessel. `undefined` = nem párosul árlistára → kötőjel. */
function euroDb(ertek: number | undefined): string {
  if (ertek === undefined) return '—'
  return `${ertek.toLocaleString('hu-HU', { minimumFractionDigits: 6, maximumFractionDigits: 6 })} €`
}

/**
 * A cella MÁSODIK paramétere: minden, ami nem a soron van, hanem külön
 * végpontból jön. SZÁNDÉKOSAN egy objektum, nem több pozicionális paraméter —
 * a második ilyen forrásnál (ár) a pozicionális lista már olvashatatlan lenne,
 * és minden új forrás megint minden cellát átírna.
 */
interface CellaKontextus {
  /** A rendelés VALÓS szállított összege (59. döntés) — `undefined`, ha a
   *  summary nem érhető el (jog-hiba, hálózat, betöltés). */
  szallitott?: number
  /** Árlistás darabár és munkadíj (68. döntés) — `undefined`, ha a rendelés
   *  NEM párosul árlistára. Ez nem hiány, hanem adat: nincs ára, nem ingyenes. */
  ar?: OrderPiecePrices
}

/**
 * Oszlop-azonosító → cella. A `cimke` és a sorrend az `OSZLOPOK`-ból jön; itt
 * csak az van, amit a séma nem tud megmondani: a cella osztálya és tartalma.
 *
 * A legtöbb cella a sorból él, és a kontextust figyelmen kívül hagyja.
 */
const CELLA: Record<
  OszlopId,
  { osztaly: string; ertek: (sor: Rendeles, ctx: CellaKontextus) => ReactNode }
> = {
  status: {
    osztaly: '',
    ertek: (s) => (
      <span className="pp-status" data-status={s.status}>
        {s.status}
      </span>
    ),
  },
  requiredDate: {
    osztaly: 'num',
    ertek: (s) => datumMegjelenit(s.requiredDate),
  },
  orderDate: {
    osztaly: 'num text-fg-2',
    ertek: (s) => datumMegjelenit(s.orderDate),
  },
  pickupDate: {
    osztaly: 'num text-fg-2',
    ertek: (s) => datumMegjelenit(s.pickupDate),
  },
  customer: {
    osztaly: 'text-fg-2',
    ertek: (s) => s.customerNameSnapshot || '—',
  },
  product: {
    osztaly: 'font-medium',
    ertek: (s) => s.productName || s.designation || '—',
  },
  designation: {
    osztaly: 'max-w-[220px] truncate',
    ertek: (s) => s.designation || '—',
  },
  material: { osztaly: 'text-fg-2', ertek: (s) => s.material || '—' },
  amountPc: { osztaly: 'num text-right', ertek: (s) => szam(s.amountPc) },
  // Az ár-cellák: `ar === undefined` → kötőjel, NEM nulla. A felmérés 11
  // párosítatlan rendelése valóban árazatlan, nem ingyenes. Hat tizedes,
  // magyar formátum — a v3 „Aktuális árak" oldalának alakja.
  // A `title` megmondja, MELYIK árlistából jött az ár (F4): a párosítás rövid
  // listanévre megy, tehát enélkül az iroda nem látta a forrást.
  darabar: {
    osztaly: 'num text-right',
    ertek: (_s, { ar }) => (
      <span title={ar ? `Árlista: ${ar.sourceList}` : undefined}>{euroDb(ar?.currentPerPiece)}</span>
    ),
  },
  munkadij: {
    osztaly: 'num text-right',
    ertek: (_s, { ar }) => (
      <span title={ar ? `Árlista: ${ar.sourceList}` : undefined}>{euroDb(ar?.laborPerPiece)}</span>
    ),
  },
  szallitott: {
    osztaly: 'num text-right',
    // Summary nélkül (jog-hiba, hálózati hiba, betöltés) kötőjel — NEM
    // heurisztika; betöltött summary-ban nem szereplő rendelés: 0 szállított.
    ertek: (s, { szallitott }) => {
      if (szallitott === undefined) return '—'
      // TÚLSZÁLLÍTÁS: örökölt, mennyiség nélküli jegynél a szerver a rendelt
      // darabot tekinti szállítottnak — ha a rendelt azóta csökkent, a nyers
      // tört „36 250 / 7250"-et írt, ami elsőre elrontott adatnak látszik. A
      // hátralék-számítás helyes (0), csak a MEGJELENÍTÉS zavaró: a tört a
      // rendeltnél áll meg, a többlet külön jelölésbe megy — a valós szám a
      // jelölés címkéjében marad, nem tűnik el.
      const tobblet = Number.isFinite(s.amountPc) ? Math.max(0, szallitott - s.amountPc) : 0
      return (
        <>
          {szam(tobblet > 0 ? s.amountPc : szallitott)} / {szam(s.amountPc)}
          {tobblet > 0 && (
            <span
              data-tulszallitas
              title={`Túlszállítás: valójában ${szam(szallitott)} db ment ki, ${szam(tobblet)} db-bal több a rendeltnél.`}
              className="ml-[6px] rounded-full bg-warn-soft px-[7px] py-[2px] text-[11px] font-medium text-warn"
            >
              +{szam(tobblet)}
            </span>
          )}
        </>
      )
    },
  },
  boxesCount: { osztaly: 'num text-right', ertek: (s) => szam(s.boxesCount) },
  palletsCount: {
    osztaly: 'num text-right',
    ertek: (s) => szam(s.palletsCount),
  },
  grossWeightKg: {
    osztaly: 'num text-right',
    ertek: (s) => szam(s.grossWeightKg),
  },
  requiredMaterialKg: {
    osztaly: 'num text-right',
    ertek: (s) => szam(s.requiredMaterialKg),
  },
  plannedProductionHours: {
    osztaly: 'num text-right',
    ertek: (s) => szam(s.plannedProductionHours),
  },
  ownOrderNumber: {
    osztaly: 'num text-fg-2',
    ertek: (s) => s.ownOrderNumber || '—',
  },
  orderNumber: { osztaly: 'num text-fg-2', ertek: (s) => s.orderNumber || '—' },
  notes: {
    osztaly: 'max-w-[240px] truncate text-fg-2',
    ertek: (s) => s.notes || '—',
  },
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

type PanelAllapot = { mod: 'uj' } | { mod: 'szerkesztes'; sor: Rendeles }

/** A legördülő értéke, amikor a látható oszlopok egyik mentett készlettel sem egyeznek. */
const EGYEDI = 'egyedi'

export function RendelesekPage(): ReactElement {
  // 52. döntés: a nézet az ESZKÖZÖN marad meg. Az első nyitás az aktív
  // állapotokat mutatja (`ALAP_NEZET`), utána azt, amit a felhasználó hagyott.
  const [nezet, setNezet] = useState<RendelesNezet>(nezetOlvas)
  // Az oszlop-készletek ugyanígy ESZKÖZÖNKÉNT élnek, külön kulcson: a szűrés és
  // a táblázat alakja két külön döntés, egy elrontott szűrő ne vigye magával a
  // gondosan összerakott „Alapanyag-kalkuláció" nézetet.
  const [oszlopNezet, setOszlopNezet] = useState<OszlopNezet>(oszlopokOlvas)

  function frissit(patch: Partial<RendelesNezet>): void {
    const kovetkezo = { ...nezet, ...patch }
    nezetIr(kovetkezo)
    setNezet(kovetkezo)
  }

  function oszlopokFrissit(patch: Partial<OszlopNezet>): void {
    const kovetkezo = { ...oszlopNezet, ...patch }
    oszlopokIr(kovetkezo)
    setOszlopNezet(kovetkezo)
  }

  const { data, isPending, isError, error, refetch } = useList<Rendeles>('orders', {
    q: nezet.q,
    status: nezet.allapotok.join(','),
    from: nezet.from,
    to: nezet.to,
    // A vevőszűrés is a SZERVEREN történik: így a `total` a szűrt halmazra
    // vonatkozik, és mérhető, hogy a 500-as oldal levágott-e valamit.
    customerId: nezet.vevoId,
    sort: nezet.sort,
    limit: 500,
  })
  // Rendelésenkénti VALÓS szállított összeg (59. döntés). A kulcs a
  // `delivery-notes` resource-prefixszel kezdődik, így az SSE-invalidálás
  // (24. döntés) kiállításkor automatikusan frissíti. Hibánál (pl. 403) a
  // `data` üres marad → az oszlop kötőjelet mutat, heurisztika nincs.
  const szallitasOsszesito = useQuery({
    queryKey: [...keys.resource('delivery-notes'), 'shipped-summary'],
    queryFn: () => apiFetch<Record<string, number>>('/delivery-notes/shipped-summary'),
  })
  const szallitasSummary = szallitasOsszesito.data
  // ÁR-OSZLOPOK (68. döntés). A jogot külön erőforrás adja (`price-lists`),
  // nem a lapé (`orders`) — ha nincs meg, a lekérdezés el sem indul, és a két
  // oszlop az oszlop-választóban sem jelenik meg: örökké kötőjeles oszlopot
  // nem kínálunk fel. A kulcs a `price-lists` resource-prefixszel kezdődik,
  // így az SSE-invalidálás (24. döntés) anyagár-mentéskor ezt is frissíti.
  const latArat = useCanRead('price-lists')
  const arLekerdezes = useQuery({
    queryKey: [...keys.resource('price-lists'), 'order-prices'],
    queryFn: () =>
      apiFetch<{
        prices: Record<string, OrderPiecePrices>
        parositott: number
        parositatlan: number
      }>('/price-lists/order-prices'),
    enabled: latArat,
  })
  const arak = arLekerdezes.data?.prices
  const vevok = useList<VevoOpcio>('customers', { sort: 'name', limit: 500 })
  const termekek = useList<TermekOpcio>('products', { sort: 'productName', limit: 500 })
  // Az év-választó opciói SZŰRETLEN listából jönnek: a fő lekérdezés éppen az
  // évre szűr, abból a többi év nem látszana, és nem lehetne visszaváltani.
  // ponytail: külön, szűrő nélküli lekérdezés — a TanStack ugyanazon a kulcson
  // gyorsítja, 32 sorról beszélünk. 500 fölött ennek is szerver-oldali
  // „évek" végpont kell.
  const evekLista = useList<Rendeles>('orders', {
    sort: 'requiredDate',
    limit: 500,
  })
  const vevoLista = vevok.data?.items ?? []
  const termekLista = termekek.data?.items ?? []
  const evek = evekHataridobol(evekLista.data?.items ?? [])

  const items = data?.items ?? []
  // Jog nélkül a két ár-oszlop KIESIK a látható készletből is: egy korábban
  // elmentett nézet (vagy egy szűkített jogosultság) különben örökké kötőjeles
  // oszlopot rajzolna. A MENTETT nézetet nem írjuk át — a jog visszaadásakor
  // visszajön.
  const oszlopok = latArat
    ? oszlopNezet.oszlopok
    : oszlopNezet.oszlopok.filter((id) => id !== 'darabar' && id !== 'munkadij')
  // Az összesítő a LÁTHATÓ, szűrt halmazra számol — ld. `osszesito` fejléce.
  const osszegzes = osszesito(items, oszlopok, arak)
  // A lista alatti sáv hat száma — az oszlop-választástól FÜGGETLENÜL (a v3
  // `OrdersTable` „Összesítés" sávja).
  const allomany = allomanyOsszesites(items)
  // A láb-sor felirata az ELSŐ olyan oszlopba kerül, aminek nincs végösszege —
  // különben épp egy számot takarna el. Ha minden látható oszlop szám (ritka,
  // de beállítható), akkor nincs felirat: a sort a kiemelése így is elválasztja.
  const vegosszegCimke = oszlopok.find((id) => oszlopVegosszeg(id, osszegzes) === null)
  // A rendelt érték a sávba (a tulajdonos kérése, 2026-11-10). A két mező CSAK
  // akkor születik meg, ha van ár-térkép — az pedig csak `price-lists` olvasási
  // joggal jön le (`enabled: latArat`). Jogot ez NEM ad: aki eddig nem látott
  // árat, ezután sem lát. Ami változik: akinek VAN joga, annak nem kell előbb
  // bekapcsolnia a darabár-oszlopot, hogy lássa az összeget.
  const savErtek = arak === undefined ? undefined : rendeltErtek(items, arak)
  // …és ha a szerver 500-as plafonja levágott sorokat, azt KIMONDJUK: az
  // anyagmennyiség alapján alapanyagot rendelnek, néma csonkolás nem fér bele.
  const csonkolva = data === undefined ? null : csonkolasUzenet(items.length, data.total)
  const arOszlopLatszik = oszlopok.includes('darabar') || oszlopok.includes('munkadij')
  // A legördülő MENTETT készletet mutat, ha a látható oszlopok pontosan egy
  // készlettel egyeznek. Külön „aktív id"-t nem tárolunk: két érték helyett egy,
  // és nincs mit szinkronban tartani.
  const aktivKeszlet =
    oszlopNezet.keszletek.find((k) => k.oszlopok.join(',') === oszlopok.join(',')) ?? null
  const keszletErtek =
    aktivKeszlet?.id ?? (oszlopok.join(',') === ALAP_OSZLOPOK.join(',') ? '' : EGYEDI)
  const ev = valasztottEv(nezet.from, nezet.to)
  const csakLezart =
    nezet.allapotok.length === VEG_ALLAPOTOK.length &&
    VEG_ALLAPOTOK.every((a) => nezet.allapotok.includes(a))

  const letrehoz = useCreate<Rendeles>('orders')
  const modosit = useUpdate<Rendeles>('orders')
  const torol = useRemove('orders')

  const [panel, setPanel] = useState<PanelAllapot | null>(null)
  const [urlap, setUrlap] = useState<RendelesUrlap>(URES_URLAP)
  /** A vevő megváltozott, ezért a termék-mező kiürült — figyelmeztetni kell. */
  const [termekUrult, setTermekUrult] = useState(false)
  /**
   * A KÉZZEL átírt kalkulált mezők. Amelyik ebben van, azt a darabszám vagy a
   * termék változása többé NEM írja felül némán — a felhasználó szava az utolsó.
   */
  const [kezi, setKezi] = useState<SzarmaztatottId[]>([])
  /** Az oszlop-választó panel piszkozata (`null` = zárva). */
  const [oszlopPanel, setOszlopPanel] = useState<{
    valasztott: OszlopId[]
    nev: string
  } | null>(null)

  /**
   * Újraszámolja a NEM kézi kalkulált mezőket a darabszámból és a termékből.
   *
   * Üres darabszám-mezőre nem számol: a termék kiválasztása önmagában ne írjon
   * 0-t a Dobozok mezőbe. A nem számolható mezőt (hiányzó termékadat) üresen
   * hagyja — a 0 itt HAMIS állítás volna, nem hiány.
   *
   * A db/doboz forrása a `rendelesTermek`: az űrlap RÖGZÍTETT értéke nyer, a
   * termék mai adata csak tartalék — ugyanaz a szabály, amivel a címke nyomtat.
   */
  function kalkulal(kovetkezo: RendelesUrlap, kezik: readonly SzarmaztatottId[]): RendelesUrlap {
    const darab = szamMezobol(kovetkezo.amountPc)
    if (darab === null) return kovetkezo
    const ertekek = szarmaztatott(
      darab,
      rendelesTermek(
        termekLista.find((t) => t.id === kovetkezo.productId),
        szamMezobol(kovetkezo.piecesPerBox),
      ),
      // Kézi dobozszám mellett a raklapok ARRA a számra kerekednek.
      kezik.includes('boxesCount') ? szamMezobol(kovetkezo.boxesCount) : null,
      // Kézi raklapszám mellett a bruttó súly önsúly-része is ARRA számol.
      kezik.includes('palletsCount') ? szamMezobol(kovetkezo.palletsCount) : null,
    )
    const eredmeny = { ...kovetkezo }
    for (const id of SZARMAZTATOTT) {
      if (kezik.includes(id)) continue
      eredmeny[id] = ertekek[id] === null ? '' : String(ertekek[id])
    }
    return eredmeny
  }

  /** Kalkulált mező kézi átírása — onnantól a kézi érték nyer. */
  function kalkulaltIr(id: SzarmaztatottId, ertek: string): void {
    setKezi((elozo) => (elozo.includes(id) ? elozo : [...elozo, id]))
    setUrlap({ ...urlap, [id]: ertek })
  }

  /**
   * Szerkesztésre nyitáskor: ami a tárolt sorban ELTÉR a képlettől, az kézi
   * érték volt — nem szabad egy későbbi darabszám-módosítással elmosni.
   *
   * A képlet a rendelésen RÖGZÍTETT db/dobozzal fut (`rendelesTermek`) — a
   * termék MAI értékével mérve egy képlet szerinti sor is kézinek látszana,
   * amint a terméktörzs db/doboza elmozdul (a mért 4.3.1-es hiba).
   */
  function kezikRendelesbol(sor: Rendeles): SzarmaztatottId[] {
    const ertekek = szarmaztatott(
      sor.amountPc,
      rendelesTermek(
        termekLista.find((t) => t.id === sor.productId),
        sor.piecesPerBox,
      ),
      sor.boxesCount,
      sor.palletsCount,
    )
    return SZARMAZTATOTT.filter((id) => sor[id] !== null && sor[id] !== ertekek[id])
  }

  function rendezesValt(mezo: string): void {
    frissit({ sort: nezet.sort === mezo ? `-${mezo}` : mezo })
  }

  function rendezesIkon(mezo: string): ReactElement {
    if (nezet.sort === mezo) return <CaretUp size={12} />
    if (nezet.sort === `-${mezo}`) return <CaretDown size={12} />
    return <CaretUpDown size={12} className="text-fg-2" />
  }

  function allapotValt(allapot: RendelesAllapot): void {
    const bent = nezet.allapotok.includes(allapot)
    const kovetkezo = bent
      ? nezet.allapotok.filter((a) => a !== allapot)
      : [...nezet.allapotok, allapot]
    frissit({ allapotok: allapotokRendezve(kovetkezo) })
  }

  /** „Lezártak" — a Kiszállítva/Számlázva pár, és vissza az aktív alapnézetre. */
  function lezartakValt(): void {
    frissit({ allapotok: [...(csakLezart ? AKTIV_ALLAPOTOK : VEG_ALLAPOTOK)] })
  }

  function oszlopKeszletValaszt(id: string): void {
    if (id === EGYEDI) return
    const keszlet = oszlopNezet.keszletek.find((k) => k.id === id)
    oszlopokFrissit({
      oszlopok: keszlet ? keszlet.oszlopok : [...ALAP_OSZLOPOK],
    })
  }

  function oszlopPanelMentes(): void {
    if (oszlopPanel === null || oszlopPanel.valasztott.length === 0) return
    const nev = oszlopPanel.nev.trim()
    const oszlopok = oszlopokRendezve(oszlopPanel.valasztott)
    // Név nélkül csak a látható oszlopok változnak — a készlet-mentés opcionális.
    const keszletek =
      nev === ''
        ? oszlopNezet.keszletek
        : [
            ...oszlopNezet.keszletek.filter((k) => k.nev !== nev),
            { id: `${Date.now()}`, nev, oszlopok },
          ]
    oszlopokFrissit({ oszlopok, keszletek })
    setOszlopPanel(null)
  }

  function ujRendelesIndit(): void {
    setUrlap({ ...URES_URLAP, customerId: nezet.vevoId })
    setTermekUrult(false)
    setKezi([])
    setPanel({ mod: 'uj' })
  }

  function szerkesztesIndit(sor: Rendeles): void {
    const betoltott = urlapRendelesbol(sor)
    // Az ÜRESEN hagyott kalkulált mezők megnyitáskor kitöltődnek; a kitöltöttet
    // (kézi vagy képlet szerinti) ehhez a híváshez kézinek tekintjük, tehát egy
    // meglévő érték SOHA nem íródik át. Enélkül a bruttó súly csak akkor jelenne
    // meg a régi rendeléseken, ha a felhasználó újra beírja a darabszámot — a
    // 6427-es rendelések így egy mentéssel kapnak súlyt.
    setUrlap(kalkulal(betoltott, SZARMAZTATOTT.filter((id) => betoltott[id] !== '')))
    setTermekUrult(false)
    setKezi(kezikRendelesbol(sor))
    setPanel({ mod: 'szerkesztes', sor })
  }

  /** A termék a vevőhöz tartozik: vevő-váltáskor a termék-mező ürül. */
  function vevoValtas(vevoId: string): void {
    setTermekUrult(urlap.productId !== '' && vevoId !== urlap.customerId)
    setUrlap({ ...urlap, customerId: vevoId, productId: '' })
  }

  const termekOpciok = termekLista.filter((t) => t.customerId === urlap.customerId)

  const vevoElemek: KeresoElem[] = vevoLista.map((v) => ({ id: v.id, cimke: v.name }))
  // A FŐ felirat a RAJZSZÁM (a tulajdonos szabálya, ld. `termekCimke`), a
  // megnevezés mellé kerül. Keresni a `KeresoValaszto` mind a kettőben keres.
  const termekElemek: KeresoElem[] = termekOpciok.map((t) => ({
    id: t.id,
    cimke: termekCimke(t),
    mellek: termekMellek(t),
  }))

  // 8. visszajelzési pont: a csak-olvasó szerep NE kapja meg az írás-felületet.
  // A `read` szint a listát és a szerkesztő MEGTEKINTÉSÉT engedi; az új elem, a
  // Mentés és a Törlés `write`-ot kér. A gát a gombokon ÉS a kezelőkben is ott
  // van — a törlésnél a jogosultság-ellenőrzés a `window.confirm` ELŐTT fut,
  // hogy ne kérdezzünk rá egy műveletre, amit úgyis elutasítunk.
  const irhat = useCanWrite('orders')

  function mentes(): void {
    if (!irhat) return
    // Mindkét hivatkozás NOT NULL a sémában — enélkül a szerver 409-cel
    // (idegenkulcs) utasítana el, ezért a gomb addig tiltott.
    if (urlap.customerId === '' || urlap.productId === '') return
    const vevo = vevoLista.find((v) => v.id === urlap.customerId)
    const termek = termekOpciok.find((t) => t.id === urlap.productId)
    const patch: Record<string, unknown> = {
      customerId: urlap.customerId,
      customerNameSnapshot: vevo?.name ?? '',
      productId: urlap.productId,
      // A termék AZONOSÍTÓJA kerül a pillanatképbe: rajzszám, tartalékban a
      // név (a tulajdonos szabálya, a v3 is így mentett). Ez látszik a lista
      // „Termék" oszlopában, ezen keres a `?q=`, és ez megy a szállítólevélre
      // és a CMR-re a `{{productName}}` helyőrzőn. A választó „(névtelen
      // termék)" felirata SOHA nem kerülhet ide — ld. `termekAzonosito`.
      productName: termek === undefined ? '' : termekAzonosito(termek),
      designation: urlap.designation.trim(),
      ownOrderNumber: urlap.ownOrderNumber.trim(),
      orderNumber: urlap.orderNumber.trim(),
      material: urlap.material,
      // `amount_pc` NOT NULL DEFAULT 0 — itt az üres mező tényleg 0.
      amountPc: szamMezobol(urlap.amountPc) ?? 0,
      orderDate: urlap.orderDate,
      requiredDate: urlap.requiredDate,
      pickupDate: urlap.pickupDate,
      boxesCount: szamMezobol(urlap.boxesCount),
      palletsCount: szamMezobol(urlap.palletsCount),
      grossWeightKg: szamMezobol(urlap.grossWeightKg),
      plannedProductionHours: szamMezobol(urlap.plannedProductionHours),
      requiredMaterialKg: szamMezobol(urlap.requiredMaterialKg),
      // A rögzített db/doboz. Üres mezőre `null` megy: új rendelésen a szerver
      // `beforeCreate` horga fagyasztja be a termék mai értékét; meglévőn a
      // kiürítés szándékos — a címke a termékre esik vissza.
      piecesPerBox: szamMezobol(urlap.piecesPerBox),
      status: urlap.status,
      notes: urlap.notes,
    }
    if (panel?.mod === 'uj') {
      letrehoz.mutate(patch, { onSuccess: () => setPanel(null) })
    } else if (panel?.mod === 'szerkesztes') {
      modosit.mutate(
        { alap: panel.sor, patch },
        {
          onSuccess: () => {
            setPanel(null)
            // A szállított összeg SZÁRMAZTATOTT: örökölt (mennyiség nélküli)
            // jegynél a szerver a RENDELT mennyiséget adja szállítottnak, így
            // az `amountPc` átírása a summary-t is elmozdítja. A `useUpdate`
            // csak az `orders` kulcsot dobja el, ezért a jegy-összesítőt itt
            // kell invalidálni — enélkül a lista és a panel hátraléka a
            // bepiszkolt cache-ből hamis számot mutat (élőben: M261019).
            void queryClient.invalidateQueries({
              queryKey: [...keys.resource('delivery-notes'), 'shipped-summary'],
            })
          },
        },
      )
    }
  }

  function torlesIndit(sor: Rendeles): void {
    if (!irhat) return
    const cim = sor.ownOrderNumber || sor.orderNumber || sor.productName || 'a rendelést'
    const biztos = window.confirm(`Biztosan törlöd: „${cim}"? A rendelés a Lomtárba kerül.`)
    if (!biztos) return
    torol.mutate(sor.id, { onSuccess: () => setPanel(null) })
  }

  const mentesTiltva =
    urlap.customerId === '' ||
    urlap.productId === '' ||
    letrehoz.isPending ||
    modosit.isPending

  const szurve =
    nezet.q !== '' ||
    nezet.vevoId !== '' ||
    nezet.from !== '' ||
    nezet.to !== '' ||
    nezet.allapotok.length > 0

  const rendeltDb = szamMezobol(urlap.amountPc) ?? 0
  // A szállított forrása a GET /delivery-notes/shipped-summary (59. döntés) —
  // örökölt, mennyiség nélküli jegy = teljes szállítás, a CMR kimarad. Az
  // elavult `orders.delivery_note` héj-mező nem forrás többé.
  const szallitottDb =
    panel?.mod === 'szerkesztes' ? (szallitasSummary?.[panel.sor.id] ?? 0) : 0

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex flex-wrap items-center gap-[10px]">
        <div className="relative">
          <MagnifyingGlass
            size={15}
            className="pointer-events-none absolute top-1/2 left-[11px] -translate-y-1/2 text-fg-2"
          />
          <input
            value={nezet.q}
            onChange={(e) => frissit({ q: e.target.value })}
            placeholder="Keresés rendelési szám, megnevezés vagy termék szerint…"
            aria-label="Rendelések keresése"
            className={`${FLD} min-w-[300px] pl-[32px]`}
          />
        </div>
        <select
          value={nezet.vevoId}
          onChange={(e) => frissit({ vevoId: e.target.value })}
          aria-label="Szűrés vevő szerint"
          className={FLD}
        >
          <option value="">Minden vevő</option>
          {vevoLista.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
        {/* Év-választó: a `?from=&to=` határidő-szűrőt állítja, hogy a SZERVER
            szűrjön. A kézi tartomány marad mellette. */}
        <select
          value={ev}
          onChange={(e) => frissit(evTartomany(e.target.value))}
          aria-label="Szűrés év szerint"
          className={`${FLD} num`}
        >
          <option value="">Minden év</option>
          {evek.map((e) => (
            <option key={e} value={e}>
              {e}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-[6px] text-[13px] text-fg-2">
          Határidő
          <input
            type="date"
            value={nezet.from}
            onChange={(e) => frissit({ from: e.target.value })}
            aria-label="Határidő ettől"
            className={`${FLD} num`}
          />
          –
          <input
            type="date"
            value={nezet.to}
            onChange={(e) => frissit({ to: e.target.value })}
            aria-label="Határidő eddig"
            className={`${FLD} num`}
          />
        </label>
        <div className="flex-1" />
        <span className="text-[13px] text-fg-2">
          {data ? `${items.length}${csonkolva === null ? '' : ` / ${data.total}`} rendelés` : ''}
        </span>
        {irhat && (
          <button type="button" onClick={ujRendelesIndit} className={BTN}>
            <Plus size={16} />
            Új rendelés
          </button>
        )}
      </div>

      {/* Állapot-szűrő: több is bejelölhető, üres kijelölés = minden állapot. */}
      <div className="flex flex-wrap items-center gap-[7px]">
        {RENDELES_ALLAPOTOK.map((allapot) => {
          const aktiv = nezet.allapotok.includes(allapot)
          return (
            <button
              key={allapot}
              type="button"
              onClick={() => allapotValt(allapot)}
              aria-pressed={aktiv}
              className={`pp-status cursor-pointer ${aktiv ? '' : 'opacity-40'}`}
              data-status={allapot}
            >
              {allapot}
            </button>
          )
        })}
        {nezet.allapotok.length === 0 && (
          <span className="text-[12px] text-fg-2">minden állapot</span>
        )}
        {/* Gyorsgomb a lezárt rendelésekhez: a 32-ből 22 ilyen, és eddig hat
            kattintás kellett hozzájuk. */}
        <button
          type="button"
          onClick={lezartakValt}
          aria-pressed={csakLezart}
          className={`${BTN2} ${csakLezart ? 'border-brand text-brand' : ''}`}
        >
          <Archive size={15} />
          {csakLezart ? 'Vissza az aktívakhoz' : 'Lezártak'}
        </button>

        <div className="flex-1" />

        {/* Oszlop-készletek (4. pont): a mentettek legördülőben, a szerkesztő
            az „Oszlopok…" gombon. */}
        <select
          value={keszletErtek}
          onChange={(e) => oszlopKeszletValaszt(e.target.value)}
          aria-label="Oszlop-készlet"
          className={FLD}
        >
          <option value="">Alap oszlopok</option>
          {oszlopNezet.keszletek.map((k) => (
            <option key={k.id} value={k.id}>
              {k.nev}
            </option>
          ))}
          {keszletErtek === EGYEDI && (
            <option value={EGYEDI}>Egyedi ({oszlopok.length} oszlop)</option>
          )}
        </select>
        <button
          type="button"
          onClick={() =>
            setOszlopPanel({
              valasztott: [...oszlopok],
              nev: aktivKeszlet?.nev ?? '',
            })
          }
          className={BTN2}
        >
          <Columns size={15} />
          Oszlopok…
        </button>
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              {oszlopok.map((id) => {
                const cimke = OSZLOPOK.find((o) => o.id === id)?.cimke ?? id
                // Rendezni csak azon lehet, amit a SZERVER `sortable`-je tud —
                // és a mező nem mindig az oszlop azonosítója (Vevő, Termék).
                const mezo = rendezesiMezo(id)
                return (
                  <th key={id} className={TH}>
                    {mezo !== null ? (
                      <button
                        type="button"
                        onClick={() => rendezesValt(mezo)}
                        className="inline-flex items-center gap-[5px]"
                      >
                        {cimke} {rendezesIkon(mezo)}
                      </button>
                    ) : (
                      cimke
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {isPending || isError || items.length === 0 ? (
              <TablaAllapotSor
                colSpan={oszlopok.length}
                isLoading={isPending}
                error={error}
                uresSzoveg={
                  szurve
                    ? 'Nincs a szűrésnek megfelelő rendelés.'
                    : // A gombra csak írás-joggal hivatkozunk — a csak-olvasó nem is látja.
                      irhat
                      ? 'Még nincs rendelés — hozz létre egyet az Új rendelés gombbal.'
                      : 'Még nincs rendelés.'
                }
                refetch={refetch}
              />
            ) : (
              // 6. pont: az EGÉSZ sor viseli az állapot színét (`pp-row`,
              // `tokens.css`) — a csíkozás helyébe lép, mert a kettő együtt
              // hazudna: a páros/páratlan árnyalat elmosná az állapotot.
              items.map((sor) => (
                <tr
                  key={sor.id}
                  onClick={() => szerkesztesIndit(sor)}
                  className="pp-row cursor-pointer"
                  data-status={sor.status}
                >
                  {oszlopok.map((id) => (
                    <td key={id} className={`${TD} ${CELLA[id].osztaly}`}>
                      {CELLA[id].ertek(sor, {
                        szallitott:
                          szallitasSummary === undefined
                            ? undefined
                            : (szallitasSummary[sor.id] ?? 0),
                        ar: arak?.[sor.id],
                      })}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
          {/* VÉGÖSSZEG A LISTA VÉGÉN, az oszlop alatt (a tulajdonos választása
              a mockupból, 2026-11-10). A lista alatti SÁVVAL együtt él, nem
              helyette: a sáv mindig ugyanazt a hat-nyolc számot mutatja, ez a
              sor viszont a ÉPPEN LÁTHATÓ oszlopok alá írja az összeget.

              A csonkolás-figyelmeztetés itt nincs megismételve: a sáv
              `sticky`, tehát a képernyőn van akkor is, amikor ide leérünk. */}
          {items.length > 0 && (
            <tfoot>
              <tr className="bg-panel font-medium">
                {oszlopok.map((id) => {
                  const vegosszeg = oszlopVegosszeg(id, osszegzes)
                  return (
                    <td
                      key={id}
                      className={`${TD} border-t-2 border-border ${
                        vegosszeg === null ? '' : 'num text-right text-brand-ink'
                      }`}
                    >
                      {id === vegosszegCimke ? 'Összesen' : vegosszeg === null ? '' : szam(vegosszeg)}
                    </td>
                  )
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* A csonkolás-figyelmeztetés az összecsukható összesítőn KÍVÜL áll: egy
          csukott `<details>`-ben elrejtve pont az nem érné el a felhasználót,
          akinek szól. */}
      {csonkolva !== null && (
        <p
          role="alert"
          className="rounded-[var(--radius-lg)] border border-bad bg-bad-soft px-[14px] py-[10px] text-[13px] font-medium text-bad"
        >
          {csonkolva}
        </p>
      )}

      {/* PÁROSÍTATLAN-JELZÉS (68. döntés): a szám a végpont `parositatlan`
          mezőjéből jön — a SZERVER számolja a TELJES rendelés-halmazon, nem a
          kliens becsli meg a térképből hiányzó kulcsokból (a lista szűrve van).
          Csak akkor szólunk, ha az ár-oszlopok látszanak: különben egy nem
          kért adat hiányáról panaszkodnánk. */}
      {arOszlopLatszik && (arLekerdezes.data?.parositatlan ?? 0) > 0 && (
        <p className="rounded-[var(--radius-lg)] border border-warn bg-warn-soft px-[14px] py-[10px] text-[13px] text-warn">
          <strong>
            Az összes rendelés közül {arLekerdezes.data?.parositatlan} nem
            párosul árlistára
          </strong>{' '}
          — nem csak a most szűrt sorok közül. Ezeknél a darabár és a munkadíj
          üres. A párosítás a vevőnév és a rajzszám alapján megy; ami nincs a
          vevő árlistáján, annak nincs szerződéses darabára.
        </p>
      )}

      {/* 5. pont: összesítő a lista ALJÁN. Natív `<details>` — összecsukható
          állapot JavaScript nélkül.
          NYITVA nyit (2026-11-10): csukva a tulajdonos nem találta meg, a
          visszajelzése erre „Korábban az alján volt összesítő. az most
          hiányzik" volt. Összecsukni továbbra is lehet, csak nem az a kezdet. */}
      <details open className="rounded-[var(--radius-lg)] border border-border bg-surface">
        <summary className="flex cursor-pointer items-center gap-[8px] px-[14px] py-[10px] text-[13px]">
          <ChartBar size={15} className="text-fg-2" />
          <span className="font-medium">Rendelésállomány összesítő</span>
          <span className="num text-fg-2">
            {osszegzes.osszesen.db} rendelés ·{' '}
            {osszegzes.osszesen.mennyiseg.toLocaleString('hu-HU')} db
          </span>
          <span className={`text-[12px] ${csonkolva === null ? 'text-fg-2' : 'font-medium text-bad'}`}>
            {csonkolva === null ? '— a szűrt sorokra' : `— CSAK az első ${items.length} sorra!`}
          </span>
        </summary>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-panel">
              <tr>
                <th className={TH}>Állapot</th>
                <th className={`${TH} text-right`}>Rendelések</th>
                <th className={`${TH} text-right`}>Mennyiség (db)</th>
                {osszegzes.extraOszlopok.map((o) => (
                  <th key={o.id} className={`${TH} text-right`}>
                    {o.cimke}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {osszegzes.soronkent.map((sor) => (
                <tr key={sor.allapot} className="pp-row" data-status={sor.allapot}>
                  <td className={TD}>
                    <span className="pp-status" data-status={sor.allapot}>
                      {sor.allapot}
                    </span>
                  </td>
                  <td className={`${TD} num text-right`}>{sor.db}</td>
                  <td className={`${TD} num text-right font-medium`}>
                    {sor.mennyiseg.toLocaleString('hu-HU')}
                  </td>
                  {sor.extrak.map((ertek, i) => (
                    <td key={osszegzes.extraOszlopok[i].id} className={`${TD} num text-right`}>
                      {ertek.toLocaleString('hu-HU')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-panel font-medium">
                <td className={TD}>Összesen</td>
                <td className={`${TD} num text-right`}>{osszegzes.osszesen.db}</td>
                <td className={`${TD} num text-right text-brand-ink`}>
                  {osszegzes.osszesen.mennyiseg.toLocaleString('hu-HU')}
                </td>
                {osszegzes.osszesen.extrak.map((ertek, i) => (
                  <td
                    key={osszegzes.extraOszlopok[i].id}
                    className={`${TD} num text-right text-brand-ink`}
                  >
                    {ertek.toLocaleString('hu-HU')}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
        {/* RENDELT ÉRTÉK (68. döntés). A záró tagmondat NEM díszítés: enélkül a
            szám a teljes szűrt halmazénak látszana, pedig csak a párosuló
            rendelésekre igaz. */}
        {osszegzes.ertek !== undefined && (
          <p className="border-t border-border px-[14px] py-[10px] text-[13px]">
            Rendelt érték:{' '}
            <span className="num font-medium text-brand-ink">
              {eurOsszeg(osszegzes.ertek.osszeg)}
            </span>{' '}
            <span className="text-fg-2">
              (ebből munkadíj {eurOsszeg(osszegzes.ertek.munkadij)}) —{' '}
              {osszegzes.ertek.parositott} párosuló rendelésre
              {osszegzes.ertek.parositatlan > 0 &&
                `, ${osszegzes.ertek.parositatlan} sor árlista nélkül`}
            </span>
          </p>
        )}
      </details>

      {/* ÁLLOMÁNY-ÖSSZESÍTŐ SÁV — a v3 `OrdersTable` „Összesítés" sávja
          (a tulajdonos hiánya, 2026-11-10). Három dolog benne szándékos:

          - `sticky bottom-0`: a görgetés aljához tapad, ezért 500 soros
            listánál is LÁTSZIK. A v3-ban `fixed` volt; a v4-ben a görgetés az
            `AppShell` `<main>`-jében van, ott a `sticky` ugyanazt adja, de nem
            lóg rá az oldalsávra.
          - Mind a hat szám MINDIG kiíródik, az oszlop-választástól függetlenül
            — ezt a szállítás és az anyagrendelés tervezéséhez nézik.
          - A csonkolás itt is ki van mondva: a megvágott halmaz összege némán
            kevesebb lenne, pedig ez alapján rendelnek alapanyagot. */}
      {items.length > 0 && (
        <div className="sticky bottom-0 z-10 rounded-[var(--radius-lg)] border border-border border-t-2 bg-panel px-[14px] py-[11px] shadow-[0_-2px_8px_rgba(0,0,0,0.06)]">
          <p className="mb-[9px] text-[13px] font-semibold">
            Összesítés{' '}
            <span
              className={`font-normal ${csonkolva === null ? 'text-fg-2' : 'font-medium text-bad'}`}
            >
              {csonkolva === null
                ? `— ${szam(allomany.db)} szűrt rendelés`
                : `— CSAK az első ${szam(items.length)} rendelésre!`}
            </span>
          </p>
          <div
            className={`grid grid-cols-2 gap-[14px] md:grid-cols-3 ${
              savErtek === undefined ? 'lg:grid-cols-6' : 'lg:grid-cols-4'
            }`}
          >
            {[
              ...SAV_MEZOK.map((m) => ({ cimke: m.cimke, szamjegy: m.ertek(allomany) })),
              // A „8/10 áras" nem díszítés: a rendelt érték CSAK a párosuló
              // sorokra igaz. Enélkül a szám a teljes szűrt halmazénak
              // látszana, pedig ami nincs a vevő árlistáján, annak nincs
              // szerződéses ára — nem nulla.
              ...(savErtek === undefined
                ? []
                : [
                    {
                      cimke: 'Rendelt érték',
                      szamjegy: eurPontos(savErtek.osszeg),
                      also: `${szam(savErtek.parositott)}/${szam(savErtek.parositott + savErtek.parositatlan)} áras`,
                      hianyos: savErtek.parositatlan > 0,
                    },
                    { cimke: 'Rendelt munkadíj', szamjegy: eurPontos(savErtek.munkadij) },
                  ]),
            ].map((mezo) => (
              <div key={mezo.cimke}>
                <p className="text-[11px] text-fg-2">{mezo.cimke}</p>
                <p className="num text-[19px] font-bold text-brand-ink">{mezo.szamjegy}</p>
                {'also' in mezo && mezo.also !== undefined && (
                  <p className={`num text-[10px] ${mezo.hianyos === true ? 'text-warn' : 'text-fg-2'}`}>
                    {mezo.also}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <OldalsavPanel
        open={panel !== null}
        onClose={() => setPanel(null)}
        title={
          panel?.mod === 'szerkesztes'
            ? panel.sor.ownOrderNumber || panel.sor.orderNumber || 'Rendelés'
            : 'Új rendelés'
        }
        footer={
          <div className="flex items-center gap-[10px]">
            {panel?.mod === 'szerkesztes' && irhat && (
              <button
                type="button"
                onClick={() => panel.mod === 'szerkesztes' && torlesIndit(panel.sor)}
                disabled={torol.isPending}
                className={BTN2}
              >
                <Trash size={15} />
                Törlés
              </button>
            )}
            <div className="flex-1" />
            <button type="button" onClick={() => setPanel(null)} className={BTN2}>
              Mégse
            </button>
            {irhat && (
              <button type="button" onClick={mentes} disabled={mentesTiltva} className={BTN}>
                Mentés
              </button>
            )}
          </div>
        }
      >
        <div className="flex flex-col gap-[20px]">
          <Csoport cim="Alapadatok">
            {/* 1–2. pont: gépeléssel szűkítő választók a natív `<select>` helyett. */}
            <Mezo label="Vevő">
              <KeresoValaszto
                elemek={vevoElemek}
                ertek={urlap.customerId}
                onValaszt={vevoValtas}
                ariaLabel="Vevő"
                placeholder="Válassz vevőt — gépelj a kereséshez…"
                uresSzoveg="Nincs ilyen nevű vevő."
              />
            </Mezo>
            <Mezo label="Termék">
              <KeresoValaszto
                elemek={termekElemek}
                ertek={urlap.productId}
                onValaszt={(id) => {
                  setTermekUrult(false)
                  // Termék-váltáskor az ÚJ termék mai db/doboza a rögzítendő
                  // érték — ugyanaz, amit a szerver `beforeUpdate` horga tenne.
                  setUrlap(
                    kalkulal(
                      {
                        ...urlap,
                        productId: id,
                        piecesPerBox: szamMezobe(
                          termekLista.find((t) => t.id === id)?.piecesPerBox ?? null,
                        ),
                      },
                      kezi,
                    ),
                  )
                }}
                disabled={urlap.customerId === ''}
                ariaLabel="Termék"
                placeholder={
                  urlap.customerId === ''
                    ? 'Előbb válassz vevőt…'
                    : termekElemek.length === 0
                      ? 'Ehhez a vevőhöz nincs termék'
                      : 'Válassz terméket — név vagy rajzszám…'
                }
                uresSzoveg="Nincs ilyen termék — próbáld a rajzszámmal."
              />
            </Mezo>
            {termekUrult && (
              <p
                role="status"
                className="flex items-center gap-[6px] text-[12px] font-medium text-warn"
              >
                <Warning size={14} />
                Vevőt váltottál — a termék kiürült, válassz újat az új vevő termékei közül.
              </p>
            )}
            <Mezo label="Megnevezés">
              <input
                value={urlap.designation}
                onChange={(e) => setUrlap({ ...urlap, designation: e.target.value })}
                className={FLD}
              />
            </Mezo>
            <div className="grid grid-cols-2 gap-[10px]">
              <Mezo label="Saját rendelési szám">
                <input
                  value={urlap.ownOrderNumber}
                  onChange={(e) => setUrlap({ ...urlap, ownOrderNumber: e.target.value })}
                  className={`${FLD} num`}
                />
              </Mezo>
              <Mezo label="Vevő rendelési száma">
                <input
                  value={urlap.orderNumber}
                  onChange={(e) => setUrlap({ ...urlap, orderNumber: e.target.value })}
                  className={`${FLD} num`}
                />
              </Mezo>
            </div>
            <Mezo label="Anyag">
              <input
                value={urlap.material}
                onChange={(e) => setUrlap({ ...urlap, material: e.target.value })}
                className={FLD}
              />
            </Mezo>
          </Csoport>

          <Csoport cim="Mennyiség és határidő">
            <div className="grid grid-cols-2 gap-[10px]">
              <Mezo label="Mennyiség (db)">
                <input
                  type="number"
                  value={urlap.amountPc}
                  onChange={(e) => setUrlap(kalkulal({ ...urlap, amountPc: e.target.value }, kezi))}
                  className={`${FLD} num`}
                />
              </Mezo>
              <Mezo label="Rendelés dátuma">
                <input
                  type="date"
                  value={urlap.orderDate}
                  onChange={(e) => setUrlap({ ...urlap, orderDate: e.target.value })}
                  className={`${FLD} num`}
                />
              </Mezo>
            </div>
            <div className="grid grid-cols-2 gap-[10px]">
              <Mezo label="Határidő">
                <input
                  type="date"
                  value={urlap.requiredDate}
                  onChange={(e) => setUrlap({ ...urlap, requiredDate: e.target.value })}
                  className={`${FLD} num`}
                />
              </Mezo>
              <Mezo label="Átvétel">
                <input
                  type="date"
                  value={urlap.pickupDate}
                  onChange={(e) => setUrlap({ ...urlap, pickupDate: e.target.value })}
                  className={`${FLD} num`}
                />
              </Mezo>
            </div>
            {panel?.mod === 'szerkesztes' && (
              <p className="text-[12px] text-fg-2">
                Hátralék:{' '}
                <span className="num font-medium text-fg">{hatralek(rendeltDb, szallitottDb)}</span>{' '}
                db — a kiállított szállítólevelek valós mennyiségeiből számolva (örökölt,
                mennyiség nélküli jegy teljes szállításnak számít).
              </p>
            )}
          </Csoport>

          <Csoport cim="Csomagolás">
            <div className="grid grid-cols-2 gap-[10px]">
              {/* A rendelésre RÖGZÍTETT érték — a címke ebből nyomtat, az űrlap
                  ebből számol. Termék-váltás a termék mai értékére állítja;
                  kézzel átírva a rendelésé marad. A 0005 migráció által üresen
                  hagyott 10 sor ITT tölthető ki. */}
              <Mezo label="Db/doboz (rendelésen rögzített)">
                <input
                  type="number"
                  value={urlap.piecesPerBox}
                  onChange={(e) =>
                    setUrlap(kalkulal({ ...urlap, piecesPerBox: e.target.value }, kezi))
                  }
                  className={`${FLD} num`}
                />
              </Mezo>
              <Mezo label="Dobozok">
                <input
                  type="number"
                  value={urlap.boxesCount}
                  onChange={(e) => kalkulaltIr('boxesCount', e.target.value)}
                  className={`${FLD} num`}
                />
              </Mezo>
              <Mezo label="Raklapok">
                <input
                  type="number"
                  value={urlap.palletsCount}
                  onChange={(e) => kalkulaltIr('palletsCount', e.target.value)}
                  className={`${FLD} num`}
                />
              </Mezo>
              <Mezo label="Bruttó súly (kg)">
                <input
                  type="number"
                  value={urlap.grossWeightKg}
                  onChange={(e) => kalkulaltIr('grossWeightKg', e.target.value)}
                  className={`${FLD} num`}
                />
              </Mezo>
            </div>
            <p className="text-[12px] text-fg-2">
              A Dobozok, a Raklapok, a Szükséges anyag és a Bruttó súly a darabszámból, a
              rögzített db/dobozból és a termékből számolódik — átírhatod, és onnantól a kézi
              érték marad. A tervezett óra kézi mező.
            </p>
          </Csoport>

          <Csoport cim="Gyártás">
            <div className="grid grid-cols-2 gap-[10px]">
              <Mezo label="Tervezett óra">
                <input
                  type="number"
                  value={urlap.plannedProductionHours}
                  onChange={(e) => setUrlap({ ...urlap, plannedProductionHours: e.target.value })}
                  className={`${FLD} num`}
                />
              </Mezo>
              <Mezo label="Szükséges anyag (kg)">
                <input
                  type="number"
                  value={urlap.requiredMaterialKg}
                  onChange={(e) => kalkulaltIr('requiredMaterialKg', e.target.value)}
                  className={`${FLD} num`}
                />
              </Mezo>
            </div>
          </Csoport>

          <Csoport cim="Állapot és jegyzet">
            <Mezo label="Állapot">
              <select
                value={urlap.status}
                onChange={(e) =>
                  setUrlap({ ...urlap, status: e.target.value as RendelesAllapot })
                }
                className={FLD}
              >
                {RENDELES_ALLAPOTOK.map((allapot) => (
                  <option key={allapot} value={allapot}>
                    {allapot}
                  </option>
                ))}
              </select>
            </Mezo>
            <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
              Megjegyzés
              <textarea
                value={urlap.notes}
                rows={3}
                onChange={(e) => setUrlap({ ...urlap, notes: e.target.value })}
                className="rounded-[9px] border border-border-2 bg-surface px-3 py-2 text-[14px]"
              />
            </label>
          </Csoport>
        </div>
      </OldalsavPanel>

      {/* Oszlop-választó — a ház panelje, ugyanaz, mint a szerkesztőé. */}
      <OldalsavPanel
        open={oszlopPanel !== null}
        onClose={() => setOszlopPanel(null)}
        title="Oszlopok"
        footer={
          <div className="flex items-center gap-[10px]">
            <button
              type="button"
              onClick={() => setOszlopPanel({ valasztott: [...ALAP_OSZLOPOK], nev: '' })}
              className={BTN2}
            >
              Alaphelyzet
            </button>
            <div className="flex-1" />
            <button type="button" onClick={() => setOszlopPanel(null)} className={BTN2}>
              Mégse
            </button>
            <button
              type="button"
              onClick={oszlopPanelMentes}
              disabled={oszlopPanel !== null && oszlopPanel.valasztott.length === 0}
              className={BTN}
            >
              Alkalmaz
            </button>
          </div>
        }
      >
        {oszlopPanel !== null && (
          <div className="flex flex-col gap-[20px]">
            <Csoport cim="Látható oszlopok">
              {OSZLOPOK.filter(
                (o) => latArat || (o.id !== 'darabar' && o.id !== 'munkadij'),
              ).map((o) => (
                <label key={o.id} className="flex items-center gap-[9px] text-[14px]">
                  <input
                    type="checkbox"
                    checked={oszlopPanel.valasztott.includes(o.id)}
                    onChange={() =>
                      setOszlopPanel({
                        ...oszlopPanel,
                        valasztott: oszlopokRendezve(
                          oszlopPanel.valasztott.includes(o.id)
                            ? oszlopPanel.valasztott.filter((id) => id !== o.id)
                            : [...oszlopPanel.valasztott, o.id],
                        ),
                      })
                    }
                  />
                  {o.cimke}
                </label>
              ))}
              {oszlopPanel.valasztott.length === 0 && (
                <p role="status" className="text-[12px] font-medium text-warn">
                  Legalább egy oszlop kell.
                </p>
              )}
            </Csoport>

            <Csoport cim="Mentés készletként">
              <Mezo label="Készlet neve">
                <input
                  value={oszlopPanel.nev}
                  onChange={(e) => setOszlopPanel({ ...oszlopPanel, nev: e.target.value })}
                  placeholder="pl. Alapanyag-kalkuláció"
                  className={FLD}
                />
              </Mezo>
              <p className="text-[12px] text-fg-2">
                Név nélkül csak a látható oszlopok változnak. Meglévő névre mentve a készlet
                felülíródik. A készletek ezen az eszközön maradnak meg.
              </p>
              {oszlopNezet.keszletek.map((k) => (
                <div key={k.id} className="flex items-center gap-[8px] text-[13px]">
                  <span className="flex-1">
                    {k.nev} <span className="num text-fg-2">({k.oszlopok.length})</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      oszlopokFrissit({
                        keszletek: oszlopNezet.keszletek.filter((x) => x.id !== k.id),
                      })
                    }
                    aria-label={`${k.nev} készlet törlése`}
                    className={BTN2}
                  >
                    <Trash size={14} />
                  </button>
                </div>
              ))}
            </Csoport>
          </div>
        )}
      </OldalsavPanel>
    </div>
  )
}
