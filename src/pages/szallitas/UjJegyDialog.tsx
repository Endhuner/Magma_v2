/**
 * Új szállítólevél / CMR kiállítása (10. terv 4. feladat; a v3
 * IssueDateDialog + rendelés-kijelölés mása, EGY szerver-hívással).
 *
 *  1. Típus (SZL / CMR — a CMR-hez kísérő szállítólevél automatikusan készül).
 *  2. Rendelés-kijelölés az aktív státuszokra szűrve, hátralék-oszloppal
 *     (`/delivery-notes/shipped-summary`); egy jegy egy vevőé — vegyes
 *     kijelölésnél a mentés tilt és magyaráz.
 *  3. Kiállítási adatok: dátum + rendelésenként szállított db (előtöltve a
 *     hátralékkal) · doboz · raklap · bruttó súly; túligénylés figyelmeztet,
 *     de enged (7.4).
 *  4. `POST /delivery-notes/issue` — hiánynál a szerver NEM commitol, hanem
 *     megerősítő dialógus-adatot ad (65. döntés); a megerősítés UGYANAZT a
 *     hívást küldi `confirmShortage`-dzsal.
 *  5. Siker után a szülő kapja a teljesen fedezett rendeléseket a
 *     Kiszállítva-FELAJÁNLÁSHOZ (59. döntés) — státuszt ez a folyamat nem ír.
 */
import { useMemo, useState, type ReactElement } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { BTN, BTN2, FLD, TD, TH } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { keys, useList, type Versioned } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'
import { AKTIV_ALLAPOTOK, datumMegjelenit, hatralek } from '../rendelesSeged'
import {
  csomagolasElotoltes,
  hatralekCella,
  jegyElotoltesDb,
  keszElore,
  tuligenyles,
} from './szallitasSeged'

// ---------------------------------------------------------------------------
// Szerver-alakok
// ---------------------------------------------------------------------------

interface RendelesSor extends Versioned {
  customerId: string
  customerNameSnapshot: string
  productName: string
  orderNumber: string
  ownOrderNumber: string
  amountPc: number
  /** A rendelés határideje — a listában oszlop, hogy legyen mi alapján választani. */
  requiredDate: string
  boxesCount: number | null
  palletsCount: number | null
  grossWeightKg: number | null
  /** A rendelésre BEFAGYASZTOTT db/doboz (0005) — a doboz-előtöltés alapja. */
  piecesPerBox: number | null
  status: string
}

/** A `deliveryService.ShortageRow` kliens-alakja (65. döntés). */
interface HianySor {
  orderId: string
  orderNumber: string
  productName: string
  requested: number
  available: number
  shortage: number
}

export interface FelajanlhatoRendeles {
  id: string
  orderNumber: string
  updatedAt: string
}

/** Sor, amire a papír mennyiséget állít, de a raktár nem mozdult (F5). */
interface NincsMozgasSor {
  orderNumber: string
  productName: string
  shipNow: number
  alreadyDeducted: number
  amountPc: number
}

interface KiallitasValasz {
  requiresConfirmation?: boolean
  shortages: HianySor[]
  noStockMovement?: NincsMozgasSor[]
  orders?: Array<FelajanlhatoRendeles & { fullyShipped: boolean }>
  note?: { type: 'delivery' | 'cmr' }
}

/** Rendelésenkénti beviteli sor — sztringben, ahogy a mezők élnek. */
interface BevitelSor {
  qtyPc: string
  boxes: string
  pallets: string
  suly: string
  /**
   * A csomagolás-mezőket KÉZZEL írták át — innentől a darabszám változása nem
   * számolja újra őket (a felhasználó szava az utolsó).
   */
  kezi?: boolean
}

function maISO(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function szamVagyNull(mezo: string): number | null {
  const t = mezo.trim()
  return t === '' ? null : Number(t)
}

export interface UjJegyDialogProps {
  open: boolean
  onClose: () => void
  /** Siker után: a TELJESEN fedezett rendelések a Kiszállítva-felajánláshoz. */
  onSiker: (felajanlhatok: FelajanlhatoRendeles[]) => void
}

export function UjJegyDialog({ open, onClose, onSiker }: UjJegyDialogProps): ReactElement {
  const [tipus, setTipus] = useState<'delivery' | 'cmr'>('delivery')
  const [kereses, setKereses] = useState('')
  const [issueDate, setIssueDate] = useState(maISO)
  const [kijelolt, setKijelolt] = useState<Record<string, BevitelSor>>({})
  // A hiány-megerősítő dialógus adata (65. döntés) — `null`, amíg nincs hiány.
  const [hiany, setHiany] = useState<HianySor[] | null>(null)

  // Aktív rendelések (Felvéve · Gyártásban · Kész · Szünetel) — a dialógushoz
  // `orders: read` kell (a kiállító munkafolyamat kimondott előfeltétele).
  const rendelesek = useList<RendelesSor>('orders', {
    status: AKTIV_ALLAPOTOK.join(','),
    limit: 500,
    sort: 'orderNumber',
  })

  // Rendelésenkénti szállított összeg — ebből a hátralék (59. döntés).
  const osszesito = useQuery({
    queryKey: [...keys.resource('delivery-notes'), 'shipped-summary'],
    queryFn: () => apiFetch<Record<string, number>>('/delivery-notes/shipped-summary'),
  })
  const szallitott = osszesito.data ?? {}

  const sorok = rendelesek.data?.items ?? []
  const szurt = useMemo(() => {
    const tu = kereses.trim().toLowerCase()
    const talalatok =
      tu === ''
        ? [...sorok]
        : sorok.filter((r) =>
            [r.orderNumber, r.ownOrderNumber, r.productName, r.customerNameSnapshot].some((mezo) =>
              mezo.toLowerCase().includes(tu),
            ),
          )
    // A KÉSZ (zöld) rendelések előre — az indoklás és a próba a segédben
    // (`szallitasSeged.keszElore`).
    return keszElore(talalatok)
  }, [sorok, kereses])

  const kijeloltSorok = sorok.filter((r) => r.id in kijelolt)
  // Egy jegy egy vevőé (v3 7.8) — vegyes kijelölésnél tiltunk és magyarázunk.
  const vegyesVevo = new Set(kijeloltSorok.map((r) => r.customerId)).size > 1

  const rendelesHatralek = (r: RendelesSor): number => hatralek(r.amountPc, szallitott[r.id] ?? 0)

  const valt = (r: RendelesSor): void => {
    setKijelolt((elozo) => {
      if (r.id in elozo) {
        const { [r.id]: _torolt, ...maradek } = elozo
        return maradek
      }
      // Előtöltés: szállított db = HÁTRALÉK, a doboz/raklap/súly pedig EHHEZ a
      // mennyiséghez igazítva. Korábban a rendelés TELJES értékei kerültek ide,
      // és aki csak rábólintott az előtöltésre, 200 db-ot küldött ki „10
      // dobozban, 2 raklapon, 230 kg-mal" (lánc-2).
      // Nulla hátraléknál a TELJES rendelt mennyiség — lásd `jegyElotoltesDb`.
      const qtyPc = jegyElotoltesDb(r.amountPc, szallitott[r.id] ?? 0)
      return { ...elozo, [r.id]: { qtyPc: String(qtyPc), ...csomagolasElotoltes(r, qtyPc) } }
    })
  }

  const sorFrissit = (id: string, patch: Partial<BevitelSor>): void => {
    setKijelolt((elozo) => {
      const sor = { ...elozo[id], ...patch }
      // A csomagolás követi a darabszámot, amíg kézzel hozzá nem nyúltak.
      if ('qtyPc' in patch && sor.kezi !== true) {
        const r = sorok.find((x) => x.id === id)
        if (r !== undefined) {
          Object.assign(sor, csomagolasElotoltes(r, Number(sor.qtyPc === '' ? 0 : sor.qtyPc)))
        }
      }
      if ('boxes' in patch || 'pallets' in patch || 'suly' in patch) sor.kezi = true
      return { ...elozo, [id]: sor }
    })
  }

  const mentes = useMutation({
    mutationFn: (confirmShortage: boolean) =>
      apiFetch<KiallitasValasz>('/delivery-notes/issue', {
        method: 'POST',
        body: {
          type: tipus,
          orderIds: Object.keys(kijelolt),
          issueDate,
          shipped: Object.fromEntries(
            Object.entries(kijelolt).map(([id, sor]) => [
              id,
              {
                qtyPc: Number(sor.qtyPc.trim() === '' ? 0 : sor.qtyPc),
                boxes: szamVagyNull(sor.boxes),
                pallets: szamVagyNull(sor.pallets),
                grossWeightKg: sor.suly.trim() === '' ? null : sor.suly.trim(),
              },
            ]),
          ),
          ...(confirmShortage ? { confirmShortage: true } : {}),
        },
      }),
    onSuccess: async (valasz) => {
      if (valasz.requiresConfirmation === true) {
        // KÉTFÁZISÚ HIÁNY: semmi nem commitolódott — az ember dönt.
        setHiany(valasz.shortages)
        return
      }
      setHiany(null)
      toast.success(
        valasz.note?.type === 'cmr'
          ? 'CMR és kísérő szállítólevél kiállítva — a sorszámot az első nyomtatás adja.'
          : 'Szállítólevél kiállítva — a sorszámot az első nyomtatás adja.',
      )
      // F5: a papír mennyiséget állít, a polc viszont nem mozdult (a rendelésre
      // már minden le van vonva). Ez jogos eset — pótló vagy helyesbítő
      // bizonylat —, de eddig NÉMÁN ment át. Most kimondjuk; a napló is őrzi.
      const nincsMozgas = valasz.noStockMovement ?? []
      if (nincsMozgas.length > 0) {
        toast.warning(
          `Készletmozgás nélkül állt ki: ${nincsMozgas
            .map((n) => `${n.productName || n.orderNumber} (${n.shipNow} db)`)
            .join(', ')} — ezekre a rendelésekre már minden le van vonva, ezért a raktár nem változott.`,
        )
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.resource('delivery-notes') }),
        queryClient.invalidateQueries({ queryKey: keys.resource('inventory') }),
      ])
      onSiker((valasz.orders ?? []).filter((o) => o.fullyShipped))
    },
  })

  const mentesTiltva =
    kijeloltSorok.length === 0 || vegyesVevo || issueDate === '' || mentes.isPending

  return (
    <OldalsavPanel
      open={open}
      onClose={onClose}
      // KÖZÉPEN, TELJES SZÉLESSÉGBEN (a tulajdonos kérése). A 440 px-es
      // oldalsávban a státusz, a rendelésszám, a termék, a vevő és a hátralék
      // nem fért el egy sorban, és a szem nem tudta összevetni a sorokat —
      // márpedig itt pont az a munka, hogy a sok rendelés közül kiválaszd a
      // jót.
      meret="kozep"
      title="Új szállítólevél / CMR"
      footer={
        <div className="flex items-center gap-[10px]">
          <div className="flex-1" />
          <button type="button" onClick={onClose} className={BTN2}>
            Mégse
          </button>
          <button
            type="button"
            disabled={mentesTiltva}
            onClick={() => mentes.mutate(false)}
            className={BTN}
          >
            Kiállítás
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-[14px]">
        {/* --- 1. Típus --- */}
        <div className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">Típus</span>
          <div className="flex overflow-hidden self-start rounded-[9px] border border-border-2">
            {(
              [
                ['delivery', 'Szállítólevél'],
                ['cmr', 'CMR'],
              ] as const
            ).map(([t, cimke]) => (
              <button
                key={t}
                type="button"
                onClick={() => setTipus(t)}
                className={`h-[var(--btn)] px-[13px] text-[13px] ${
                  tipus === t ? 'bg-brand font-medium text-brand-fg' : 'bg-surface'
                }`}
              >
                {cimke}
              </button>
            ))}
          </div>
          {tipus === 'cmr' && (
            <p className="text-[12.5px] text-fg-2">
              A CMR-hez kísérő szállítólevél automatikusan készül (egy párban).
            </p>
          )}
        </div>

        {/* --- 2. Rendelés-kijelölés --- */}
        <div className="flex flex-col gap-[6px]">
          <span className="text-[12px] font-medium text-fg-2">
            Rendelések (aktív státuszúak — több is kijelölhető, egy vevőtől)
          </span>
          <input
            value={kereses}
            onChange={(e) => setKereses(e.target.value)}
            placeholder="Keresés: rendelésszám, termék, vevő…"
            className={FLD}
          />
          {rendelesek.isPending ? (
            <p className="text-[13px] text-fg-2">Betöltés…</p>
          ) : rendelesek.isError ? (
            <p className="text-[13px] text-bad">A rendelés-lista nem tölthető be.</p>
          ) : (
            <div className="max-h-[42vh] overflow-y-auto rounded-[9px] border border-border">
              {szurt.length === 0 ? (
                <p className="px-3 py-2 text-[13px] text-fg-2">Nincs aktív rendelés a keresésre.</p>
              ) : (
                <table className="w-full border-collapse text-[13px]">
                  <thead className="sticky top-0 z-10 bg-panel">
                    <tr>
                      <th className={`${TH} w-[36px]`} aria-label="Kijelölés" />
                      <th className={TH}>Állapot</th>
                      {/* A HATÁRIDŐ a Rendelések lista sorrendjét követi (ott is
                          az Állapot után áll) — eszerint dől el, mit kell most
                          szállítani. */}
                      <th className={TH}>Határidő</th>
                      <th className={TH}>Rendelés</th>
                      <th className={TH}>Saját rend. szám</th>
                      <th className={TH}>Termék</th>
                      <th className={TH}>Vevő</th>
                      {/* A RENDELT a hátralék ELŐTT: enélkül a hátralék-szám
                          magában állt, és nem volt mihez mérni. */}
                      <th className={`${TH} text-right`}>Rendelt (db)</th>
                      <th className={`${TH} text-right`}>Hátralék (db)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {szurt.map((r) => (
                      // `pp-row` + `data-status`: UGYANAZ a színrendszer, mint a
                      // Rendelések táblán — az egész sor viseli az állapot
                      // színét, tehát a zöld (Kész) sorok ránézésre kiugranak.
                      <tr
                        key={r.id}
                        className="pp-row cursor-pointer"
                        data-status={r.status}
                        // A kattintás a soron is kijelöl, de NEM duplán: ha a
                        // jelölőnégyzetről jött, azt a saját onChange-e kezeli.
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest('input') === null) valt(r)
                        }}
                      >
                        <td className={TD}>
                          <input
                            type="checkbox"
                            checked={r.id in kijelolt}
                            onChange={() => valt(r)}
                            aria-label={`${r.orderNumber || r.productName} kijelölése`}
                          />
                        </td>
                        <td className={TD}>
                          <span className="pp-status" data-status={r.status}>
                            {r.status}
                          </span>
                        </td>
                        <td className={`${TD} num`}>{datumMegjelenit(r.requiredDate)}</td>
                        <td className={`${TD} num font-medium`}>{r.orderNumber || '—'}</td>
                        <td className={`${TD} num text-fg-2`}>{r.ownOrderNumber || '—'}</td>
                        <td className={TD}>{r.productName}</td>
                        <td className={`${TD} text-fg-2`}>{r.customerNameSnapshot}</td>
                        <td className={`${TD} num text-right`}>{r.amountPc}</td>
                        <td className={`${TD} num text-right text-fg-2`}>
                          {osszesito.isPending ? '…' : hatralekCella(r.amountPc, szallitott[r.id] ?? 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
          {vegyesVevo && (
            <p className="rounded-[9px] bg-warn-soft px-3 py-2 text-[12.5px] text-warn">
              Több vevő rendelése van kijelölve — egy jegy egy vevőé.
            </p>
          )}
        </div>

        {/* --- 3. Kiállítási adatok --- */}
        <label className="flex flex-col gap-[5px] self-start">
          <span className="text-[12px] font-medium text-fg-2">Kiállítás dátuma</span>
          <input
            type="date"
            value={issueDate}
            onChange={(e) => setIssueDate(e.target.value)}
            className={FLD}
          />
        </label>

        {kijeloltSorok.map((r) => {
          const sor = kijelolt[r.id]
          const h = rendelesHatralek(r)
          const tul = tuligenyles(Number(sor.qtyPc === '' ? 0 : sor.qtyPc), h)
          return (
            <div key={r.id} className="rounded-[9px] border border-border p-[10px]">
              <p className="mb-[8px] text-[13px] font-medium">
                {r.orderNumber || r.productName}
                <span className="text-fg-2">
                  {' '}· rendelt {r.amountPc} db · hátralék {h} db
                </span>
              </p>
              <div className="grid grid-cols-2 gap-[8px] sm:grid-cols-4">
                {(
                  [
                    ['Szállított db', 'qtyPc'],
                    ['Doboz', 'boxes'],
                    ['Raklap', 'pallets'],
                    ['Bruttó súly (kg)', 'suly'],
                  ] as Array<[string, 'qtyPc' | 'boxes' | 'pallets' | 'suly']>
                ).map(([cimke, mezo]) => (
                  <label key={mezo} className="flex flex-col gap-[4px]">
                    <span className="text-[11.5px] text-fg-2">{cimke}</span>
                    <input
                      inputMode={mezo === 'suly' ? 'decimal' : 'numeric'}
                      value={sor[mezo]}
                      onChange={(e) =>
                        sorFrissit(r.id, {
                          [mezo]:
                            mezo === 'suly'
                              ? e.target.value.replace(/[^\d.,]/g, '').replace(',', '.')
                              : e.target.value.replace(/\D/g, ''),
                        })
                      }
                      className={`${FLD} num w-full`}
                    />
                  </label>
                ))}
              </div>
              {tul !== null && (
                <p className="mt-[6px] rounded-[7px] bg-warn-soft px-[8px] py-[5px] text-[12px] text-warn">
                  {tul}
                </p>
              )}
            </div>
          )
        })}
      </div>

      {/* --- Hiány-megerősítés (65. döntés): semmi nem íródott még --- */}
      {hiany !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-[520px] rounded-[var(--radius-lg)] border border-border bg-surface p-5">
            <h2 className="font-serif text-[18px] font-semibold">Készlethiány</h2>
            <p className="mt-2 text-[14px] text-fg-2">
              A készlet nem fedi a kért mennyiséget. Még semmi nem íródott — döntsd el, hogyan
              folytatjuk:
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className={TH}>Rendelés</th>
                    <th className={`${TH} text-right`}>Kért</th>
                    <th className={`${TH} text-right`}>Készleten</th>
                    <th className={`${TH} text-right`}>Hiány</th>
                  </tr>
                </thead>
                <tbody>
                  {hiany.map((s) => (
                    <tr key={s.orderId}>
                      <td className={TD}>{s.orderNumber || s.productName}</td>
                      <td className={`${TD} num text-right`}>{s.requested}</td>
                      <td className={`${TD} num text-right`}>{s.available}</td>
                      <td className={`${TD} num text-right text-bad`}>{s.shortage}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setHiany(null)} className={BTN2}>
                Mégse
              </button>
              <button
                type="button"
                disabled={mentes.isPending}
                onClick={() => mentes.mutate(true)}
                className={BTN}
              >
                Levonás a készlet erejéig — folytatás
              </button>
            </div>
          </div>
        </div>
      )}
    </OldalsavPanel>
  )
}
