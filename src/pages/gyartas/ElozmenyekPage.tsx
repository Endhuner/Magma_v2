/**
 * `/gyartas/elozmenyek` — Gyártás előzmények (9. terv 3. feladat).
 *
 * Olvasó nézet a 2. feladat adatain: az ÖSSZES műszak táblázata, nem
 * archívum. A teljes lista memóriában szűrődik (55 sor — lapozás akkor, ha
 * valaha lassul); a szűrők: dátum-tól/-ig, gép- és vevő-választó a lista
 * SAJÁT értékkészletéből, szabadszöveg. Az összesítő csempék a lista ALJÁN a
 * SZŰRT halmazra számolnak — a felirat ki is mondja (a rendeléslista-
 * összesítő idiómája). A gép nélküli migrált sor (16 él az adatban) „—"-sal
 * jelenik meg, gép-szűrőnél kiesik.
 */
import { useMemo, useState, type ReactElement } from 'react'
import { CaretDown, CaretUp } from '@phosphor-icons/react'
import { muszakFelirat } from '@produktivpro/contracts'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { BTN2, FLD, TD, TH } from '@/components/tabla'
import { formatHuSzam } from '@/lib/formatSzam'
import { useList } from '@/lib/queries'
import { datumMegjelenit } from '@/pages/rendelesSeged'
import {
  osszesito,
  rendezettSorok,
  szurtSorok,
  type ElozmenySzuro,
  type SzurhetoSor,
} from './elozmenyekSeged'

/** A `GET /shifts` sora (apps/api/src/routes/production.ts) — a nézet szelete. */
interface ElozmenySor extends SzurhetoSor {
  id: string
  machineId: string | null
}

const URES_SZURO: Required<ElozmenySzuro> = { tol: '', ig: '', gepId: '', vevo: '', szoveg: '' }

/** A fejlécből rendezhető oszlopok — kulcs a `rendezettSorok` nyelvén. */
const RENDEZHETO = [
  ['datum', 'Dátum'],
  ['loves', 'Lövés'],
  ['darab', 'Darab'],
] as const

export function ElozmenyekPage(): ReactElement {
  const [szuro, setSzuro] = useState<Required<ElozmenySzuro>>(URES_SZURO)
  const [rendezes, setRendezes] = useState('-datum')

  const lista = useList<ElozmenySor>('shifts', { limit: 500 })
  const osszes = useMemo(() => lista.data?.items ?? [], [lista.data])

  // A gép- és vevő-választó a betöltött lista saját értékkészletéből épül.
  const gepek = useMemo(() => {
    const map = new Map<string, string>()
    for (const s of osszes) {
      if (s.machineId !== null && s.machineId !== '') map.set(s.machineId, s.machineName || s.machineId)
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], 'hu'))
  }, [osszes])
  const vevok = useMemo(
    () =>
      [...new Set(osszes.map((s) => s.customerName).filter((v) => v !== ''))].sort((a, b) =>
        a.localeCompare(b, 'hu'),
      ),
    [osszes],
  )

  const szurt = useMemo(() => szurtSorok(osszes, szuro), [osszes, szuro])
  const sorok = useMemo(() => rendezettSorok(szurt, rendezes), [szurt, rendezes])
  const osszegzes = osszesito(szurt)

  const szurve = Object.values(szuro).some((v) => v !== '')
  const csonkolva = lista.data !== undefined && lista.data.total > osszes.length

  function rendezesValt(kulcs: string): void {
    setRendezes(rendezes === kulcs ? `-${kulcs}` : kulcs)
  }

  function rendezesIkon(kulcs: string): ReactElement {
    if (rendezes === kulcs) return <CaretUp size={12} />
    if (rendezes === `-${kulcs}`) return <CaretDown size={12} />
    return <span className="w-[12px]" />
  }

  const fejlec = (kulcs: string, cimke: string, jobbra = false): ReactElement => (
    <th key={kulcs} className={`${TH} ${jobbra ? 'text-right' : ''}`}>
      <button
        type="button"
        onClick={() => rendezesValt(kulcs)}
        className="inline-flex items-center gap-[5px] uppercase"
      >
        {cimke} {rendezesIkon(kulcs)}
      </button>
    </th>
  )

  return (
    <div className="flex flex-col gap-[14px]">
      {/* --- Szűrősor --- */}
      <div className="flex flex-wrap items-center gap-[10px]">
        <label className="flex items-center gap-[6px] text-[13px] text-fg-2">
          Dátum
          <input
            type="date"
            value={szuro.tol}
            onChange={(e) => setSzuro({ ...szuro, tol: e.target.value })}
            aria-label="Dátum ettől"
            className={`${FLD} num`}
          />
          –
          <input
            type="date"
            value={szuro.ig}
            onChange={(e) => setSzuro({ ...szuro, ig: e.target.value })}
            aria-label="Dátum eddig"
            className={`${FLD} num`}
          />
        </label>
        <select
          value={szuro.gepId}
          onChange={(e) => setSzuro({ ...szuro, gepId: e.target.value })}
          aria-label="Szűrés gépre"
          className={FLD}
        >
          <option value="">Minden gép</option>
          {gepek.map(([id, nev]) => (
            <option key={id} value={id}>
              {nev}
            </option>
          ))}
        </select>
        <select
          value={szuro.vevo}
          onChange={(e) => setSzuro({ ...szuro, vevo: e.target.value })}
          aria-label="Szűrés vevőre"
          className={FLD}
        >
          <option value="">Minden vevő</option>
          {vevok.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
        <input
          value={szuro.szoveg}
          onChange={(e) => setSzuro({ ...szuro, szoveg: e.target.value })}
          placeholder="Keresés: termék, vevő, rendelésszám…"
          className={`${FLD} w-[260px]`}
        />
        {szurve && (
          <button type="button" onClick={() => setSzuro(URES_SZURO)} className={BTN2}>
            Szűrők törlése
          </button>
        )}
        <div className="flex-1" />
        <span className="text-[13px] text-fg-2">
          {lista.data !== undefined ? `${sorok.length} / ${lista.data.total} műszak` : ''}
        </span>
      </div>

      {csonkolva && (
        <p role="alert" className="text-[13px] font-medium text-bad">
          A lista az első {osszes.length} műszakra csonkolva — az összesítő is csak ezekre számol.
        </p>
      )}

      {/* --- Tábla --- */}
      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              {fejlec('datum', 'Dátum')}
              <th className={TH}>Műszak</th>
              <th className={TH}>Gép</th>
              <th className={TH}>Vevő</th>
              <th className={TH}>Termék</th>
              <th className={TH}>Rendelés</th>
              {fejlec('loves', 'Lövés', true)}
              {fejlec('darab', 'Darab', true)}
              <th className={TH}>Megjegyzés</th>
            </tr>
          </thead>
          <tbody>
            {lista.isPending || lista.error !== null || sorok.length === 0 ? (
              <TablaAllapotSor
                colSpan={9}
                isLoading={lista.isPending}
                error={lista.error}
                uresSzoveg={
                  szurve ? 'Nincs a szűrésnek megfelelő műszak.' : 'Még nincs rögzített műszak.'
                }
                refetch={lista.refetch}
              />
            ) : (
              sorok.map((s) => (
                // A du-műszak sora halvány háttérrel — ránézésre elválik a délelőttől.
                <tr key={s.id} className={s.shift === 'du' ? 'bg-panel' : ''}>
                  <td className={`${TD} num whitespace-nowrap`}>{datumMegjelenit(s.date)}</td>
                  <td className={TD}>{muszakFelirat(s.shift)}</td>
                  <td className={TD}>{s.machineName !== '' ? s.machineName : '—'}</td>
                  <td className={TD}>{s.customerName}</td>
                  <td className={TD}>
                    {s.productName}
                    {s.designation !== '' && (
                      <span className="text-fg-2"> ({s.designation})</span>
                    )}
                  </td>
                  <td className={`${TD} num`}>{s.orderNumber || s.ownOrderNumber}</td>
                  <td className={`${TD} num text-right`}>{formatHuSzam(s.shotsCount)}</td>
                  <td className={`${TD} num text-right font-medium`}>
                    {formatHuSzam(s.producedQuantity)}
                  </td>
                  <td className={`${TD} text-fg-2`}>{s.notes}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* --- Összesítő csempék a lista ALJÁN, a SZŰRT halmazra --- */}
      <div>
        <p className="mb-[6px] text-[12px] text-fg-2">
          Összesítő — {szurve ? 'a szűrt' : 'az összes'} {osszegzes.muszak} műszakra
        </p>
        <div className="grid grid-cols-2 gap-[10px] sm:grid-cols-4">
          {(
            [
              ['Műszak', osszegzes.muszak],
              ['Lövés', osszegzes.loves],
              ['Darab', osszegzes.darab],
              ['Átlag lövés/műszak', osszegzes.atlagLoves],
            ] as const
          ).map(([cimke, ertek]) => (
            <div
              key={cimke}
              className="rounded-[var(--radius-lg)] border border-border bg-surface px-4 py-3"
            >
              <p className="text-[12px] text-fg-2">{cimke}</p>
              <p className="num text-[22px] font-semibold">{formatHuSzam(ertek)}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
