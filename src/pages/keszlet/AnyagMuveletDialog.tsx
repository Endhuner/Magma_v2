/**
 * Anyag-művelet dialógus (63. döntés): kg-mező egyetlen művelethez —
 * bevételezés / visszaolvasztás hozzáad, a leltár ABSZOLÚT („mért készlet").
 * A mentés a `POST /inventory/material-action` végpontra megy; a szerver
 * könyveli a tranzakció-sort és leltárnál a vízválasztót.
 */
import { useState, type FormEvent, type ReactElement } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { BTN, FLD } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { keys } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'

export type AnyagMuvelet = 'bevet' | 'visszaolvasztas' | 'leltar'

export const MUVELET_CIMKE: Record<AnyagMuvelet, string> = {
  bevet: 'Bevételezés',
  visszaolvasztas: 'Visszaolvasztás',
  leltar: 'Leltár (realizálás)',
}

export interface AnyagMuveletDialogProps {
  open: boolean
  onClose: () => void
  itemId: string
  nev: string
  muvelet: AnyagMuvelet
}

export function AnyagMuveletDialog({
  open,
  onClose,
  itemId,
  nev,
  muvelet,
}: AnyagMuveletDialogProps): ReactElement {
  const [kg, setKg] = useState('')

  const mentes = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/inventory/material-action', { method: 'POST', body }),
    onSuccess: async () => {
      toast.success(muvelet === 'leltar' ? 'Leltár rögzítve.' : 'Anyag-mozgás rögzítve.')
      await queryClient.invalidateQueries({ queryKey: keys.resource('inventory') })
      setKg('')
      onClose()
    },
  })

  const bekuldes = (e: FormEvent): void => {
    e.preventDefault()
    const n = Number(kg.replace(',', '.'))
    if (!Number.isFinite(n) || (muvelet === 'leltar' ? n < 0 : n <= 0)) {
      toast.error(
        muvelet === 'leltar' ? 'A mért készlet nem lehet negatív.' : 'Adj meg 0-nál nagyobb kg-ot.',
      )
      return
    }
    mentes.mutate({ itemId, kind: muvelet, kg: n })
  }

  return (
    <OldalsavPanel open={open} onClose={onClose} title={`${MUVELET_CIMKE[muvelet]} — ${nev}`}>
      <form onSubmit={bekuldes} className="flex flex-col gap-[14px]">
        <label className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">
            {muvelet === 'leltar' ? 'Mért készlet (kg)' : 'Mennyiség (kg)'}
          </span>
          <input
            inputMode="decimal"
            value={kg}
            onChange={(e) => setKg(e.target.value.replace(/[^\d.,]/g, ''))}
            className={`${FLD} num`}
          />
        </label>
        {muvelet === 'leltar' && (
          <p className="text-[12.5px] text-fg-2">
            A leltár a mért értéket rögzíti KÉSZLETKÉNT, és a fogyás-becslés innentől tiszta lapról
            indul.
          </p>
        )}
        <button type="submit" disabled={mentes.isPending} className={BTN}>
          Mentés
        </button>
      </form>
    </OldalsavPanel>
  )
}
