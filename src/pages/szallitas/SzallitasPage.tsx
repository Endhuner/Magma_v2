/**
 * `/szallitas` — Szállítólevelek és CMR-ek listája (10. terv 4. feladat).
 *
 *  - Statisztika-kártyák a SZŰRT halmazra (a felirat mondja is ki).
 *  - Szűrők: kereső (sorszám/vevő/fájlnév), típus, dátum-gyorsgombok +
 *    egyéni tartomány; eszközönként megjegyezve (`pp-szallitas-nezet`).
 *  - Tábla: sorszám (üresnél „nincs sorszám" — a pecsét az első nyomtatásé,
 *    50. döntés) · típus · vevő · rendelés-darab · dátumok · „örökölt" badge
 *    (pillanatkép nélküli jegy) · CMR–SZL pár-jelölés.
 *  - Nyomtatás a meglévő pdf-úton (`POST /generate-pdf`): első nyomtatásnál a
 *    szerver pecsétel, a válasz sorszáma és az SSE a listát is frissíti.
 *  - Törlés lomtárba — a készletet NEM tölti vissza (kimondott v3-viselkedés).
 *  - Új jegy: `UjJegyDialog`; siker után Kiszállítva-FELAJÁNLÁS (59. döntés) —
 *    automatikus státusz-írás NINCS (53.), az ember dönt.
 */
import { useMemo, useState, type ReactElement } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Plus, Printer, Trash } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { levelAllows } from '@produktivpro/contracts'
import { BTN, BTN2, FLD, TD, TH } from '@/components/tabla'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { apiFetch } from '@/lib/apiFetch'
import { formatHuDateTime } from '@/lib/formatDate'
import { useCanWrite, useLevels } from '@/lib/permissions'
import { keys, useList, useRemove, useUpdate, type Versioned } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'
import { datumMegjelenit } from '../rendelesSeged'
import { UjJegyDialog, type FelajanlhatoRendeles } from './UjJegyDialog'
import {
  gyorsTartomany,
  nezetIr,
  nezetOlvas,
  orokolt,
  sorszamFelirat,
  statisztika,
  szurtJegyek,
  type DatumGyors,
  type JegyTipusSzuro,
  type SzallitasNezet,
} from './szallitasSeged'

// ---------------------------------------------------------------------------
// Szerver-alak — apps/api/src/routes/deliveryNotes.ts (crudFactory)
// ---------------------------------------------------------------------------

interface JegySor extends Versioned {
  type: 'delivery' | 'cmr'
  sequenceNumber: string
  customer: string
  orderIds: string[]
  fileName: string
  issueDate: string | null
  customerSnapshotAt: string
  linkedNoteId: string | null
  createdAt: string
}

interface PdfValasz {
  filename: string
  pdfBase64: string
  warnings: string[]
  sequenceNumber?: string
}

const TIPUS_CIMKE: Record<JegySor['type'], string> = { delivery: 'SZL', cmr: 'CMR' }

/** A mai nap `YYYY-MM-DD` — helyi idő szerint (a kiállítás is helyi nap). */
function maISO(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

export function SzallitasPage(): ReactElement {
  const irhat = useCanWrite('delivery-notes')
  const irhatRendelest = useCanWrite('orders')
  const levels = useLevels()
  // A nyomtatás-gomb aktívságát a pdf-document jog dönti (a szerver úgyis
  // méri — a gomb csak ne hazudjon).
  const nyomtathat = levels !== null && levelAllows(levels['pdf-document'], 'read')

  const [nezet, setNezet] = useState<SzallitasNezet>(nezetOlvas)
  const [ujNyitva, setUjNyitva] = useState(false)
  // Kiszállítva-FELAJÁNLÁS sor (59. döntés) — a kiállítás után, sorban.
  const [ajanlatok, setAjanlatok] = useState<FelajanlhatoRendeles[]>([])

  const frissit = (patch: Partial<SzallitasNezet>): void => {
    setNezet((elozo) => {
      const uj = { ...elozo, ...patch }
      nezetIr(uj)
      return uj
    })
  }

  const gyorsValt = (gyors: DatumGyors): void => {
    // Az aktív gyorsgomb újrakattintása kikapcsol (mind).
    const cel = nezet.gyors === gyors ? 'mind' : gyors
    frissit({ gyors: cel, ...gyorsTartomany(cel, maISO()) })
  }

  const jegyek = useList<JegySor>('delivery-notes', { limit: 500 })
  const sorok = jegyek.data?.items ?? []
  const szurt = useMemo(
    () =>
      szurtJegyek(sorok, {
        tipus: nezet.tipus,
        szoveg: nezet.szoveg,
        tol: nezet.tol,
        ig: nezet.ig,
      }),
    [sorok, nezet],
  )
  const stat = useMemo(() => statisztika(szurt, maISO().slice(0, 7)), [szurt])
  // Pár-felirat: a linked jegy sorszáma a betöltött listából.
  const sorszamId = useMemo(() => new Map(sorok.map((j) => [j.id, j.sequenceNumber])), [sorok])

  // --- Nyomtatás / előnézet (a meglévő pdf-út) --------------------------
  const nyomtatas = useMutation({
    mutationFn: (jegy: JegySor) =>
      apiFetch<PdfValasz>('/generate-pdf', {
        method: 'POST',
        body: { kind: jegy.type, entityId: jegy.id },
      }),
    onSuccess: async (valasz) => {
      // base64 → Blob-letöltés (a pdf.ts fejléce szerinti kliens-minta).
      const bytes = Uint8Array.from(atob(valasz.pdfBase64), (c) => c.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
      const a = document.createElement('a')
      a.href = url
      a.download = valasz.filename
      a.click()
      URL.revokeObjectURL(url)
      for (const figyelmeztetes of valasz.warnings) toast.warning(figyelmeztetes)
      // Első nyomtatásnál a szerver pecsételt — a lista mutassa a sorszámot.
      await queryClient.invalidateQueries({ queryKey: keys.resource('delivery-notes') })
    },
  })

  const torles = useRemove('delivery-notes')
  const torol = (jegy: JegySor): void => {
    const biztos = window.confirm(
      `Biztosan törlöd a(z) „${sorszamFelirat(jegy.sequenceNumber)}" jegyet? Lomtárba kerül. A készletet NEM tölti vissza.`,
    )
    if (biztos) torles.mutate(jegy.id)
  }

  // --- Kiszállítva-felajánlás elfogadása (PATCH a kapott verzióval) -----
  const rendelesValt = useUpdate<Versioned>('orders')
  const ajanlat = ajanlatok[0] ?? null
  const ajanlatZar = (): void => setAjanlatok((a) => a.slice(1))

  const GYORSOK: Array<[DatumGyors, string]> = [
    ['ma', 'Ma'],
    ['7nap', '7 nap'],
    ['30nap', '30 nap'],
  ]

  return (
    <div className="flex flex-col gap-[14px]">
      {/* --- Statisztika-kártyák (a szűrt halmazra) --- */}
      <div className="grid grid-cols-2 gap-[10px] sm:grid-cols-4">
        {(
          [
            ['Össz jegy (szűrt)', stat.ossz],
            ['Szállítólevél', stat.szl],
            ['CMR', stat.cmr],
            ['E havi', stat.eHavi],
          ] as const
        ).map(([cimke, ertek]) => (
          <div key={cimke} className="rounded-[var(--radius-lg)] border border-border bg-surface px-[14px] py-[10px]">
            <p className="text-[12px] text-fg-2">{cimke}</p>
            <p className="num text-[22px] font-semibold">{ertek}</p>
          </div>
        ))}
      </div>

      {/* --- Szűrők --- */}
      <div className="flex flex-wrap items-center gap-[10px]">
        <input
          value={nezet.szoveg}
          onChange={(e) => frissit({ szoveg: e.target.value })}
          placeholder="Keresés: sorszám, vevő, fájlnév…"
          aria-label="Jegyek keresése"
          className={`${FLD} w-[260px]`}
        />
        <div className="flex overflow-hidden rounded-[9px] border border-border-2">
          {(
            [
              ['mind', 'Mind'],
              ['delivery', 'SZL'],
              ['cmr', 'CMR'],
            ] as Array<[JegyTipusSzuro, string]>
          ).map(([t, cimke]) => (
            <button
              key={t}
              type="button"
              onClick={() => frissit({ tipus: t })}
              className={`h-[var(--btn)] px-[13px] text-[13px] ${
                nezet.tipus === t ? 'bg-brand font-medium text-brand-fg' : 'bg-surface'
              }`}
            >
              {cimke}
            </button>
          ))}
        </div>
        <div className="flex overflow-hidden rounded-[9px] border border-border-2">
          {GYORSOK.map(([g, cimke]) => (
            <button
              key={g}
              type="button"
              onClick={() => gyorsValt(g)}
              className={`h-[var(--btn)] px-[13px] text-[13px] ${
                nezet.gyors === g ? 'bg-brand font-medium text-brand-fg' : 'bg-surface'
              }`}
            >
              {cimke}
            </button>
          ))}
        </div>
        <input
          type="date"
          value={nezet.tol}
          onChange={(e) => frissit({ gyors: 'egyeni', tol: e.target.value })}
          aria-label="Kiállítás dátuma ettől"
          className={FLD}
        />
        <span className="text-fg-2">–</span>
        <input
          type="date"
          value={nezet.ig}
          onChange={(e) => frissit({ gyors: 'egyeni', ig: e.target.value })}
          aria-label="Kiállítás dátuma eddig"
          className={FLD}
        />
        <div className="flex-1" />
        {irhat && (
          <button type="button" onClick={() => setUjNyitva(true)} className={BTN}>
            <Plus size={16} />
            Új szállítólevél / CMR
          </button>
        )}
      </div>

      {/* --- Tábla --- */}
      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={TH}>Sorszám</th>
              <th className={TH}>Típus</th>
              <th className={TH}>Vevő</th>
              <th className={`${TH} text-right`}>Rendelés</th>
              <th className={TH}>Kiállítva</th>
              <th className={TH}>Létrehozva</th>
              <th className={TH}>Jelzők</th>
              <th className={TH}></th>
            </tr>
          </thead>
          <tbody>
            {jegyek.isPending || jegyek.isError || szurt.length === 0 ? (
              <TablaAllapotSor
                colSpan={8}
                isLoading={jegyek.isPending}
                error={jegyek.error}
                uresSzoveg={
                  sorok.length === 0 ? 'Még nincs kiállított jegy.' : 'Nincs a szűrésre illeszkedő jegy.'
                }
                refetch={() => void jegyek.refetch()}
              />
            ) : (
              szurt.map((j) => (
                <tr key={j.id} className="hover:bg-panel">
                  <td className={TD}>
                    {j.sequenceNumber !== '' ? (
                      <span className="num font-medium">{j.sequenceNumber}</span>
                    ) : (
                      <span className="text-fg-2">{sorszamFelirat('')}</span>
                    )}
                  </td>
                  <td className={TD}>
                    <span
                      className={`rounded-full px-[9px] py-[3px] text-[11.5px] font-medium ${
                        j.type === 'cmr' ? 'bg-warn-soft text-warn' : 'bg-ok-soft text-ok'
                      }`}
                    >
                      {TIPUS_CIMKE[j.type]}
                    </span>
                  </td>
                  <td className={TD}>{j.customer !== '' ? j.customer : '—'}</td>
                  <td className={`${TD} num text-right`}>{j.orderIds.length}</td>
                  <td className={TD}>{datumMegjelenit(j.issueDate)}</td>
                  <td className={TD}>{formatHuDateTime(j.createdAt)}</td>
                  <td className={TD}>
                    <span className="flex items-center gap-[6px]">
                      {orokolt(j) && (
                        <span
                          className="rounded-full bg-panel px-[9px] py-[3px] text-[11.5px] text-fg-2"
                          title="Pillanatkép nélküli, v3-ból örökölt jegy — nyomtatása a MAI vevőtörzsből, sablonból és feladó-adatból megy."
                        >
                          örökölt
                        </span>
                      )}
                      {j.linkedNoteId !== null && (
                        <span
                          className="rounded-full bg-panel px-[9px] py-[3px] text-[11.5px] text-fg-2"
                          title={`A CMR–SZL pár másik jegye: ${sorszamFelirat(sorszamId.get(j.linkedNoteId) ?? '')}`}
                        >
                          pár
                        </span>
                      )}
                    </span>
                  </td>
                  <td className={`${TD} text-right whitespace-nowrap`}>
                    <button
                      type="button"
                      disabled={!nyomtathat || nyomtatas.isPending}
                      onClick={() => nyomtatas.mutate(j)}
                      className={BTN2}
                      title={
                        j.sequenceNumber === ''
                          ? 'Nyomtatás — az első nyomtatás pecsételi a sorszámot'
                          : 'Újranyomtatás a tárolt sorszámmal'
                      }
                    >
                      <Printer size={15} />
                      Nyomtatás
                    </button>
                    {irhat && (
                      <button
                        type="button"
                        disabled={torles.isPending}
                        onClick={() => torol(j)}
                        className={`${BTN2} ml-[6px]`}
                      >
                        <Trash size={15} />
                        Törlés
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* --- Új jegy dialógus --- */}
      {ujNyitva && (
        <UjJegyDialog
          open
          onClose={() => setUjNyitva(false)}
          onSiker={(felajanlhatok) => {
            setUjNyitva(false)
            // A felajánlás-gomb CSAK orders-írással látszik (a pecsét úgyis
            // ezt a jogot kéri) — jog nélkül a sor egyszerűen elmarad.
            if (irhatRendelest) setAjanlatok(felajanlhatok)
          }}
        />
      )}

      {/* --- Kiszállítva-FELAJÁNLÁS (59. döntés — az ember lépteti, 53.) --- */}
      {ajanlat !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-[420px] rounded-[var(--radius-lg)] border border-border bg-surface p-5">
            <h2 className="font-serif text-[18px] font-semibold">Teljes mennyiség kiszállítva</h2>
            <p className="mt-2 text-[14px] text-fg-2">
              A(z) <span className="font-medium text-fg">{ajanlat.orderNumber}</span> rendelés teljes
              mennyisége kiszállítva. Átállítod Kiszállítva-ra?
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={ajanlatZar} className={BTN2}>
                Még nem
              </button>
              <button
                type="button"
                disabled={rendelesValt.isPending}
                onClick={() => {
                  rendelesValt.mutate({
                    alap: { id: ajanlat.id, updatedAt: ajanlat.updatedAt },
                    patch: { status: 'Kiszállítva' },
                  })
                  ajanlatZar()
                }}
                className={BTN}
              >
                Kiszállítva-ra állítás
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
