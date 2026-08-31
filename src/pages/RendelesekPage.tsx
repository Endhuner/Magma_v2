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
 * ÍTÉLET — mi megy a szerverre és mi marad itt. A `orders` route
 * (`apps/api/src/routes/orders.ts`) `q`-t, `from`/`to`-t (a `requiredDate`-en),
 * vesszős `status`-t és `sort`-ot tud — MIND a négy szűrő oda megy. A vevő
 * szerinti szűrésre a `crudFactory`-nak nincs generikus mezője, ezért az —
 * a Termékek képernyővel azonos módon — KLIENS-oldali, a `?limit=500` egy
 * oldalán (32 valós rendelés van; a gyár MAX_LIMIT-je is 500). KORLÁT: ha a
 * rendelés-szám 500 fölé nő, a vevő-szűrő és a lapozás együtt hazudna; ekkor a
 * gyárnak kell `customerId`-szűrő. A számláló ezért a szűrt SOR-számot mutatja.
 *
 * ÍTÉLET — kézi sorrend nincs (54. döntés). A `pos` oszlop létezik az adatban,
 * de ez a felület nem olvassa és nem írja; rendezni csak a fejlécekkel lehet, a
 * szerver `sortable` készletéből.
 *
 * ÍTÉLET — a szállítólevél és a CMR csak OSZLOP, nem űrlap-mező. Az 53. döntés
 * megfigyelése szerint a tényleges mérföldkő ezek kiállítása, de az állapotot
 * EMBER lépteti, és a jegyet a szállítólevél-folyamat írja — ez a képernyő nem
 * hamisíthat jegy-számot egy szabad szöveges mezőből.
 */
import { useState, type ReactElement, type ReactNode } from 'react'
import {
  CaretDown,
  CaretUp,
  CaretUpDown,
  MagnifyingGlass,
  Plus,
  Trash,
  Warning,
} from '@phosphor-icons/react'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { BTN, BTN2, FLD, TD, TH } from '@/components/tabla'
import { useCreate, useList, useRemove, useUpdate, type Versioned } from '@/lib/queries'
import { szamMezobe, szamMezobol } from '@/lib/szamMezo'
import {
  RENDELES_ALLAPOTOK,
  allapotokRendezve,
  datumMegjelenit,
  hatralek,
  isoDatum,
  nezetIr,
  nezetOlvas,
  termekCimke,
  type RendelesAllapot,
  type RendelesNezet,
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
  deliveryNote: string
  cmr: string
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
    status: sor.status,
    notes: sor.notes,
  }
}

function Mezo({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <label className="flex flex-1 flex-col gap-[6px] text-[13px] font-medium text-fg-2">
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
// Oldal
// ---------------------------------------------------------------------------

type PanelAllapot = { mod: 'uj' } | { mod: 'szerkesztes'; sor: Rendeles }

type RendezesMezo = 'status' | 'requiredDate' | 'orderNumber'

export function RendelesekPage(): ReactElement {
  // 52. döntés: a nézet az ESZKÖZÖN marad meg. Az első nyitás az aktív
  // állapotokat mutatja (`ALAP_NEZET`), utána azt, amit a felhasználó hagyott.
  const [nezet, setNezet] = useState<RendelesNezet>(nezetOlvas)

  function frissit(patch: Partial<RendelesNezet>): void {
    const kovetkezo = { ...nezet, ...patch }
    nezetIr(kovetkezo)
    setNezet(kovetkezo)
  }

  const { data, isPending, isError, error, refetch } = useList<Rendeles>('orders', {
    q: nezet.q,
    status: nezet.allapotok.join(','),
    from: nezet.from,
    to: nezet.to,
    sort: nezet.sort,
    limit: 500,
  })
  const vevok = useList<VevoOpcio>('customers', { sort: 'name', limit: 500 })
  const termekek = useList<TermekOpcio>('products', { sort: 'productName', limit: 500 })
  const vevoLista = vevok.data?.items ?? []
  const termekLista = termekek.data?.items ?? []

  const items = (data?.items ?? []).filter(
    (sor) => nezet.vevoId === '' || sor.customerId === nezet.vevoId,
  )

  const letrehoz = useCreate<Rendeles>('orders')
  const modosit = useUpdate<Rendeles>('orders')
  const torol = useRemove('orders')

  const [panel, setPanel] = useState<PanelAllapot | null>(null)
  const [urlap, setUrlap] = useState<RendelesUrlap>(URES_URLAP)
  /** A vevő megváltozott, ezért a termék-mező kiürült — figyelmeztetni kell. */
  const [termekUrult, setTermekUrult] = useState(false)

  function rendezesValt(mezo: RendezesMezo): void {
    frissit({ sort: nezet.sort === mezo ? `-${mezo}` : mezo })
  }

  function rendezesIkon(mezo: RendezesMezo): ReactElement {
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

  function ujRendelesIndit(): void {
    setUrlap({ ...URES_URLAP, customerId: nezet.vevoId })
    setTermekUrult(false)
    setPanel({ mod: 'uj' })
  }

  function szerkesztesIndit(sor: Rendeles): void {
    setUrlap(urlapRendelesbol(sor))
    setTermekUrult(false)
    setPanel({ mod: 'szerkesztes', sor })
  }

  /** A termék a vevőhöz tartozik: vevő-váltáskor a termék-mező ürül. */
  function vevoValtas(vevoId: string): void {
    setTermekUrult(urlap.productId !== '' && vevoId !== urlap.customerId)
    setUrlap({ ...urlap, customerId: vevoId, productId: '' })
  }

  const termekOpciok = termekLista.filter((t) => t.customerId === urlap.customerId)

  function mentes(): void {
    // Mindkét hivatkozás NOT NULL a sémában — enélkül a szerver 409-cel
    // (idegenkulcs) utasítana el, ezért a gomb addig tiltott.
    if (urlap.customerId === '' || urlap.productId === '') return
    const vevo = vevoLista.find((v) => v.id === urlap.customerId)
    const termek = termekOpciok.find((t) => t.id === urlap.productId)
    const patch: Record<string, unknown> = {
      customerId: urlap.customerId,
      customerNameSnapshot: vevo?.name ?? '',
      productId: urlap.productId,
      // A NYERS terméknév kerül a pillanatképbe — üres is. A `termekCimke`
      // tartaléka csak a választó felirata, nem menthető adat.
      productName: termek?.productName ?? '',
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
      status: urlap.status,
      notes: urlap.notes,
    }
    if (panel?.mod === 'uj') {
      letrehoz.mutate(patch, { onSuccess: () => setPanel(null) })
    } else if (panel?.mod === 'szerkesztes') {
      modosit.mutate({ alap: panel.sor, patch }, { onSuccess: () => setPanel(null) })
    }
  }

  function torlesIndit(sor: Rendeles): void {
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
  // ponytail: a „szállított" mai egyetlen jele a kiállított szállítólevél — a
  // jegyenkénti mennyiség (`delivery_notes.shipped_quantities`) a valós adatban
  // mindenhol NULL, és a `delivery-notes` resource sincs felregisztrálva. Ha
  // megjön a `shippedForOrder`, CSAK ez a sor cserélődik.
  const szallitottDb =
    panel?.mod === 'szerkesztes' && panel.sor.deliveryNote.trim() !== '' ? rendeltDb : 0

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
          {data ? `${items.length}${nezet.vevoId === '' ? '' : ` / ${data.total}`} rendelés` : ''}
        </span>
        <button type="button" onClick={ujRendelesIndit} className={BTN}>
          <Plus size={16} />
          Új rendelés
        </button>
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
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              <th className={TH}>
                <button
                  type="button"
                  onClick={() => rendezesValt('status')}
                  className="inline-flex items-center gap-[5px]"
                >
                  Állapot {rendezesIkon('status')}
                </button>
              </th>
              <th className={TH}>
                <button
                  type="button"
                  onClick={() => rendezesValt('requiredDate')}
                  className="inline-flex items-center gap-[5px]"
                >
                  Határidő {rendezesIkon('requiredDate')}
                </button>
              </th>
              <th className={TH}>Vevő</th>
              <th className={TH}>Termék</th>
              <th className={TH}>Mennyiség</th>
              <th className={TH}>Saját rend. szám</th>
              <th className={TH}>
                <button
                  type="button"
                  onClick={() => rendezesValt('orderNumber')}
                  className="inline-flex items-center gap-[5px]"
                >
                  Vevő rend. száma {rendezesIkon('orderNumber')}
                </button>
              </th>
              <th className={TH}>Szállítólevél</th>
              <th className={TH}>CMR</th>
            </tr>
          </thead>
          <tbody>
            {isPending || isError || items.length === 0 ? (
              <TablaAllapotSor
                colSpan={9}
                isLoading={isPending}
                error={error}
                uresSzoveg={
                  szurve
                    ? 'Nincs a szűrésnek megfelelő rendelés.'
                    : 'Még nincs rendelés — hozz létre egyet az Új rendelés gombbal.'
                }
                refetch={refetch}
              />
            ) : (
              items.map((sor, i) => (
                <tr
                  key={sor.id}
                  onClick={() => szerkesztesIndit(sor)}
                  className={`cursor-pointer hover:bg-panel ${i % 2 === 1 ? 'bg-panel' : ''}`}
                >
                  <td className={TD}>
                    <span className="pp-status" data-status={sor.status}>
                      {sor.status}
                    </span>
                  </td>
                  <td className={`${TD} num`}>{datumMegjelenit(sor.requiredDate)}</td>
                  <td className={`${TD} text-fg-2`}>{sor.customerNameSnapshot || '—'}</td>
                  <td className={`${TD} font-medium`}>
                    {sor.productName || sor.designation || '—'}
                  </td>
                  <td className={`${TD} num`}>{sor.amountPc}</td>
                  <td className={`${TD} num text-fg-2`}>{sor.ownOrderNumber || '—'}</td>
                  <td className={`${TD} num text-fg-2`}>{sor.orderNumber || '—'}</td>
                  <td className={`${TD} num text-fg-2`}>{sor.deliveryNote || '—'}</td>
                  <td className={`${TD} num text-fg-2`}>{sor.cmr || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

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
            {panel?.mod === 'szerkesztes' && (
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
            <button type="button" onClick={mentes} disabled={mentesTiltva} className={BTN}>
              Mentés
            </button>
          </div>
        }
      >
        <div className="flex flex-col gap-[20px]">
          <Csoport cim="Alapadatok">
            <Mezo label="Vevő">
              <select
                value={urlap.customerId}
                onChange={(e) => vevoValtas(e.target.value)}
                className={FLD}
              >
                {urlap.customerId === '' && <option value="">Válassz vevőt…</option>}
                {vevoLista.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </Mezo>
            <Mezo label="Termék">
              <select
                value={urlap.productId}
                onChange={(e) => {
                  setTermekUrult(false)
                  setUrlap({ ...urlap, productId: e.target.value })
                }}
                disabled={urlap.customerId === ''}
                className={FLD}
              >
                <option value="">
                  {urlap.customerId === ''
                    ? 'Előbb válassz vevőt…'
                    : termekOpciok.length === 0
                      ? 'Ehhez a vevőhöz nincs termék'
                      : 'Válassz terméket…'}
                </option>
                {termekOpciok.map((t) => (
                  <option key={t.id} value={t.id}>
                    {termekCimke(t)}
                  </option>
                ))}
              </select>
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
            <div className="flex gap-[10px]">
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
            <div className="flex gap-[10px]">
              <Mezo label="Mennyiség (db)">
                <input
                  type="number"
                  value={urlap.amountPc}
                  onChange={(e) => setUrlap({ ...urlap, amountPc: e.target.value })}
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
            <div className="flex gap-[10px]">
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
                db — a szállítólevél kiállítása számít teljes szállításnak (részszállítás
                jegyenkénti mennyisége még nem lekérdezhető).
              </p>
            )}
          </Csoport>

          <Csoport cim="Csomagolás">
            <div className="flex gap-[10px]">
              <Mezo label="Dobozok">
                <input
                  type="number"
                  value={urlap.boxesCount}
                  onChange={(e) => setUrlap({ ...urlap, boxesCount: e.target.value })}
                  className={`${FLD} num`}
                />
              </Mezo>
              <Mezo label="Raklapok">
                <input
                  type="number"
                  value={urlap.palletsCount}
                  onChange={(e) => setUrlap({ ...urlap, palletsCount: e.target.value })}
                  className={`${FLD} num`}
                />
              </Mezo>
              <Mezo label="Bruttó súly (kg)">
                <input
                  type="number"
                  value={urlap.grossWeightKg}
                  onChange={(e) => setUrlap({ ...urlap, grossWeightKg: e.target.value })}
                  className={`${FLD} num`}
                />
              </Mezo>
            </div>
          </Csoport>

          <Csoport cim="Gyártás">
            <div className="flex gap-[10px]">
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
                  onChange={(e) => setUrlap({ ...urlap, requiredMaterialKg: e.target.value })}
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
    </div>
  )
}
