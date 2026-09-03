/**
 * Alapanyag-tároló (63. döntés, v3 9.4): kártyánként egy alapanyag-tétel a
 * `GET /inventory/material-status` élő becsléséből — könyvelt kg, becsült
 * fogyás a vízválasztó óta, becsült készlet (≤ 0 piros), utolsó leltár,
 * párosuló termékek száma. Három művelet: Bevételezés / Visszaolvasztás /
 * Leltár (`AnyagMuveletDialog`).
 *
 * `compact`: a GyartasPage tetejére kerülő egysoros sáv (a 9. terv kimondott
 * ígérete) — becsült készlet tételenként, piros ha ≤ 0; hiba vagy üres lista
 * esetén nem renderel semmit (a gyártás-képernyő nem függhet a készlet-jogtól).
 */
import { useState, type ReactElement } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/apiFetch'
import { BTN2 } from '@/components/tabla'
import { formatHuDateTime } from '@/lib/formatDate'
import { useCanWrite } from '@/lib/permissions'
import { keys } from '@/lib/queries'
import { AnyagMuveletDialog, MUVELET_CIMKE, type AnyagMuvelet } from './AnyagMuveletDialog'

/** A `GET /inventory/material-status` sora. */
export interface AnyagStatusz {
  itemId: string
  name: string
  bookedKg: number
  unbookedConsumptionKg: number
  estimatedKg: number
  lastStocktakeAt: string | null
  matchedProductCount: number
}

/** A státusz-lista queryje — a `broadcast('inventory')` invalidálja. */
export function useAnyagStatusz(): ReturnType<typeof useQuery<{ items: AnyagStatusz[] }>> {
  return useQuery({
    queryKey: keys.item('inventory', 'material-status'),
    queryFn: () => apiFetch<{ items: AnyagStatusz[] }>('/inventory/material-status'),
  })
}

export function AnyagTarolo({ compact = false }: { compact?: boolean }): ReactElement | null {
  const irhat = useCanWrite('inventory')
  const statusz = useAnyagStatusz()
  const [muvelet, setMuvelet] = useState<{ sor: AnyagStatusz; mod: AnyagMuvelet } | null>(null)

  const items = statusz.data?.items ?? []

  if (compact) {
    // Egysoros sáv — csak ha van mit mutatni; hibánál (pl. nincs jog) semmi.
    if (items.length === 0) return null
    return (
      <div className="flex flex-wrap items-center gap-x-[14px] gap-y-[4px] rounded-[10px] border border-border bg-surface px-4 py-2 text-[12.5px]">
        <span className="font-medium text-fg-2">Alapanyag</span>
        {items.map((s) => (
          <span key={s.itemId} className={s.estimatedKg <= 0 ? 'text-bad' : ''}>
            {s.name}: <span className="num font-medium">{s.estimatedKg}</span> kg
          </span>
        ))}
      </div>
    )
  }

  return (
    <section className="flex flex-col gap-[10px]">
      <h2 className="font-serif text-[17px] font-semibold">Alapanyag-tároló</h2>
      {statusz.isPending ? (
        <p className="text-fg-2">Betöltés…</p>
      ) : statusz.isError ? (
        <p className="text-bad">
          Az alapanyag-becslés nem tölthető be.{' '}
          <button type="button" onClick={() => void statusz.refetch()} className="font-medium underline">
            Újrapróbálom
          </button>
        </p>
      ) : items.length === 0 ? (
        <p className="text-fg-2">
          Még nincs alapanyag-tétel. Vegyél fel egyet a Raktári bevét dialógussal — a rendszer a
          termékek anyag-mezője (pl. „Z410") és a tétel neve alapján párosít, és a műszakokból élő
          fogyás-becslést számol.
        </p>
      ) : (
        <div className="grid gap-[12px] sm:grid-cols-2 lg:grid-cols-3">
          {items.map((s) => (
            <div
              key={s.itemId}
              className={`flex flex-col gap-[8px] rounded-[var(--radius-lg)] border bg-surface px-[14px] py-[12px] ${
                s.estimatedKg <= 0 ? 'border-bad' : 'border-border'
              }`}
            >
              <span className="font-serif text-[16px] font-semibold">{s.name}</span>
              <div className="grid grid-cols-3 gap-[8px] text-[12.5px]">
                <div>
                  <p className="text-fg-2">Könyvelt</p>
                  <p className="num text-[16px] font-medium">{s.bookedKg} kg</p>
                </div>
                <div>
                  <p className="text-fg-2">Becsült fogyás</p>
                  <p className="num text-[16px] font-medium">{s.unbookedConsumptionKg} kg</p>
                </div>
                <div>
                  <p className="text-fg-2">Becsült készlet</p>
                  <p className={`num text-[16px] font-semibold ${s.estimatedKg <= 0 ? 'text-bad' : ''}`}>
                    {s.estimatedKg} kg
                  </p>
                </div>
              </div>
              <p className="text-[12px] text-fg-2">
                Utolsó leltár: {s.lastStocktakeAt !== null ? formatHuDateTime(s.lastStocktakeAt) : '—'} ·{' '}
                <span className="num">{s.matchedProductCount}</span> párosuló termék
              </p>
              {irhat && (
                <div className="flex flex-wrap gap-[8px]">
                  {(['bevet', 'visszaolvasztas', 'leltar'] as const).map((mod) => (
                    <button
                      key={mod}
                      type="button"
                      onClick={() => setMuvelet({ sor: s, mod })}
                      className={BTN2}
                    >
                      {MUVELET_CIMKE[mod]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {muvelet !== null && (
        <AnyagMuveletDialog
          open
          onClose={() => setMuvelet(null)}
          itemId={muvelet.sor.itemId}
          nev={muvelet.sor.name}
          muvelet={muvelet.mod}
        />
      )}
    </section>
  )
}
