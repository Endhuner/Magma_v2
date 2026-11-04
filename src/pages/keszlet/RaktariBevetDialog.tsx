/**
 * Raktári bevét dialógus (v3 9.3): termék-választó + mennyiség (>0) + hely +
 * beszállító + megjegyzés → `POST /inventory/receive`. A szerver egy
 * tranzakcióban upsertel tételt és ír mozgás-sort.
 *
 * A termék-lista a `products` erőforrásból jön; ha a hívónak nincs
 * `products: read` joga (403), a dialógus a MEGLÉVŐ készlet-tételek termékeit
 * kínálja fel tartaléknak — új terméket akkor nem tud felvenni, de bevételezni
 * igen.
 */
import { useState, type FormEvent, type ReactElement } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { KeresoValaszto, type KeresoElem } from '@/components/KeresoValaszto'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { BTN, FLD } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { keys, useList } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'
import { termekCimke, termekMellek } from '@/pages/rendelesSeged'

interface TermekSor {
  id: string
  productName: string
  drawingNumber: string
}

export interface RaktariBevetDialogProps {
  open: boolean
  onClose: () => void
  /** Tartalék-választék a készlet-tételekből, ha a products-lista 403. */
  tartalek: readonly KeresoElem[]
}

export function RaktariBevetDialog({ open, onClose, tartalek }: RaktariBevetDialogProps): ReactElement {
  // Két ág (v3 „Új tétel" típusa): termék darabban, alapanyag névvel kg-ban.
  const [tipus, setTipus] = useState<'termek' | 'alapanyag'>('termek')
  const [anyagNev, setAnyagNev] = useState('')
  const [termekId, setTermekId] = useState('')
  const [darab, setDarab] = useState('')
  const [hely, setHely] = useState('')
  const [beszallito, setBeszallito] = useState('')
  const [megjegyzes, setMegjegyzes] = useState('')

  const termekek = useList<TermekSor>('products', { limit: 500, sort: 'productName' })
  const elemek: readonly KeresoElem[] = termekek.isError
    ? tartalek
    : // A FŐ felirat a RAJZSZÁM — ugyanaz a szabály, mint a Rendeléseknél.
      (termekek.data?.items ?? []).map((t) => ({
        id: t.id,
        cimke: termekCimke(t),
        mellek: termekMellek(t),
      }))

  const mentes = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/inventory/receive', { method: 'POST', body }),
    onSuccess: async () => {
      toast.success('Bevét rögzítve.')
      await queryClient.invalidateQueries({ queryKey: keys.resource('inventory') })
      setTermekId('')
      setAnyagNev('')
      setDarab('')
      setHely('')
      setBeszallito('')
      setMegjegyzes('')
      onClose()
    },
  })

  const bekuldes = (e: FormEvent): void => {
    e.preventDefault()
    const n = Number(darab.replace(',', '.'))
    if (tipus === 'termek' && termekId === '') {
      toast.error('Válassz terméket.')
      return
    }
    if (tipus === 'alapanyag' && anyagNev.trim() === '') {
      toast.error('Adj meg anyag-nevet.')
      return
    }
    if (!Number.isFinite(n) || n <= 0) {
      toast.error('Adj meg 0-nál nagyobb mennyiséget.')
      return
    }
    mentes.mutate({
      itemType: tipus,
      ...(tipus === 'termek' ? { productId: termekId } : { materialName: anyagNev.trim() }),
      quantity: n,
      location: hely.trim(),
      supplier: beszallito.trim(),
      notes: megjegyzes.trim(),
    })
  }

  return (
    <OldalsavPanel open={open} onClose={onClose} title="Raktári bevét">
      <form onSubmit={bekuldes} className="flex flex-col gap-[14px]">
        <div className="flex overflow-hidden rounded-[9px] border border-border-2 self-start">
          {(['termek', 'alapanyag'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTipus(t)}
              className={`h-[var(--btn)] px-[13px] text-[13px] ${
                tipus === t ? 'bg-brand font-medium text-brand-fg' : 'bg-surface'
              }`}
            >
              {t === 'termek' ? 'Termék' : 'Alapanyag'}
            </button>
          ))}
        </div>
        {tipus === 'termek' ? (
          <div className="flex flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Termék</span>
            <KeresoValaszto
              elemek={elemek}
              ertek={termekId}
              onValaszt={setTermekId}
              ariaLabel="Termék kiválasztása"
              placeholder="Keresés: terméknév, rajzszám…"
            />
          </div>
        ) : (
          <label className="flex flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">
              Anyag neve (a termékek anyag-mezőjével párosul, pl. „Z410 tömb")
            </span>
            <input value={anyagNev} onChange={(e) => setAnyagNev(e.target.value)} className={FLD} />
          </label>
        )}
        <label className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">
            {tipus === 'termek' ? 'Mennyiség (db)' : 'Mennyiség (kg)'}
          </span>
          <input
            inputMode={tipus === 'termek' ? 'numeric' : 'decimal'}
            value={darab}
            onChange={(e) =>
              setDarab(
                tipus === 'termek'
                  ? e.target.value.replace(/\D/g, '')
                  : e.target.value.replace(/[^\d.,]/g, ''),
              )
            }
            className={`${FLD} num`}
          />
        </label>
        <label className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">Hely (pl. A-2-3, üresen a termék raktára)</span>
          <input value={hely} onChange={(e) => setHely(e.target.value)} className={FLD} />
        </label>
        <label className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">Beszállító</span>
          <input value={beszallito} onChange={(e) => setBeszallito(e.target.value)} className={FLD} />
        </label>
        <label className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">Megjegyzés</span>
          <textarea
            value={megjegyzes}
            maxLength={500}
            rows={3}
            onChange={(e) => setMegjegyzes(e.target.value)}
            className="rounded-[9px] border border-border-2 bg-surface px-3 py-2 text-[14px]"
          />
        </label>
        <button type="submit" disabled={mentes.isPending} className={BTN}>
          Bevét rögzítése
        </button>
      </form>
    </OldalsavPanel>
  )
}
