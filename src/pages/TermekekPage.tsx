/**
 * `/beallitasok/termekek` — Termékek (7. terv 3. feladat; a Beállítások alá költözött).
 *
 * A `VevokPage`/`OldalsavPanel` mintáját veszi át (51. döntés): lista +
 * keresés (`?q=` — a backend a productName/drawingNumber/articleNumber
 * mezőkben keres, `apps/api/src/routes/products.ts`) + rendezés a
 * `sortable`-ben engedélyezett két mezőn (productName, drawingNumber) +
 * oldalsáv-panel a teljes űrlappal, a megszokott `useList`/`useCreate`/
 * `useUpdate`/`useRemove` hármassal.
 *
 * ÍTÉLET — a vevő szerinti szűrő is a SZERVEREN fut (4.3.1, P3). A
 * `crudFactory` generikus `?customerId=` szűrője a products-on is él — a
 * korábbi kliens-oldali szűrés (és a hozzá tartozó `vevoSzerintSzurve`) ezzel
 * okafogyott. Így a `total` a SZŰRT halmazra vonatkozik, a számláló pedig csak
 * akkor mutat `betöltött / total` párost, ha az 500-as oldal tényleg levágott
 * valamit — a `RendelesekPage` mintája.
 *
 * ÍTÉLET — üres szám ≠ nulla: a `pieces_per_box`/`boxes_per_pallet`/
 * `weight_per_piece` (és a többi nullázható szám-oszlop) a valós adatban
 * jórészt kitöltetlen (27/26/81 a 102-ből) — a lista és az űrlap mindenhol
 * `??`-t használ `||` helyett, hogy a `0` ne váljon láthatatlanná, és a
 * hiányzó érték `—`-ként (listán), illetve üres mezőként (űrlapon) jelenjen
 * meg, SOSEM `0`-ként.
 *
 * ÍTÉLET — a lista a TELJES termék-törzset mutatja. Korábban hét oszlop
 * látszott, a maradék tíz CSAK az oldalsáv-panelben, rekordonként megnyitva.
 * Az adat és a szerkesztő is mindig teljes volt, a LISTA volt szűk: a v3
 * mind a tizenhetet kiírta, és az iroda így használja — a listán szűr és
 * hasonlít össze, nem száz panelt nyitogat. Az oszlopok SORRENDJE
 * szándékosan ugyanaz, mint az űrlap mezőié, hogy a két nézet ne mondjon két
 * különböző történetet. A tábla vízszintesen gördül (`overflow-x-auto`).
 *
 * `IntegritasCella` (3. terv 6. feladat) MIND a hét `*_raw` párral bíró
 * szám-oszlopon be van kötve (fészekszám, súly/db, beömlő-súly, ciklusidő,
 * utómunka-idő, db/doboz, doboz/raklap) — nem csak a korábbi hármon. A jelen
 * adatban nulla ilyen sérült érték van, de a komponens a helyén marad egy
 * jövőbeli hibás mentéshez.
 */
import { useState, type ReactElement, type ReactNode } from 'react'
import {
  CaretDown,
  CaretUp,
  CaretUpDown,
  MagnifyingGlass,
  Plus,
  Trash,
} from '@phosphor-icons/react'
import { IntegritasCella, type WithIntegrity } from '@/components/IntegritasCella'
import { Mezo } from '@/components/Mezo'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { BTN, BTN2, FLD, TD, TH } from '@/components/tabla'
import { useCanWrite } from '@/lib/permissions'
import { useCreate, useList, useRemove, useUpdate, type Versioned } from '@/lib/queries'
import { szamMezobe, szamMezobol } from '@/lib/szamMezo'

// ---------------------------------------------------------------------------
// Szerver-alak
// ---------------------------------------------------------------------------

/** A `products` crudFactory sora (`apps/api/src/routes/products.ts`). */
interface Termek extends Versioned {
  customerId: string
  /** A vevő neve a rekord kiállításakor — a dokumentumokra ez kerül (a séma
   * szerinti szándék szerint NEM a felhasználó írja közvetlenül, ld. lent). */
  customerNameSnapshot: string
  drawingNumber: string
  productName: string
  notes: string
  nestCount: number | null
  weightPerPiece: number | null
  material: string
  surfaceTreatment: string
  cycleTime: number | null
  postProcessingTime: number | null
  postProcessing: string
  boxSize: string
  piecesPerBox: number | null
  boxesPerPallet: number | null
  articleNumber: string
  warehouse: string
  spruWeight: number | null
  autoUpdateInventory: boolean
  lowStockThreshold: number | null
}

type TermekSor = WithIntegrity<Termek>

/** A vevő-választóhoz (szűrő ÉS űrlap) elég a `customers` sorból ennyi. */
interface VevoOpcio {
  id: string
  name: string
}

// ---------------------------------------------------------------------------
// Űrlap
// ---------------------------------------------------------------------------

interface TermekUrlap {
  customerId: string
  drawingNumber: string
  productName: string
  articleNumber: string
  material: string
  surfaceTreatment: string
  nestCount: string
  weightPerPiece: string
  spruWeight: string
  cycleTime: string
  postProcessingTime: string
  postProcessing: string
  boxSize: string
  piecesPerBox: string
  boxesPerPallet: string
  warehouse: string
  lowStockThreshold: string
  autoUpdateInventory: boolean
  notes: string
}

const URES_URLAP: TermekUrlap = {
  customerId: '',
  drawingNumber: '',
  productName: '',
  articleNumber: '',
  material: '',
  surfaceTreatment: '',
  nestCount: '',
  weightPerPiece: '',
  spruWeight: '',
  cycleTime: '',
  postProcessingTime: '',
  postProcessing: '',
  boxSize: '',
  piecesPerBox: '',
  boxesPerPallet: '',
  warehouse: '',
  lowStockThreshold: '',
  autoUpdateInventory: true,
  notes: '',
}

function urlapTermekbol(sor: Termek): TermekUrlap {
  return {
    customerId: sor.customerId,
    drawingNumber: sor.drawingNumber,
    productName: sor.productName,
    articleNumber: sor.articleNumber,
    material: sor.material,
    surfaceTreatment: sor.surfaceTreatment,
    nestCount: szamMezobe(sor.nestCount),
    weightPerPiece: szamMezobe(sor.weightPerPiece),
    spruWeight: szamMezobe(sor.spruWeight),
    cycleTime: szamMezobe(sor.cycleTime),
    postProcessingTime: szamMezobe(sor.postProcessingTime),
    postProcessing: sor.postProcessing,
    boxSize: sor.boxSize,
    piecesPerBox: szamMezobe(sor.piecesPerBox),
    boxesPerPallet: szamMezobe(sor.boxesPerPallet),
    warehouse: sor.warehouse,
    lowStockThreshold: szamMezobe(sor.lowStockThreshold),
    autoUpdateInventory: sor.autoUpdateInventory,
    notes: sor.notes,
  }
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

type PanelAllapot = { mod: 'uj' } | { mod: 'szerkesztes'; sor: TermekSor }

type RendezesMezo = 'productName' | 'drawingNumber'

export function TermekekPage(): ReactElement {
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<string>('productName')
  const [vevoSzuro, setVevoSzuro] = useState('')

  const { data, isPending, isError, error, refetch } = useList<TermekSor>('products', {
    q,
    sort,
    // A vevő-szűrés a SZERVEREN fut (`?customerId=`, crudFactory) — így a
    // `total` a szűrt halmazé, és mérhető, ha az 500-as oldal levágott.
    customerId: vevoSzuro,
    limit: 500,
  })
  const vevok = useList<VevoOpcio>('customers', { sort: 'name', limit: 500 })
  const vevoLista = vevok.data?.items ?? []
  const items = data?.items ?? []

  const letrehoz = useCreate<Termek>('products')
  const modosit = useUpdate<TermekSor>('products')
  const torol = useRemove('products')

  const [panel, setPanel] = useState<PanelAllapot | null>(null)
  const [urlap, setUrlap] = useState<TermekUrlap>(URES_URLAP)

  function rendezesValt(mezo: RendezesMezo): void {
    setSort((elozo) => (elozo === mezo ? `-${mezo}` : mezo))
  }

  function rendezesIkon(mezo: RendezesMezo): ReactElement {
    if (sort === mezo) return <CaretUp size={12} />
    if (sort === `-${mezo}`) return <CaretDown size={12} />
    return <CaretUpDown size={12} className="text-fg-2" />
  }

  function ujTermekIndit(): void {
    setUrlap({ ...URES_URLAP, customerId: vevoLista[0]?.id ?? '' })
    setPanel({ mod: 'uj' })
  }

  function szerkesztesIndit(sor: TermekSor): void {
    setUrlap(urlapTermekbol(sor))
    setPanel({ mod: 'szerkesztes', sor })
  }

  // 8. visszajelzési pont: a csak-olvasó szerep NE kapja meg az írás-felületet.
  // A `read` szint a listát és a szerkesztő MEGTEKINTÉSÉT engedi; az új elem, a
  // Mentés és a Törlés `write`-ot kér. A gát a gombokon ÉS a kezelőkben is ott
  // van — a törlésnél a jogosultság-ellenőrzés a `window.confirm` ELŐTT fut,
  // hogy ne kérdezzünk rá egy műveletre, amit úgyis elutasítunk.
  const irhat = useCanWrite('products')

  function mentes(): void {
    if (!irhat) return
    // A `productName` a sémában NEM kötelező (`.default('')`) — a valós adatban
    // 14/102 sor üresen áll, tehát a mentés csak a vevőt (NOT NULL) követeli meg.
    if (urlap.customerId === '') return
    const vevoNev = vevoLista.find((v) => v.id === urlap.customerId)?.name ?? ''
    const patch: Record<string, unknown> = {
      customerId: urlap.customerId,
      customerNameSnapshot: vevoNev,
      drawingNumber: urlap.drawingNumber.trim(),
      productName: urlap.productName.trim(),
      articleNumber: urlap.articleNumber.trim(),
      material: urlap.material,
      surfaceTreatment: urlap.surfaceTreatment,
      nestCount: szamMezobol(urlap.nestCount),
      weightPerPiece: szamMezobol(urlap.weightPerPiece),
      spruWeight: szamMezobol(urlap.spruWeight),
      cycleTime: szamMezobol(urlap.cycleTime),
      postProcessingTime: szamMezobol(urlap.postProcessingTime),
      postProcessing: urlap.postProcessing,
      boxSize: urlap.boxSize,
      piecesPerBox: szamMezobol(urlap.piecesPerBox),
      boxesPerPallet: szamMezobol(urlap.boxesPerPallet),
      warehouse: urlap.warehouse,
      lowStockThreshold: szamMezobol(urlap.lowStockThreshold),
      autoUpdateInventory: urlap.autoUpdateInventory,
      notes: urlap.notes,
    }
    if (panel?.mod === 'uj') {
      letrehoz.mutate(patch, { onSuccess: () => setPanel(null) })
    } else if (panel?.mod === 'szerkesztes') {
      modosit.mutate({ alap: panel.sor, patch }, { onSuccess: () => setPanel(null) })
    }
  }

  function torlesIndit(sor: TermekSor): void {
    if (!irhat) return
    const cim = sor.productName || sor.drawingNumber || 'a terméket'
    const biztos = window.confirm(`Biztosan törlöd: „${cim}"? A termék a Lomtárba kerül.`)
    if (!biztos) return
    torol.mutate(sor.id, { onSuccess: () => setPanel(null) })
  }

  const mentesTiltva = urlap.customerId === '' || letrehoz.isPending || modosit.isPending

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex flex-wrap items-center gap-[10px]">
        <div className="relative">
          <MagnifyingGlass
            size={15}
            className="pointer-events-none absolute top-1/2 left-[11px] -translate-y-1/2 text-fg-2"
          />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Keresés megnevezés, rajzszám vagy cikkszám szerint…"
            aria-label="Termékek keresése"
            className={`${FLD} min-w-[300px] pl-[32px]`}
          />
        </div>
        <select
          value={vevoSzuro}
          onChange={(e) => setVevoSzuro(e.target.value)}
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
        <div className="flex-1" />
        {/* A `total` már a SZŰRT halmazé — a „betöltött / total" pár csak
            akkor jelenik meg, ha az 500-as oldal tényleg levágott sorokat. */}
        <span className="text-[13px] text-fg-2">
          {data ? `${items.length}${items.length < data.total ? ` / ${data.total}` : ''} termék` : ''}
        </span>
        {irhat && (
          <button type="button" onClick={ujTermekIndit} className={BTN}>
            <Plus size={16} />
            Új termék
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              <th className={TH}>
                <button
                  type="button"
                  onClick={() => rendezesValt('drawingNumber')}
                  className="inline-flex items-center gap-[5px]"
                >
                  Rajzszám {rendezesIkon('drawingNumber')}
                </button>
              </th>
              <th className={TH}>
                <button
                  type="button"
                  onClick={() => rendezesValt('productName')}
                  className="inline-flex items-center gap-[5px]"
                >
                  Megnevezés {rendezesIkon('productName')}
                </button>
              </th>
              <th className={TH}>Vevő</th>
              <th className={TH}>Cikkszám</th>
              <th className={TH}>Anyag</th>
              <th className={TH}>Felületkezelés</th>
              <th className={TH}>Fészekszám</th>
              <th className={TH}>Súly/db (g)</th>
              <th className={TH}>Beömlő-súly (g)</th>
              <th className={TH}>Ciklusidő (mp)</th>
              <th className={TH}>Utómunka-idő (mp)</th>
              <th className={TH}>Utómunka</th>
              <th className={TH}>Doboz méret</th>
              <th className={TH}>Db/doboz</th>
              <th className={TH}>Doboz/raklap</th>
              <th className={TH}>Raktár</th>
              <th className={TH}>Megjegyzés</th>
            </tr>
          </thead>
          <tbody>
            {isPending || isError || items.length === 0 ? (
              <TablaAllapotSor
                colSpan={17}
                isLoading={isPending}
                error={error}
                uresSzoveg={
                  q !== '' || vevoSzuro !== ''
                    ? 'Nincs a szűrésnek megfelelő termék.'
                    : // A gombra csak írás-joggal hivatkozunk — a csak-olvasó nem is látja.
                      irhat
                      ? 'Még nincs termék — hozz létre egyet az Új termék gombbal.'
                      : 'Még nincs termék.'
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
                  <td className={`${TD} num text-fg-2`}>{sor.drawingNumber || '—'}</td>
                  <td className={`${TD} font-medium`}>{sor.productName || '—'}</td>
                  <td className={`${TD} text-fg-2`}>{sor.customerNameSnapshot || '—'}</td>
                  <td className={`${TD} num text-fg-2`}>{sor.articleNumber || '—'}</td>
                  <td className={`${TD} text-fg-2`}>{sor.material || '—'}</td>
                  <td className={`${TD} text-fg-2`}>{sor.surfaceTreatment || '—'}</td>
                  <IntegritasCella
                    mezo="nestCount"
                    integritas={sor._integrity}
                    className="num text-fg-2"
                  >
                    {sor.nestCount ?? '—'}
                  </IntegritasCella>
                  <IntegritasCella
                    mezo="weightPerPiece"
                    integritas={sor._integrity}
                    className="num text-fg-2"
                  >
                    {sor.weightPerPiece ?? '—'}
                  </IntegritasCella>
                  <IntegritasCella
                    mezo="spruWeight"
                    integritas={sor._integrity}
                    className="num text-fg-2"
                  >
                    {sor.spruWeight ?? '—'}
                  </IntegritasCella>
                  <IntegritasCella
                    mezo="cycleTime"
                    integritas={sor._integrity}
                    className="num text-fg-2"
                  >
                    {sor.cycleTime ?? '—'}
                  </IntegritasCella>
                  <IntegritasCella
                    mezo="postProcessingTime"
                    integritas={sor._integrity}
                    className="num text-fg-2"
                  >
                    {sor.postProcessingTime ?? '—'}
                  </IntegritasCella>
                  <td className={`${TD} text-fg-2`}>{sor.postProcessing || '—'}</td>
                  <td className={`${TD} text-fg-2`}>{sor.boxSize || '—'}</td>
                  <IntegritasCella
                    mezo="piecesPerBox"
                    integritas={sor._integrity}
                    className="num text-fg-2"
                  >
                    {sor.piecesPerBox ?? '—'}
                  </IntegritasCella>
                  <IntegritasCella
                    mezo="boxesPerPallet"
                    integritas={sor._integrity}
                    className="num text-fg-2"
                  >
                    {sor.boxesPerPallet ?? '—'}
                  </IntegritasCella>
                  <td className={`${TD} text-fg-2`}>{sor.warehouse || '—'}</td>
                  {/* Szabad szöveg: a cella NEM nyúlhat meg, különben egyetlen
                      hosszú megjegyzés eltolja az egész táblát. A `title` adja
                      a teljes szöveget. A Rendelések „Megnevezés" oszlopának
                      mintája (`RendelesekPage.tsx`). */}
                  <td
                    className={`${TD} max-w-[220px] truncate text-fg-2`}
                    title={sor.notes || undefined}
                  >
                    {sor.notes || '—'}
                  </td>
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
            ? panel.sor.productName || panel.sor.drawingNumber || 'Termék'
            : 'Új termék'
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
        <div className="flex flex-col gap-[14px]">
          <Mezo label="Vevő">
            <select
              value={urlap.customerId}
              onChange={(e) => setUrlap({ ...urlap, customerId: e.target.value })}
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
          <Mezo label="Megnevezés">
            <input
              value={urlap.productName}
              onChange={(e) => setUrlap({ ...urlap, productName: e.target.value })}
              className={FLD}
            />
          </Mezo>
          <div className="flex gap-[10px]">
            <Mezo label="Rajzszám">
              <input
                value={urlap.drawingNumber}
                onChange={(e) => setUrlap({ ...urlap, drawingNumber: e.target.value })}
                className={`${FLD} num`}
              />
            </Mezo>
            <Mezo label="Cikkszám">
              <input
                value={urlap.articleNumber}
                onChange={(e) => setUrlap({ ...urlap, articleNumber: e.target.value })}
                className={`${FLD} num`}
              />
            </Mezo>
          </div>
          <div className="flex gap-[10px]">
            <Mezo label="Anyag">
              <input
                value={urlap.material}
                onChange={(e) => setUrlap({ ...urlap, material: e.target.value })}
                className={FLD}
              />
            </Mezo>
            <Mezo label="Felületkezelés">
              <input
                value={urlap.surfaceTreatment}
                onChange={(e) => setUrlap({ ...urlap, surfaceTreatment: e.target.value })}
                className={FLD}
              />
            </Mezo>
          </div>
          <div className="flex gap-[10px]">
            <Mezo label="Fészekszám">
              <input
                type="number"
                value={urlap.nestCount}
                onChange={(e) => setUrlap({ ...urlap, nestCount: e.target.value })}
                className={`${FLD} num`}
              />
            </Mezo>
            <Mezo label="Darabsúly (g)">
              <input
                type="number"
                value={urlap.weightPerPiece}
                onChange={(e) => setUrlap({ ...urlap, weightPerPiece: e.target.value })}
                className={`${FLD} num`}
              />
            </Mezo>
            <Mezo label="Beömlő-súly (g)">
              <input
                type="number"
                value={urlap.spruWeight}
                onChange={(e) => setUrlap({ ...urlap, spruWeight: e.target.value })}
                className={`${FLD} num`}
              />
            </Mezo>
          </div>
          <div className="flex gap-[10px]">
            <Mezo label="Ciklusidő (mp)">
              <input
                type="number"
                value={urlap.cycleTime}
                onChange={(e) => setUrlap({ ...urlap, cycleTime: e.target.value })}
                className={`${FLD} num`}
              />
            </Mezo>
            <Mezo label="Utómunka-idő (mp)">
              <input
                type="number"
                value={urlap.postProcessingTime}
                onChange={(e) => setUrlap({ ...urlap, postProcessingTime: e.target.value })}
                className={`${FLD} num`}
              />
            </Mezo>
          </div>
          <Mezo label="Utómunka">
            <input
              value={urlap.postProcessing}
              onChange={(e) => setUrlap({ ...urlap, postProcessing: e.target.value })}
              className={FLD}
            />
          </Mezo>
          <div className="flex gap-[10px]">
            <Mezo label="Doboz méret">
              <input
                value={urlap.boxSize}
                onChange={(e) => setUrlap({ ...urlap, boxSize: e.target.value })}
                className={FLD}
              />
            </Mezo>
            <Mezo label="Db/doboz">
              <input
                type="number"
                value={urlap.piecesPerBox}
                onChange={(e) => setUrlap({ ...urlap, piecesPerBox: e.target.value })}
                className={`${FLD} num`}
              />
            </Mezo>
            <Mezo label="Doboz/raklap">
              <input
                type="number"
                value={urlap.boxesPerPallet}
                onChange={(e) => setUrlap({ ...urlap, boxesPerPallet: e.target.value })}
                className={`${FLD} num`}
              />
            </Mezo>
          </div>
          <div className="flex gap-[10px]">
            <Mezo label="Raktár">
              <input
                value={urlap.warehouse}
                onChange={(e) => setUrlap({ ...urlap, warehouse: e.target.value })}
                className={FLD}
              />
            </Mezo>
            <Mezo label="Min. készlet riasztás">
              <input
                type="number"
                value={urlap.lowStockThreshold}
                onChange={(e) => setUrlap({ ...urlap, lowStockThreshold: e.target.value })}
                className={`${FLD} num`}
              />
            </Mezo>
          </div>
          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={urlap.autoUpdateInventory}
              onChange={(e) => setUrlap({ ...urlap, autoUpdateInventory: e.target.checked })}
              className="h-4 w-4"
            />
            Automatikus készletfrissítés
          </label>
          <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Megjegyzés
            <textarea
              value={urlap.notes}
              rows={3}
              onChange={(e) => setUrlap({ ...urlap, notes: e.target.value })}
              className="rounded-[9px] border border-border-2 bg-surface px-3 py-2 text-[14px]"
            />
          </label>
        </div>
      </OldalsavPanel>
    </div>
  )
}
