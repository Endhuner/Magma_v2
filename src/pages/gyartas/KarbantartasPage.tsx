/**
 * `/gyartas/karbantartas` — Karbantartási napló (9. terv 5. feladat).
 *
 * Minimál napló-lista (elfogadott YAGNI, 00-dontesek 6. kör): hozzáadás és
 * törlés van, szerkesztés NINCS (a v3-ban sem volt, 0 sornyi adat mellett nem
 * hiányzik). Automatika (ismétlődés, értesítés) nem épül — a lejárat-badge
 * (`esedekessegBadge`) jelez.
 *
 * Rendezés: következő esedékesség szerint növekvő, az üres dátum a VÉGÉN —
 * ezért memóriában rendezünk, nem a szerver `sort`-jával (az az üres stringet
 * előre tenné).
 */
import { useMemo, useState, type ReactElement } from 'react'
import { Plus, Trash } from '@phosphor-icons/react'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { BTN, BTN2, FLD, TD, TH } from '@/components/tabla'
import { useCanWrite } from '@/lib/permissions'
import { useCreate, useList, useRemove, type Versioned } from '@/lib/queries'
import { esedekessegBadge } from './karbantartasSeged'

// ---------------------------------------------------------------------------
// Szerver-alakok és címkék
// ---------------------------------------------------------------------------

/** A `maintenance` crudFactory sora (`apps/api/src/routes/machines.ts`). */
interface Karbantartas extends Versioned {
  machineId: string
  type: string
  description: string
  performedAt: string
  nextDueAt: string
  performedBy: string
}

interface Gep extends Versioned {
  name: string
}

/** A séma `MAINTENANCE_TYPES` készletének magyar címkéi. */
const TIPUS_LABELS: Record<string, string> = {
  scheduled: 'Tervezett',
  repair: 'Javítás',
  inspection: 'Ellenőrzés',
}
const TIPUSOK = ['scheduled', 'repair', 'inspection']

const BADGE_SZIN: Record<string, string> = {
  destructive: 'bg-bad-soft text-bad',
  warning: 'bg-warn-soft text-warn',
  semleges: 'bg-panel text-fg-2',
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

interface Urlap {
  machineId: string
  type: string
  description: string
  performedAt: string
  nextDueAt: string
  performedBy: string
}

const URES_URLAP: Urlap = {
  machineId: '',
  type: 'scheduled',
  description: '',
  performedAt: '',
  nextDueAt: '',
  performedBy: '',
}

export function KarbantartasPage(): ReactElement {
  const irhat = useCanWrite('machines')

  const { data, isPending, isError, error, refetch } = useList<Karbantartas>('maintenance', {
    limit: 500,
  })
  const gepekQ = useList<Gep>('machines', { sort: 'name', limit: 100 })
  const gepek = gepekQ.data?.items ?? []
  const gepNevek = useMemo(() => new Map(gepek.map((g) => [g.id, g.name])), [gepek])

  const letrehoz = useCreate<Karbantartas>('maintenance')
  const torol = useRemove('maintenance')

  const [panelNyitva, setPanelNyitva] = useState(false)
  const [urlap, setUrlap] = useState<Urlap>(URES_URLAP)

  // Esedékesség szerint növekvő, az üres dátum a végén.
  const sorok = useMemo(
    () =>
      [...(data?.items ?? [])].sort((a, b) => {
        if (a.nextDueAt === '') return b.nextDueAt === '' ? 0 : 1
        if (b.nextDueAt === '') return -1
        return a.nextDueAt.localeCompare(b.nextDueAt)
      }),
    [data],
  )

  const lejartVagyKozelgo = useMemo(
    () =>
      sorok.filter((s) => {
        const b = esedekessegBadge(s.nextDueAt)
        return b !== null && b.szin !== 'semleges'
      }).length,
    [sorok],
  )

  function ujIndit(): void {
    setUrlap({ ...URES_URLAP, machineId: gepek[0]?.id ?? '' })
    setPanelNyitva(true)
  }

  function mentes(): void {
    if (!irhat || urlap.machineId === '' || urlap.description.trim() === '') return
    letrehoz.mutate(
      { ...urlap, description: urlap.description.trim() },
      { onSuccess: () => setPanelNyitva(false) },
    )
  }

  function torlesIndit(sor: Karbantartas): void {
    if (!irhat) return
    if (!window.confirm('Biztosan törlöd a karbantartási bejegyzést? A Lomtárba kerül.')) return
    torol.mutate(sor.id)
  }

  const mentesTiltva =
    urlap.machineId === '' || urlap.description.trim() === '' || letrehoz.isPending
  const oszlopok = irhat ? 7 : 6

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex flex-wrap items-center gap-[10px]">
        <span className="text-[13px] text-fg-2">
          {data ? `${data.total} bejegyzés` : ''}
          {lejartVagyKozelgo > 0 && (
            <span className="ml-[8px] rounded-full bg-warn-soft px-[8px] py-[2px] text-[12px] font-semibold text-warn">
              {lejartVagyKozelgo} lejárt/közelgő
            </span>
          )}
        </span>
        <div className="flex-1" />
        {irhat && (
          <button type="button" onClick={ujIndit} className={BTN}>
            <Plus size={16} />
            Új bejegyzés
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              <th className={TH}>Gép</th>
              <th className={TH}>Típus</th>
              <th className={TH}>Leírás</th>
              <th className={TH}>Elvégezve</th>
              <th className={TH}>Következő esedékesség</th>
              <th className={TH}>Elvégezte</th>
              {irhat && <th className={TH} />}
            </tr>
          </thead>
          <tbody>
            {isPending || isError || sorok.length === 0 ? (
              <TablaAllapotSor
                colSpan={oszlopok}
                isLoading={isPending}
                error={error}
                uresSzoveg="Még nincs karbantartási bejegyzés."
                refetch={refetch}
              />
            ) : (
              sorok.map((sor) => {
                const badge = esedekessegBadge(sor.nextDueAt)
                return (
                  <tr key={sor.id}>
                    <td className={`${TD} font-medium`}>
                      {gepNevek.get(sor.machineId) ?? sor.machineId}
                    </td>
                    <td className={TD}>{TIPUS_LABELS[sor.type] ?? sor.type}</td>
                    <td className={TD}>{sor.description}</td>
                    <td className={`${TD} num`}>{sor.performedAt || '—'}</td>
                    <td className={TD}>
                      {badge === null ? (
                        '—'
                      ) : (
                        <span
                          className={`rounded-full px-[8px] py-[2px] text-[12px] font-semibold ${BADGE_SZIN[badge.szin]}`}
                        >
                          {badge.felirat}
                        </span>
                      )}
                    </td>
                    <td className={`${TD} text-fg-2`}>{sor.performedBy || '—'}</td>
                    {irhat && (
                      <td className={`${TD} text-right`}>
                        <button
                          type="button"
                          onClick={() => torlesIndit(sor)}
                          disabled={torol.isPending}
                          aria-label="Bejegyzés törlése"
                          className="text-fg-2 hover:text-bad"
                        >
                          <Trash size={15} />
                        </button>
                      </td>
                    )}
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      <OldalsavPanel
        open={panelNyitva}
        onClose={() => setPanelNyitva(false)}
        title="Új karbantartási bejegyzés"
        footer={
          <div className="flex items-center gap-[10px]">
            <div className="flex-1" />
            <button type="button" onClick={() => setPanelNyitva(false)} className={BTN2}>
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
          <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Gép
            <select
              value={urlap.machineId}
              onChange={(e) => setUrlap({ ...urlap, machineId: e.target.value })}
              className={FLD}
            >
              {urlap.machineId === '' && <option value="">Válassz gépet…</option>}
              {gepek.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Típus
            <select
              value={urlap.type}
              onChange={(e) => setUrlap({ ...urlap, type: e.target.value })}
              className={FLD}
            >
              {TIPUSOK.map((t) => (
                <option key={t} value={t}>
                  {TIPUS_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Leírás
            <textarea
              value={urlap.description}
              rows={3}
              onChange={(e) => setUrlap({ ...urlap, description: e.target.value })}
              className="rounded-[9px] border border-border-2 bg-surface px-3 py-2 text-[13px] text-fg"
            />
          </label>
          <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Elvégezve
            <input
              type="date"
              value={urlap.performedAt}
              onChange={(e) => setUrlap({ ...urlap, performedAt: e.target.value })}
              className={FLD}
            />
          </label>
          <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Következő esedékesség
            <input
              type="date"
              value={urlap.nextDueAt}
              onChange={(e) => setUrlap({ ...urlap, nextDueAt: e.target.value })}
              className={FLD}
            />
          </label>
          <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Elvégezte
            <input
              value={urlap.performedBy}
              onChange={(e) => setUrlap({ ...urlap, performedBy: e.target.value })}
              className={FLD}
            />
          </label>
        </div>
      </OldalsavPanel>
    </div>
  )
}
