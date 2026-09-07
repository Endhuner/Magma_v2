/**
 * `/` — Kezdőlap: műszak-áttekintő irányítópult (11. terv 1. feladat).
 *
 * Ez az első képernyő belépéskor (admin és megtekintő; az operátoré marad a
 * `/gyartas`, `defaultPathFor`).
 *
 * SZABÁLY (nincs új összesítő végpont): a lap a MÁR MEGLÉVŐ, a felhasználó
 * által amúgy is hívható végpontokból áll össze KLIENS-OLDALON
 * (`/production/overview`, `/shifts`, `/orders`,
 * `/delivery-notes/shipped-summary`, `/inventory`, `/maintenance`,
 * `/machines`, `/delivery-notes`). Így a jogosultság automatikusan
 * érvényesül — egy összesítő végpont ÚJ adatszivárgási felület lenne, aminek
 * saját mátrix-sort és saját szűrést kellene kitalálni.
 *
 * SZABÁLY (kártyánkénti jogosultság): minden kártya SAJÁT KOMPONENS, és csak
 * akkor kerül a fába, ha a `useLevels()` szerint van olvasási jog a hozzá
 * tartozó erőforrásra. Nem elrendezés, hanem hozzáférés: a kártya nem is
 * mountol, tehát a lekérdezése el sem indul — nincs 403-zuhatag a hálózat-
 * fülön, és nincs felvillanó szám sem. Amíg a szintek nincsenek meg, semmi
 * nem renderel (`useLevels()` zárva-bukása).
 *
 * SSE: a kártyák a MEGLÉVŐ query-kulcsokat használják (`production-overview`,
 * `shifts`, `orders`, `inventory`, `maintenance`, `machines`,
 * `delivery-notes`), tehát a szerver eseményeire külön kód nélkül frissülnek.
 */
import { useMemo, type ReactElement, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { isoDate, levelAllows, type PermissionResource } from '@produktivpro/contracts'
import { apiFetch } from '@/lib/apiFetch'
import { formatHuSzam } from '@/lib/formatSzam'
import { useLevels } from '@/lib/permissions'
import { keys, useList, type Versioned } from '@/lib/queries'
import { esedekessegBadge } from '@/pages/gyartas/karbantartasSeged'
// A küszöb-logika egyetlen forrása a készlet-segéd — a `GyartasPage`
// ugyanígy nyúl át a `keszlet` mappába (`AnyagTarolo`). Másolat nem készül.
import { alacsonyTetelek } from '@/pages/keszlet/keszletSeged'
import { statisztika } from '@/pages/szallitas/szallitasSeged'
import { AKTIV_ALLAPOTOK, datumMegjelenit, hatralek, isoDatum } from './rendelesSeged'

// ---------------------------------------------------------------------------
// Kártya-váz
// ---------------------------------------------------------------------------

const KARTYA =
  'flex flex-col gap-[8px] rounded-[var(--radius-lg)] border border-border bg-surface p-4 hover:border-border-2'

function Kartya({
  kulcs,
  cim,
  to,
  children,
}: {
  kulcs: string
  cim: string
  to: string
  children: ReactNode
}): ReactElement {
  return (
    <Link to={to} data-kartya={kulcs} className={KARTYA}>
      <p className="font-serif text-[15px] font-semibold">{cim}</p>
      {children}
    </Link>
  )
}

/** Egy szám + felirat (a `GyartasPage` napi csempéinek tipográfiája). */
function Szam({ cimke, ertek }: { cimke: string; ertek: number }): ReactElement {
  return (
    <div>
      <p className="text-[12px] text-fg-2">{cimke}</p>
      <p className="num text-[22px] font-semibold">{formatHuSzam(ertek)}</p>
    </div>
  )
}

/**
 * A kártyák egy `limit=500`-as listából összesítenek kliens-oldalon, a szerver
 * hard plafonja (`crudFactory` MAX_LIMIT) szintén 500 — a plafon fölött a
 * kártya a halmaz EGY RÉSZÉT számolná meg, és semmi nem jelezné, hogy csonka
 * (mérve: 504 rendelésnél a lista 500 sort ad). A `total` mindig a teljes
 * halmazról szól: ha nagyobb, kimondjuk, és a részletes képernyőre küldünk.
 */
function Csonka({ lista }: { lista: { items: unknown[]; total: number } | undefined }): ReactElement | null {
  if (lista === undefined || lista.total <= lista.items.length) return null
  return (
    <p className="text-[12px] text-warn">
      A kártya csak az első {lista.items.length} sorral számol a {lista.total}-ből — a teljes kép a
      részletes képernyőn.
    </p>
  )
}

function Ures({ szoveg }: { szoveg: string }): ReactElement {
  return <p className="text-[13px] text-fg-2">{szoveg}</p>
}

function Toltes(): ReactElement {
  return <p className="text-[13px] text-fg-2">Betöltés…</p>
}

/** Rövid, kattinthatatlan tétel-lista a kártyán belül. */
function Tetelek({ sorok }: { sorok: readonly { id: string; bal: string; jobb: string }[] }): ReactElement {
  return (
    <ul className="flex flex-col">
      {sorok.map((s) => (
        <li
          key={s.id}
          className="flex items-baseline justify-between gap-[10px] border-t border-border py-[5px] text-[12.5px] first:border-t-0"
        >
          <span className="truncate">{s.bal}</span>
          <span className="shrink-0 text-fg-2">{s.jobb}</span>
        </li>
      ))}
    </ul>
  )
}

/** Ennyi tétel fér ki egy kártyára — a többit a cél-oldal mutatja. */
const MUTATOTT = 3

// ---------------------------------------------------------------------------
// 1. Mai gyártás — /production/overview + /shifts (production)
// ---------------------------------------------------------------------------

interface Attekintes {
  today: { shots: number; produced: number; defects: number; activeMachines: number }
}

function MaiGyartas(): ReactElement {
  const ma = isoDate(new Date())
  // Ugyanaz a kulcs, mint a GyartasPage-en: egy lekérdezés, közös gyorsítótár.
  const attekintes = useQuery({
    queryKey: [...keys.resource('production-overview'), 'lista'],
    queryFn: () => apiFetch<Attekintes>('/production/overview'),
  })
  // Csak a DARABSZÁM kell — a `total` a szerver külön count-ja, ezért `limit: 1`.
  const muszakok = useList<Versioned>('shifts', { from: ma, to: ma, limit: 1 })

  const today = attekintes.data?.today
  const db = muszakok.data?.total

  return (
    <Kartya kulcs="gyartas" cim="Mai gyártás" to="/gyartas">
      {today === undefined || db === undefined ? (
        <Toltes />
      ) : // A SELEJT is a nap valós száma: műszak nélkül is rögzíthető
      // (`POST /defects` nem kér `shiftId`-t). Enélkül a feltétel elnyelte —
      // egy műszak nélküli, selejtes napon a kártya az egyetlen valós adatot
      // hallgatta el.
      db === 0 && today.shots === 0 && today.produced === 0 && today.defects === 0 ? (
        <Ures szoveg="Ma még nincs rögzített műszak." />
      ) : (
        <div className="grid grid-cols-4 gap-[10px]">
          <Szam cimke="Műszak" ertek={db} />
          <Szam cimke="Lövés" ertek={today.shots} />
          <Szam cimke="Darab" ertek={today.produced} />
          <Szam cimke="Selejt" ertek={today.defects} />
        </div>
      )}
    </Kartya>
  )
}

// ---------------------------------------------------------------------------
// 2. Figyelmet igényel — /orders + /delivery-notes/shipped-summary (orders)
// ---------------------------------------------------------------------------

interface Rendeles extends Versioned {
  status: string
  requiredDate: string
  amountPc: number
  productName: string
  customerNameSnapshot: string
}

function FigyelmetIgenyel(): ReactElement {
  const rendelesek = useList<Rendeles>('orders', {
    status: AKTIV_ALLAPOTOK.join(','),
    sort: 'requiredDate',
    limit: 500,
  })
  // A shipped-summary kapuja `orders: read` (59. döntés) — nem kell hozzá
  // jegy-jog. A kulcs a `delivery-notes` resource alatt van, hogy a jegy
  // kiállításának SSE-eseménye frissítse.
  const szallitott = useQuery({
    queryKey: [...keys.resource('delivery-notes'), 'shipped-summary'],
    queryFn: () => apiFetch<Record<string, number>>('/delivery-notes/shipped-summary'),
  })

  const hatralekosok = useMemo(() => {
    const osszeg = szallitott.data ?? {}
    return (rendelesek.data?.items ?? [])
      .map((r) => ({ ...r, hiany: hatralek(r.amountPc ?? 0, osszeg[r.id] ?? 0) }))
      .filter((r) => r.hiany > 0)
      // Határidő szerint; a dátum nélküli a VÉGÉRE (a `sort` üres stringje
      // előre tenné — a legsürgősebb kártyán ez hazugság lenne).
      .sort((a, b) => (isoDatum(a.requiredDate) || '9999').localeCompare(isoDatum(b.requiredDate) || '9999'))
  }, [rendelesek.data, szallitott.data])

  const szunetel = hatralekosok.filter((r) => r.status === 'Szünetel').length

  return (
    <Kartya kulcs="rendelesek" cim="Figyelmet igényel" to="/rendelesek">
      {rendelesek.isPending || szallitott.isPending ? (
        <Toltes />
      ) : hatralekosok.length === 0 ? (
        <Ures szoveg="Nincs hátralékos rendelés." />
      ) : (
        <>
          <p className="text-[13px]">
            <span className="num text-[22px] font-semibold">{hatralekosok.length}</span>{' '}
            hátralékos rendelés
            {szunetel > 0 && (
              <span className="ml-[8px] rounded-full bg-warn-soft px-[9px] py-[3px] text-[11.5px] font-medium text-warn">
                ebből {szunetel} szünetel
              </span>
            )}
          </p>
          <Tetelek
            sorok={hatralekosok.slice(0, MUTATOTT).map((r) => ({
              id: r.id,
              bal: `${r.productName || '(névtelen)'} · ${r.customerNameSnapshot}`,
              jobb: `${datumMegjelenit(r.requiredDate)} · ${formatHuSzam(r.hiany)} db`,
            }))}
          />
          <Csonka lista={rendelesek.data} />
        </>
      )}
    </Kartya>
  )
}

// ---------------------------------------------------------------------------
// 3. Alacsony készlet — /inventory (inventory)
// ---------------------------------------------------------------------------

interface KeszletSor extends Versioned {
  itemType: string
  productName: string
  quantity: number
  lowStockThreshold: number | null
}

function AlacsonyKeszlet(): ReactElement {
  const keszlet = useList<KeszletSor>('inventory', { limit: 500 })
  const alacsonyak = useMemo(
    () => alacsonyTetelek((keszlet.data?.items ?? []).filter((t) => t.itemType === 'termek')),
    [keszlet.data],
  )

  return (
    <Kartya kulcs="keszlet" cim="Alacsony készlet" to="/keszlet">
      {keszlet.isPending ? (
        <Toltes />
      ) : alacsonyak.length === 0 ? (
        <Ures szoveg="Minden tétel a küszöb felett van." />
      ) : (
        <>
          <p className="text-[13px]">
            <span className="num text-[22px] font-semibold">{alacsonyak.length}</span> tétel a
            küszöb alatt
          </p>
          <Tetelek
            sorok={alacsonyak.slice(0, MUTATOTT).map((t) => ({
              id: t.id,
              bal: t.productName || '(névtelen)',
              jobb: `${formatHuSzam(t.quantity)} / ${formatHuSzam(t.lowStockThreshold ?? 0)} db`,
            }))}
          />
          <Csonka lista={keszlet.data} />
        </>
      )}
    </Kartya>
  )
}

// ---------------------------------------------------------------------------
// 4. Esedékes karbantartás — /maintenance + /machines (machines)
// ---------------------------------------------------------------------------

interface KarbantartasSor extends Versioned {
  machineId: string
  description: string
  nextDueAt: string
}

interface Gep extends Versioned {
  name: string
}

function EsedekesKarbantartas(): ReactElement {
  const naplo = useList<KarbantartasSor>('maintenance', { limit: 500 })
  const gepek = useList<Gep>('machines', { limit: 100 })
  const gepNev = useMemo(
    () => new Map((gepek.data?.items ?? []).map((g) => [g.id, g.name])),
    [gepek.data],
  )

  // Lejárt vagy 14 napon belül esedékes — pontosan az, amit a Karbantartás
  // képernyő pirosra/sárgára fest (`esedekessegBadge`).
  const esedekesek = useMemo(
    () =>
      (naplo.data?.items ?? [])
        .map((k) => ({ sor: k, badge: esedekessegBadge(k.nextDueAt) }))
        .filter((k) => k.badge !== null && k.badge.szin !== 'semleges')
        .sort((a, b) => a.sor.nextDueAt.localeCompare(b.sor.nextDueAt)),
    [naplo.data],
  )

  return (
    <Kartya kulcs="karbantartas" cim="Esedékes karbantartás" to="/gyartas/karbantartas">
      {naplo.isPending ? (
        <Toltes />
      ) : esedekesek.length === 0 ? (
        <Ures szoveg="Nincs esedékes karbantartás." />
      ) : (
        <>
          <p className="text-[13px]">
            <span className="num text-[22px] font-semibold">{esedekesek.length}</span> esedékes
            karbantartás
          </p>
          <Tetelek
            sorok={esedekesek.slice(0, MUTATOTT).map(({ sor, badge }) => ({
              id: sor.id,
              bal: `${gepNev.get(sor.machineId) ?? '(ismeretlen gép)'} · ${sor.description}`,
              jobb: badge?.felirat ?? '',
            }))}
          />
          <Csonka lista={naplo.data} />
        </>
      )}
    </Kartya>
  )
}

// ---------------------------------------------------------------------------
// 5. Szállítás — /delivery-notes (delivery-notes)
// ---------------------------------------------------------------------------

interface JegySor extends Versioned {
  type: string
  sequenceNumber: string
  customer: string
  fileName: string
  issueDate: string | null
  createdAt: string
}

function Szallitas(): ReactElement {
  const jegyek = useList<JegySor>('delivery-notes', { limit: 500 })
  // Ugyanaz az „e havi" definíció, mint a Szállítás képernyőn (a kiállítás
  // napja, örökölt jegynél a létrehozásé) — nem külön számolás.
  const stat = useMemo(
    () => statisztika(jegyek.data?.items ?? [], isoDate(new Date()).slice(0, 7)),
    [jegyek.data],
  )

  return (
    <Kartya kulcs="szallitas" cim="Szállítás" to="/szallitas">
      {jegyek.isPending ? (
        <Toltes />
      ) : stat.eHavi === 0 ? (
        <Ures szoveg="Ebben a hónapban még nincs kiállított jegy." />
      ) : (
        <>
          <p className="text-[13px]">
            <span className="num text-[22px] font-semibold">{stat.eHavi}</span> jegy ebben a hónapban
            <span className="ml-[8px] text-fg-2">
              (összesen <span className="num">{stat.ossz}</span>)
            </span>
          </p>
          <Csonka lista={jegyek.data} />
        </>
      )}
    </Kartya>
  )
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

const KARTYAK: { resource: PermissionResource; Elem: () => ReactElement }[] = [
  { resource: 'production', Elem: MaiGyartas },
  { resource: 'orders', Elem: FigyelmetIgenyel },
  { resource: 'inventory', Elem: AlacsonyKeszlet },
  { resource: 'machines', Elem: EsedekesKarbantartas },
  { resource: 'delivery-notes', Elem: Szallitas },
]

export function KezdolapPage(): ReactElement {
  const levels = useLevels()

  // Zárva bukás: amíg a szintek nincsenek meg, egyetlen kártya sem mountol —
  // a lekérdezései sem indulnak el.
  if (levels === null) return <p className="text-fg-2">Betöltés…</p>

  const lathato = KARTYAK.filter(({ resource }) => levelAllows(levels[resource], 'read'))

  if (lathato.length === 0) {
    return (
      <p className="text-fg-2">
        Nincs megjeleníthető áttekintő — a szerepkörödhöz nem tartozik olyan adat, amit itt
        összefoglalhatnánk. A menüben látod, mihez van hozzáférésed.
      </p>
    )
  }

  return (
    <div className="grid gap-[14px] lg:grid-cols-2">
      {lathato.map(({ resource, Elem }) => (
        <Elem key={resource} />
      ))}
    </div>
  )
}
