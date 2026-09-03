/**
 * `/keszlet/anyaglista` — Alapanyag-törzslista (10. terv 2. feladat, v3 9.7).
 * Sima crudFactory-lista a `materials` erőforráson; írás a mátrix
 * `materials: write` szintje mögött (a v3 `createdBy`-alapú törlési szabálya
 * nem jött át). Az egységár nem HR-adat: aki a listát látja, az árat is látja.
 */
import { useState, type ReactElement } from 'react'
import { Plus, Trash } from '@phosphor-icons/react'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { BTN, BTN2, FLD, TD, TH } from '@/components/tabla'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { useCanWrite } from '@/lib/permissions'
import { useCreate, useList, useRemove, useUpdate, type Versioned } from '@/lib/queries'
import { szamMezobe, szamMezobol } from '@/lib/szamMezo'

interface Anyag extends Versioned {
  name: string
  type: string
  supplier: string
  unitPrice: number | null
  unit: string
  notes: string
}

const EGYSEGEK = ['kg', 'g', 'db', 'l', 'm'] as const

type PanelAllapot = { mod: 'uj' } | { mod: 'szerkesztes'; sor: Anyag }

export function AnyaglistaPage(): ReactElement {
  const irhat = useCanWrite('materials')

  const anyagok = useList<Anyag>('materials', { sort: 'name', limit: 500 })
  const letrehoz = useCreate<Anyag>('materials')
  const modosit = useUpdate<Anyag>('materials')
  const torol = useRemove('materials')

  const [panel, setPanel] = useState<PanelAllapot | null>(null)
  const [nev, setNev] = useState('')
  const [tipus, setTipus] = useState('')
  const [beszallito, setBeszallito] = useState('')
  const [egysegar, setEgysegar] = useState('')
  const [egyseg, setEgyseg] = useState<string>('kg')
  const [megjegyzes, setMegjegyzes] = useState('')

  function ujIndit(): void {
    setNev('')
    setTipus('')
    setBeszallito('')
    setEgysegar('')
    setEgyseg('kg')
    setMegjegyzes('')
    setPanel({ mod: 'uj' })
  }

  function szerkesztesIndit(sor: Anyag): void {
    setNev(sor.name)
    setTipus(sor.type)
    setBeszallito(sor.supplier)
    setEgysegar(szamMezobe(sor.unitPrice))
    setEgyseg(sor.unit !== '' ? sor.unit : 'kg')
    setMegjegyzes(sor.notes)
    setPanel({ mod: 'szerkesztes', sor })
  }

  function mentes(): void {
    if (!irhat || nev.trim() === '') return
    const patch = {
      name: nev.trim(),
      type: tipus.trim(),
      supplier: beszallito.trim(),
      unitPrice: szamMezobol(egysegar),
      unit: egyseg,
      notes: megjegyzes.trim(),
    }
    if (panel?.mod === 'uj') {
      letrehoz.mutate(patch, { onSuccess: () => setPanel(null) })
    } else if (panel?.mod === 'szerkesztes') {
      modosit.mutate({ alap: panel.sor, patch }, { onSuccess: () => setPanel(null) })
    }
  }

  function torlesIndit(sor: Anyag): void {
    if (!irhat) return
    const biztos = window.confirm(`Biztosan törlöd: „${sor.name}"? Az anyag a Lomtárba kerül.`)
    if (!biztos) return
    torol.mutate(sor.id, { onSuccess: () => setPanel(null) })
  }

  const items = anyagok.data?.items ?? []
  const mentesTiltva = nev.trim() === '' || letrehoz.isPending || modosit.isPending

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex items-center gap-[10px]">
        <span className="text-[13px] text-fg-2">
          {anyagok.data ? `${anyagok.data.total} anyag` : ''}
        </span>
        <div className="flex-1" />
        {irhat && (
          <button type="button" onClick={ujIndit} className={BTN}>
            <Plus size={16} />
            Új anyag
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={TH}>Név</th>
              <th className={TH}>Típus</th>
              <th className={TH}>Beszállító</th>
              <th className={`${TH} text-right`}>Egységár</th>
              <th className={TH}>Egység</th>
              <th className={TH}>Megjegyzés</th>
            </tr>
          </thead>
          <tbody>
            {anyagok.isPending || anyagok.isError || items.length === 0 ? (
              <TablaAllapotSor
                colSpan={6}
                isLoading={anyagok.isPending}
                error={anyagok.error}
                uresSzoveg="Még nincs felvett anyag."
                refetch={() => void anyagok.refetch()}
              />
            ) : (
              items.map((a) => (
                <tr
                  key={a.id}
                  onClick={() => szerkesztesIndit(a)}
                  className="cursor-pointer hover:bg-panel"
                >
                  <td className={`${TD} font-medium`}>{a.name}</td>
                  <td className={TD}>{a.type}</td>
                  <td className={TD}>{a.supplier}</td>
                  <td className={`${TD} num text-right`}>{a.unitPrice ?? '—'}</td>
                  <td className={TD}>{a.unit}</td>
                  <td className={`${TD} max-w-[280px] truncate`}>{a.notes}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <OldalsavPanel
        open={panel !== null}
        onClose={() => setPanel(null)}
        title={panel?.mod === 'szerkesztes' ? panel.sor.name : 'Új anyag'}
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
          <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Név (kötelező)
            <input value={nev} onChange={(e) => setNev(e.target.value)} className={FLD} />
          </label>
          <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Típus
            <input value={tipus} onChange={(e) => setTipus(e.target.value)} className={FLD} />
          </label>
          <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Beszállító
            <input value={beszallito} onChange={(e) => setBeszallito(e.target.value)} className={FLD} />
          </label>
          <div className="grid grid-cols-2 gap-[10px]">
            <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
              Egységár
              <input
                inputMode="decimal"
                value={egysegar}
                onChange={(e) => setEgysegar(e.target.value.replace(/[^\d.,]/g, '').replace(',', '.'))}
                className={`${FLD} num`}
              />
            </label>
            <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
              Egység
              <select value={egyseg} onChange={(e) => setEgyseg(e.target.value)} className={FLD}>
                {EGYSEGEK.map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Megjegyzés
            <textarea
              value={megjegyzes}
              maxLength={500}
              rows={3}
              onChange={(e) => setMegjegyzes(e.target.value)}
              className="rounded-[9px] border border-border-2 bg-surface px-3 py-2 text-[14px]"
            />
          </label>
        </div>
      </OldalsavPanel>
    </div>
  )
}
