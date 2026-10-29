/**
 * Műszakrögzítő dialógus — a v3 kényelmi automatikáival (9. terv 2. feladat):
 *
 *  - Kezdő = a kronológiailag előző műszak vég-számlálója (`previousShiftFor`);
 *    ha nincs előző műszak, a mező `0` — és EZ A MÁSODIK BEVITELI MÓD:
 *
 *      KÉT BEVITELI MÓD, ahogy a műhely a v3-ban is használta (MÉRVE a valódi
 *      adaton, 2026-10-29): a 121 műszak közül 107-ben két számlálóállás van
 *      (különbség-mód), 14-ben pedig a kezdő 0 volt, és a „vég" mezőbe a
 *      MŰSZAK LÖVÉSSZÁMA került (összeg-mód: 1700, 930, 1100, 1264 — ezek
 *      nem gépszámláló-állások). A 14 közül 13 a rendelés ELSŐ műszaka volt,
 *      vagyis az összeg-mód pont az az eset, amikor még nincs mihez képest
 *      különbséget számolni. Ezért a kezdő előtöltése `0`, és KÖTELEZŐ
 *      CSAK A VÉG — a v3 gyors-dialógusa is így validált.
 *
 *      ÁRA, és ezért van alatta figyelmeztető sor: összeg-módban az
 *      `end_shots_absolute`-ba a műszak lövésszáma kerül, nem a gép valódi
 *      állása, tehát a KÖVETKEZŐ műszak kezdő-előtöltése ebből hamis értéket
 *      kapna. Ott át kell írni — a „vég < kezdő" ellenőrzés hangosan jelzi.
 *  - Vég-javaslat = Kezdő + 1440 — kézi szerkesztés után NEM írjuk felül
 *    (`endEdited` flag).
 *  - Gép előtöltve a termék utolsó gépéről (`lastMachineIdForProduct`);
 *    a gép OPCIONÁLIS (16 gép-nélküli műszak a valóság).
 *  - Műszak a `currentShiftNow` szerint, dátum max ma.
 *  - Élő előnézet: „100 lövés × 2 fészek = 200 db".
 *
 *  - Nyitáskor a fókusz a VÉG mezőben van, KIJELÖLT javaslattal (a v3 is így
 *    tette): ez az egyetlen szám, amit a gépről leolvasnak, elég ráírni.
 *  - A két számláló-mező MÉRETE a v3-at követi: a műhelyben tabletről,
 *    kartávolságból olvassák, ezért 72 px magas, 32 px-es monospace,
 *    félkövér, középre igazított szám (a v3-ban 80 px / 2.8rem volt — itt a
 *    panel 440 px széles, ebben a 32 px hat számjegynél is kényelmesen elfér).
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

/**
 * A két számláló-mező stílusa. A v3-ban 80 px magas, 2.8rem-es félkövér
 * monospace szám volt — a műhelyben tabletről, kartávolságból olvassák, és a
 * 13 px-es alap-mező (`FLD`) ehhez kevés. Itt a panel 440 px széles, ebben a
 * 32 px hat számjegynél is kényelmesen elfér (6 × ~19 px + behúzás).
 */
const SZAMLALO =
  'num h-[72px] w-full rounded-[10px] border border-border-2 bg-surface px-[10px] text-center text-[32px] font-bold text-fg'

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
  const vegMezo = useRef<HTMLInputElement>(null)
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
  // ha a felhasználó még nem nyúlt a mezőhöz. Ha NINCS előző műszak (vagy
  // annak nincs vég-állása), `0` — ez az ÖSSZEG-MÓD: a Vég mezőbe ilyenkor a
  // műszak lövésszáma kerül. Ld. a fájl fejlécében a mérést.
  useEffect(() => {
    if (!open || kezdoEdited) return
    const elozo = previousShiftFor(muszakok, { date: datum, shift: muszak })
    setKezdo(elozo?.endShotsAbsolute != null ? String(elozo.endShotsAbsolute) : '0')
  }, [open, datum, muszak, muszakok, kezdoEdited])

  // Vég-javaslat: Kezdő + 1440 — kézi szerkesztés után nem írjuk felül.
  useEffect(() => {
    if (!open || endEdited) return
    const k = Number(kezdo)
    setVeg(kezdo !== '' && Number.isFinite(k) ? String(k + SUGGESTED_SHIFT_SHOTS) : '')
  }, [open, kezdo, endEdited])

  /**
   * NYITÁSKOR A VÉG MEZŐ a fókusz, KIJELÖLT értékkel — a v3 is így tette
   * (`endShotsRef.current?.select()`), mert ez az egyetlen szám, amit a
   * gépkezelő a gépről leolvas: a javaslat (kezdő + 1440) ki van jelölve,
   * tehát elég ráírni. Kijelölés nélkül a beírt számjegyek a javaslat VÉGÉRE
   * kerülnének, és abból néma, nagyságrendi hiba lenne.
   *
   * A késleltetés nem kozmetika: a vég-javaslatot egy másik effekt írja be, és
   * ha előbb jelölünk ki, egy üres mezőt jelölünk ki. A v3-ban is 60 ms volt.
   *
   * A v3 ÉRINTŐS eszközön szándékosan NEM fókuszált, mert volt saját
   * szám-tömbje, és a fókusz a rendszer-billentyűzetet hozta fel. A v4-ben
   * nincs szám-tömb, tehát tableten is ez a helyes: a billentyűzet kell.
   */
  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => {
      vegMezo.current?.focus()
      vegMezo.current?.select()
    }, 60)
    return () => clearTimeout(t)
  }, [open])

  const loves = Math.max(0, Number(veg || 0) - Number(kezdo || 0))
  /** Összeg-mód: nincs kezdő-állás, tehát a Vég maga a műszak lövésszáma. */
  const osszegMod = kezdo === '' || Number(kezdo) === 0
  /**
   * Összeg-módban a legvalószínűbb elírás, hogy a gépkezelő a gép ABSZOLÚT
   * állását írja a Vég mezőbe 0-s kezdő mellett — ilyenkor a műszak lövésszáma
   * a gép teljes életútja lesz. A v3-ban ez ellen nem volt semmi (a 14 mért
   * összeg-módú sor mindegyike hihető műszak-érték, de ez szerencse, nem
   * védelem). Három műszaknyi lövés a határ: felette szólunk, de NEM tiltunk —
   * hosszú, több napot átfogó műszak elvileg lehet ennyi.
   */
  const gyanusanSok = osszegMod && loves > SUGGESTED_SHIFT_SHOTS * 3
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
    // CSAK A VÉG kötelező (a v3 gyors-dialógusa is így validált): üres vagy 0
    // kezdővel a Vég mező MAGA a műszak lövésszáma — ez az összeg-mód.
    if (veg === '') {
      toast.error('A vég számlálóállás kötelező.')
      return
    }
    if (Number(veg) < Number(kezdo || 0)) {
      toast.error('A vég-állás nem lehet kisebb a kezdőnél. Ha a műszak lövésszámát írod be, a kezdő legyen 0.')
      return
    }
    if (loves <= 0) {
      toast.error('A műszak lövésszáma nem lehet nulla.')
      return
    }
    mentes.mutate({
      orderId: rendeles.id,
      date: datum,
      shift: muszak,
      startShots: Number(kezdo || 0),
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

        {/* A két számláló — v3-méretben: tabletről, kartávolságból olvassák. */}
        <div className="flex items-end gap-[8px]">
          <label className="flex min-w-0 flex-1 flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Kezdő számláló</span>
            <input
              inputMode="numeric"
              value={kezdo}
              onChange={(e) => {
                setKezdoEdited(true)
                setKezdo(e.target.value.replace(/\D/g, ''))
              }}
              className={SZAMLALO}
              placeholder="0"
            />
          </label>
          <span aria-hidden="true" className="pb-[22px] text-[18px] text-fg-2">
            &rarr;
          </span>
          <label className="flex min-w-0 flex-1 flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Vég számláló</span>
            <input
              ref={vegMezo}
              inputMode="numeric"
              value={veg}
              onChange={(e) => {
                setEndEdited(true)
                setVeg(e.target.value.replace(/\D/g, ''))
              }}
              onFocus={() => mentesGomb.current?.scrollIntoView({ block: 'nearest' })}
              className={SZAMLALO}
              placeholder={String(SUGGESTED_SHIFT_SHOTS)}
            />
          </label>
        </div>

        {/* ÖSSZEG-MÓD: 0 kezdővel a Vég mező maga a műszak lövésszáma. A műhely
            a v3-ban a rendelés első műszakját így rögzítette (mérve: 13 eset). */}
        {osszegMod ? (
          <p
            data-teszt="osszeg-mod"
            className={`rounded-[10px] border px-[14px] py-[9px] text-[12px] ${
              gyanusanSok ? 'border-danger text-danger' : 'border-border-2 text-fg-2'
            }`}
          >
            A kezdő <span className="num font-semibold">0</span>, tehát a <strong>Vég</strong> mezőbe a MŰSZAK
            lövésszámát írod — nem a gép abszolút állását. A következő műszaknál a kezdőt kézzel kell megadni.
            {gyanusanSok ? (
              <>
                {' '}
                <strong>
                  Ez {formatHuSzam(loves)} lövés egy műszakra, ami gyanúsan sok: ha a gép ABSZOLÚT állását írtad
                  be, akkor a kezdőbe is a leolvasott állás kell, nem 0.
                </strong>
              </>
            ) : null}
          </p>
        ) : null}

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
