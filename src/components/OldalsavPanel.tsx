/**
 * Oldalsáv-panel — jobbról becsúszó szerkesztő (51. döntés).
 *
 * A Vevők képernyő (7. terv 2. feladat) az ELSŐ hívó; a Termékek és a
 * Rendelések (3–4. feladat) ugyanezt a komponenst veszi át — ezért az API
 * szándékosan tartalom-agnosztikus: `children` az űrlap, `footer` a
 * Mentés/Törlés-gombsor.
 *
 * Miért nem natív `<dialog>` (mint az `UtkozesDialog`): a `showModal()` a
 * jsdom-ban NINCS implementálva (a telepített 29.1.1-es verzióban a metódus
 * `undefined`) — egy erre épülő komponens tesztje minden `open=true` esetén
 * elszállna. A backdrop-kattintás, az Escape és a fókuszcsapda ehelyett
 * kézzel, natív DOM-eseményekkel megy — pár sor, könyvtár nélkül, és
 * `react-dom/client` + `act`-tel tesztelhető (ld. `OldalsavPanel.test.tsx`).
 *
 * KÉT ELHELYEZÉS (`meret`):
 *   - 'oldalsav' (alapértelmezett) — jobbról becsúszó, 440 px. Szerkesztő
 *     űrlapokhoz: a lista mögötte marad, a felhasználó látja, mit szerkeszt.
 *   - 'kozep' — középen, teljes szélességben (max. 1100 px). Olyan
 *     munkafolyamathoz, ami maga is TÁBLÁZATOT mutat: ott a 440 px-be a
 *     státusz, a vevő, a termék és a hátralék nem fér el egy sorban, és a
 *     szem nem tudja összevetni a sorokat. Az első hívó az „Új szállítólevél /
 *     CMR" (a tulajdonos kérése).
 *
 * KÉT FÓKUSZ-SZABÁLY, amit NE írj át gondolkodás nélkül (mindkettő egy-egy
 * mért hibából származik):
 *
 * 1. Az `onClose` NEM lehet effekt-függőség. MINDEN hívó inline nyílfüggvényt
 *    ad (`onClose={() => setPanel(null)}`), ami renderenként ÚJ azonosság —
 *    függőségként tehát az effekt az oldal MINDEN renderjénél újrafutna, és
 *    újra fókuszt osztana. Mérve: egy legördülőből választva az oldal
 *    újrarenderelt, az effekt takarítása VISSZAADTA a fókuszt a kereső-
 *    mezőnek, annak `onFocus`-a pedig ÚJRA KINYITOTTA a listát — a lista csak
 *    akkor tűnt el, ha a felhasználó máshova kattintott. Ezért a friss
 *    `onClose` refben utazik, és az effekt KIZÁRÓLAG az `open`-re fut.
 *
 * 2. A nyitó fókusz a TÖRZSBE megy, nem az első fókuszálható elemre. A fejléc
 *    X-e a DOM-ban MEGELŐZI az űrlapot, tehát a „első fókuszálható" a Bezárás
 *    gomb volt: a panel a kurzorral a bezáráson nyílt ki. A Tab-csapda
 *    továbbra is az EGÉSZ panelt járja — az X Tabbal elérhető marad.
 *
 * A KOMPONENS NEVE MARADT. „OldalsavPanel" egy középre nyíló változattal
 * pontatlan, de az átnevezés hat hívóhelyet írna át egy kozmetikai okból —
 * ezt a cserét tudatosan nem kérjük. A gépezet (fókuszcsapda, Escape,
 * háttér-kattintás, fókusz-visszaállítás) mind a kettőnél UGYANAZ, és pont
 * ezért nem készült belőle második komponens.
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { X } from '@phosphor-icons/react'

export interface OldalsavPanelProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  /** Gombsor a panel alján (pl. Törlés / Mégse / Mentés). */
  footer?: ReactNode
  /** Elhelyezés: jobbról becsúszó oldalsáv (alap) vagy középen, széles. */
  meret?: 'oldalsav' | 'kozep'
}

const FOKUSZALHATO =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function OldalsavPanel({
  open,
  onClose,
  title,
  children,
  footer,
  meret = 'oldalsav',
}: OldalsavPanelProps): ReactElement | null {
  const panelRef = useRef<HTMLDivElement>(null)
  const torzsRef = useRef<HTMLDivElement>(null)
  // A friss `onClose` — ld. az 1. fókusz-szabályt a fájl fejlécében.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })
  // A becsúszó animáció: a panel elemeként rendereljük, majd egy kereten
  // belül átbillentjük — enélkül a `transition` nem indulna (a kezdő és a
  // cél állapot egyszerre kerülne ki a DOM-ba).
  const [belepett, setBelepett] = useState(false)

  useEffect(() => {
    if (!open) {
      setBelepett(false)
      return
    }
    const elozoFokusz = document.activeElement as HTMLElement | null
    const raf = requestAnimationFrame(() => setBelepett(true))

    // 2. szabály: a TÖRZS első mezője, nem a fejléc X-e. Ha a törzsben nincs
    // fókuszálható elem (pl. csak szöveg), marad a panel maga.
    const elsoMezo = torzsRef.current?.querySelector<HTMLElement>(FOKUSZALHATO)
    ;(elsoMezo ?? panelRef.current)?.focus()

    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        onCloseRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const panel = panelRef.current
      if (!panel) return
      const fokuszalhatok = Array.from(panel.querySelectorAll<HTMLElement>(FOKUSZALHATO))
      if (fokuszalhatok.length === 0) return
      const elso = fokuszalhatok[0]
      const utolso = fokuszalhatok[fokuszalhatok.length - 1]
      if (e.shiftKey && document.activeElement === elso) {
        e.preventDefault()
        utolso.focus()
      } else if (!e.shiftKey && document.activeElement === utolso) {
        e.preventDefault()
        elso.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)

    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('keydown', onKeyDown)
      elozoFokusz?.focus()
    }
    // SZÁNDÉKOSAN csak `open` — az `onClose` refben van (1. szabály). A
    // `react-hooks/exhaustive-deps` szabály ebben a repóban nincs bekapcsolva,
    // ezért elnémító megjegyzés sem kell (az maga is eslint-hibát adna).
  }, [open])

  if (!open) return null

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 z-40 bg-[rgb(26_24_21/50%)]"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        data-meret={meret}
        className={
          meret === 'kozep'
            ? // KÖZÉPEN: a magassága a tartalomtól függ, de a képernyő 90%-ánál
              // nem nyúlik tovább — a belső lista a saját görgetőjét kapja.
              // Az animáció itt halkabb (áttűnés + apró emelkedés), mert egy
              // középre nyíló doboz becsúsztatása hamis mozgást adna.
              `fixed left-1/2 top-1/2 z-50 flex max-h-[90vh] w-[calc(100%-32px)] max-w-[1100px] -translate-x-1/2 flex-col rounded-[var(--radius-lg)] border border-border bg-surface shadow-[var(--shadow-lg)] transition-all duration-200 ease-out ${
                belepett ? '-translate-y-1/2 opacity-100' : '-translate-y-[46%] opacity-0'
              }`
            : `fixed inset-y-0 right-0 z-50 flex w-full max-w-[440px] flex-col border-l border-border bg-surface shadow-[var(--shadow-lg)] transition-transform duration-200 ease-out ${
                belepett ? 'translate-x-0' : 'translate-x-full'
              }`
        }
      >
        <div className="flex items-center justify-between border-b border-border px-[18px] py-[14px]">
          <h2 className="font-serif text-[18px] font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Bezárás"
            className="text-fg-2 transition-colors hover:text-fg"
          >
            <X size={19} />
          </button>
        </div>
        <div ref={torzsRef} className="flex-1 overflow-y-auto px-[18px] py-[16px]">
          {children}
        </div>
        {footer && <div className="border-t border-border px-[18px] py-[14px]">{footer}</div>}
      </div>
    </>
  )
}
