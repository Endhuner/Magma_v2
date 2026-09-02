/**
 * Selejt-rögzítő dialógus (9. terv 2. feladat): darab + KÖTELEZŐ indok, a
 * felső korlát kiírva (gyártott össz − eddigi selejt) — a szerver ugyanezt a
 * korlátot kényszeríti (400 fields.quantity). A selejt DARABBAN rögzül,
 * nincs lövés×fészek átszámítás; a mentés készlet-KIVÉTET könyvel.
 */
import { useState, type FormEvent, type ReactElement } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { BTN, FLD } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { keys } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'

export interface SelejtDialogProps {
  open: boolean
  onClose: () => void
  rendeles: { id: string; orderNumber: string; productName: string; producedTotal: number }
}

export function SelejtDialog({ open, onClose, rendeles }: SelejtDialogProps): ReactElement {
  const [darab, setDarab] = useState('')
  const [indok, setIndok] = useState('')

  const selejtek = useQuery({
    queryKey: keys.list('defects', { q: rendeles.id }),
    queryFn: () =>
      apiFetch<{ items: Array<{ quantity: number }> }>(`/defects?orderId=${rendeles.id}`),
    enabled: open,
  })
  const eddigi = (selejtek.data?.items ?? []).reduce((s, d) => s + d.quantity, 0)
  const korlat = Math.max(0, rendeles.producedTotal - eddigi)

  const mentes = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/defects', { method: 'POST', body }),
    onSuccess: async () => {
      toast.success('Selejt rögzítve.')
      await queryClient.invalidateQueries({ queryKey: keys.resource('defects') })
      await queryClient.invalidateQueries({ queryKey: keys.resource('production-overview') })
      setDarab('')
      setIndok('')
      onClose()
    },
  })

  const bekuldes = (e: FormEvent): void => {
    e.preventDefault()
    const n = Number(darab)
    if (!Number.isInteger(n) || n < 1) {
      toast.error('Adj meg érvényes darabszámot.')
      return
    }
    if (indok.trim() === '') {
      toast.error('Az indok kötelező.')
      return
    }
    mentes.mutate({ orderId: rendeles.id, quantity: n, reason: indok.trim() })
  }

  return (
    <OldalsavPanel
      open={open}
      onClose={onClose}
      title={`Selejt — ${rendeles.productName || rendeles.orderNumber}`}
    >
      <form onSubmit={bekuldes} className="flex flex-col gap-[14px]">
        <label className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">
            Darab (legfeljebb <span className="num">{korlat}</span>)
          </span>
          <input
            inputMode="numeric"
            value={darab}
            onChange={(e) => setDarab(e.target.value.replace(/\D/g, ''))}
            className={`${FLD} num`}
          />
        </label>
        <label className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">Indok (kötelező)</span>
          <textarea
            value={indok}
            maxLength={500}
            rows={3}
            onChange={(e) => setIndok(e.target.value)}
            className="rounded-[9px] border border-border-2 bg-surface px-3 py-2 text-[14px]"
          />
        </label>
        <button type="submit" disabled={mentes.isPending} className={BTN}>
          Selejt mentése
        </button>
      </form>
    </OldalsavPanel>
  )
}
