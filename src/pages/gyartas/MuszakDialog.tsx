/**
 * Műszakrögzítő dialógus — a v3 kényelmi automatikáival (9. terv 2. feladat):
 *
 *  - Kezdő = a kronológiailag előző műszak vég-számlálója (`previousShiftFor`);
 *    ha annak nincs vég-állása, a mező üresen marad (7 ilyen műszak él a
 *    valós adatban).
 *  - Vég-javaslat = Kezdő + 1440 — kézi szerkesztés után NEM írjuk felül
 *    (`endEdited` flag).
 *  - Gép előtöltve a termék utolsó gépéről (`lastMachineIdForProduct`);
 *    a gép OPCIONÁLIS (16 gép-nélküli műszak a valóság).
 *  - Műszak a `currentShiftNow` szerint, dátum max ma.
 *  - Élő előnézet: „100 lövés × 2 fészek = 200 db".
 *
 * A mentés maga a szerver EGYETLEN tranzakciója (POST /shifts) — a dialógus
 * csak beküld; a rollover-toastot és a Kész-felajánlást a szülő kezeli az
 * eredményből. Külön Touch-numpad komponens NEM épül (elfogadott YAGNI) —
 * a számmezők `inputmode="numeric"`-kal mennek, a mentés-gomb görgeti magát
 * a látótérbe fókusznál.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  MUSZAK_FELIRAT,
  SUGGESTED_SHIFT_SHOTS,
  currentShiftNow,
  isoDate,
  previousShiftFor,
  producedFrom,
  type ShiftPeriod,
} from '@produktivpro/contracts'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { BTN, FLD } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { formatHuSzam } from '@/lib/formatSzam'
import { keys } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'

export interface MuszakMentesValasz {
  shift: { id: string; producedQuantity: number; shotsCount: number }
  rollover: {
    orderId: string
    orderNumber: string
    ownOrderNumber: string
    shotsCount: number
    producedQuantity: number
  } | null
  producedTotal: number
}

export interface MuszakDialogProps {
  open: boolean
  onClose: () => void
  rendeles: {
    id: string
    orderNumber: string
    productName: string
    nestCount: number | null
    lastMachineIdForProduct: string | null
  }
  /** A rendelés meglévő műszakjai — a Kezdő-előtöltés ezekből számol. */
  muszakok: readonly { date: string; shift: ShiftPeriod; endShotsAbsolute: number | null }[]
  gepek: readonly { id: string; name: string }[]
  /** Hiányzó műszak gyorsrögzítése: ezzel a nappal/műszakkal nyílik. */
  elotoltes?: { date: string; shift: ShiftPeriod } | null
  onSaved: (valasz: MuszakMentesValasz) => void
}

export function MuszakDialog({
  open,
  onClose,
  rendeles,
  muszakok,
  gepek,
  elotoltes,
  onSaved,
}: MuszakDialogProps): ReactElement {
  const ma = isoDate(new Date())
  const [datum, setDatum] = useState(ma)
  const [muszak, setMuszak] = useState<ShiftPeriod>(currentShiftNow())
  const [kezdo, setKezdo] = useState('')
  const [veg, setVeg] = useState('')
  const [gepId, setGepId] = useState('')
  const [megjegyzes, setMegjegyzes] = useState('')
  const [kezdoEdited, setKezdoEdited] = useState(false)
  const [endEdited, setEndEdited] = useState(false)
  const mentesGomb = useRef<HTMLButtonElement>(null)

  // Nyitáskor: alapállapot + előtöltés (nap/műszak/gép).
  useEffect(() => {
    if (!open) return
    setDatum(elotoltes?.date ?? ma)
    setMuszak(elotoltes?.shift ?? currentShiftNow())
    setGepId(rendeles.lastMachineIdForProduct ?? '')
    setMegjegyzes('')
    setKezdoEdited(false)
    setEndEdited(false)
    // Szándékosan csak `open`-re fut: nyitáskori előtöltés, nem élő kötés.
  }, [open, elotoltes, ma, rendeles.lastMachineIdForProduct])

  // Kezdő-előtöltés: az előző műszak vég-számlálója; javaslat csak akkor,
  // ha a felhasználó még nem nyúlt a mezőhöz.
  useEffect(() => {
    if (!open || kezdoEdited) return
    const elozo = previousShiftFor(muszakok, { date: datum, shift: muszak })
    setKezdo(elozo?.endShotsAbsolute != null ? String(elozo.endShotsAbsolute) : '')
  }, [open, datum, muszak, muszakok, kezdoEdited])

  // Vég-javaslat: Kezdő + 1440 — kézi szerkesztés után nem írjuk felül.
  useEffect(() => {
    if (!open || endEdited) return
    const k = Number(kezdo)
    setVeg(kezdo !== '' && Number.isFinite(k) ? String(k + SUGGESTED_SHIFT_SHOTS) : '')
  }, [open, kezdo, endEdited])

  const loves = Math.max(0, Number(veg || 0) - Number(kezdo || 0))
  const feszek = rendeles.nestCount != null && rendeles.nestCount > 0 ? rendeles.nestCount : 1
  const darab = producedFrom(loves, rendeles.nestCount)

  const mentes = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<MuszakMentesValasz>('/shifts', { method: 'POST', body }),
    onSuccess: async (valasz) => {
      toast.success(
        `Műszak rögzítve — ${formatHuSzam(valasz.shift.shotsCount)} lövés, ${formatHuSzam(valasz.shift.producedQuantity)} db`,
      )
      await queryClient.invalidateQueries({ queryKey: keys.resource('shifts') })
      await queryClient.invalidateQueries({ queryKey: keys.resource('production-overview') })
      onSaved(valasz)
      onClose()
    },
  })

  const bekuldes = (e: FormEvent): void => {
    e.preventDefault()
    if (kezdo === '' || veg === '') {
      toast.error('A kezdő és a vég számlálóállás is kötelező.')
      return
    }
    if (Number(veg) < Number(kezdo)) {
      toast.error('A vég-állás nem lehet kisebb a kezdőnél.')
      return
    }
    mentes.mutate({
      orderId: rendeles.id,
      date: datum,
      shift: muszak,
      startShots: Number(kezdo),
      endShots: Number(veg),
      machineId: gepId === '' ? null : gepId,
      notes: megjegyzes,
    })
  }

  return (
    <OldalsavPanel open={open} onClose={onClose} title={`Műszak — ${rendeles.productName || rendeles.orderNumber}`}>
      <form onSubmit={bekuldes} className="flex flex-col gap-[14px]">
        <div className="flex gap-[10px]">
          <label className="flex flex-1 flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Nap</span>
            <input
              type="date"
              value={datum}
              max={ma}
              onChange={(e) => setDatum(e.target.value)}
              className={`${FLD} num`}
            />
          </label>
          <label className="flex flex-1 flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Műszak</span>
            <select value={muszak} onChange={(e) => setMuszak(e.target.value as ShiftPeriod)} className={FLD}>
              <option value="de">{MUSZAK_FELIRAT.de}</option>
              <option value="du">{MUSZAK_FELIRAT.du}</option>
            </select>
          </label>
        </div>

        <div className="flex gap-[10px]">
          <label className="flex flex-1 flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Kezdő számláló</span>
            <input
              inputMode="numeric"
              value={kezdo}
              onChange={(e) => {
                setKezdoEdited(true)
                setKezdo(e.target.value.replace(/\D/g, ''))
              }}
              className={`${FLD} num`}
              placeholder="—"
            />
          </label>
          <label className="flex flex-1 flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Vég számláló</span>
            <input
              inputMode="numeric"
              value={veg}
              onChange={(e) => {
                setEndEdited(true)
                setVeg(e.target.value.replace(/\D/g, ''))
              }}
              onFocus={() => mentesGomb.current?.scrollIntoView({ block: 'nearest' })}
              className={`${FLD} num`}
              placeholder={`Kezdő + ${SUGGESTED_SHIFT_SHOTS}`}
            />
          </label>
        </div>

        <label className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">Gép (nem kötelező)</span>
          <select value={gepId} onChange={(e) => setGepId(e.target.value)} className={FLD}>
            <option value="">— nincs gép —</option>
            {gepek.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">Megjegyzés</span>
          <textarea
            value={megjegyzes}
            maxLength={2000}
            rows={2}
            onChange={(e) => setMegjegyzes(e.target.value)}
            className="rounded-[9px] border border-border-2 bg-surface px-3 py-2 text-[14px]"
          />
        </label>

        {/* Élő előnézet — a mentéskor FAGYÓ képlet. */}
        <p className="rounded-[10px] bg-panel px-[14px] py-[10px] text-[14px]">
          <span className="num font-semibold">{formatHuSzam(loves)}</span> lövés ×{' '}
          <span className="num font-semibold">{feszek}</span> fészek ={' '}
          <span className="num font-semibold">{formatHuSzam(darab)}</span> db
        </p>

        <button ref={mentesGomb} type="submit" disabled={mentes.isPending} className={BTN}>
          Műszak mentése
        </button>
      </form>
    </OldalsavPanel>
  )
}
