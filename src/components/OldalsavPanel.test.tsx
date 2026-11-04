// @vitest-environment jsdom
/**
 * ponytail: nincs @testing-library (ld. `TablaAllapotSor.test.tsx`
 * indoklása) — `react-dom/client` + `act` néhány sorban ugyanezt adja.
 *
 * A natív `<dialog>`-ot (mint az `UtkozesDialog`) SZÁNDÉKOSAN nem használja a
 * komponens — a jsdomban a `showModal()` nincs implementálva, tehát ez a
 * teszt maga a bizonyíték, hogy a kézzel írt Escape/backdrop/fókuszcsapda
 * jsdom alatt is fut.
 */
import { act, useState, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OldalsavPanel } from './OldalsavPanel'

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

describe('OldalsavPanel', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    globalThis.IS_REACT_ACT_ENVIRONMENT = false
  })

  it('zárva semmit nem renderel', async () => {
    await act(async () => {
      root.render(
        <OldalsavPanel open={false} onClose={vi.fn()} title="Vevő">
          <p>tartalom</p>
        </OldalsavPanel>,
      )
    })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })

  it('nyitva a címet, a tartalmat és a láblécet mutatja', async () => {
    await act(async () => {
      root.render(
        <OldalsavPanel open={true} onClose={vi.fn()} title="Új vevő" footer={<button>Mentés</button>}>
          <p>űrlap</p>
        </OldalsavPanel>,
      )
    })
    const dialog = container.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.getAttribute('aria-label')).toBe('Új vevő')
    expect(container.textContent).toContain('űrlap')
    expect(container.textContent).toContain('Mentés')
  })

  it('Escape lenyomására bezár', async () => {
    const onClose = vi.fn()
    await act(async () => {
      root.render(
        <OldalsavPanel open={true} onClose={onClose} title="Vevő">
          <p>tartalom</p>
        </OldalsavPanel>,
      )
    })
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a háttérre kattintva bezár, a panelre kattintva nem', async () => {
    const onClose = vi.fn()
    await act(async () => {
      root.render(
        <OldalsavPanel open={true} onClose={onClose} title="Vevő">
          <p>tartalom</p>
        </OldalsavPanel>,
      )
    })

    const dialog = container.querySelector('[role="dialog"]') as HTMLElement
    await act(async () => {
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onClose).not.toHaveBeenCalled()

    const hatter = container.querySelector('[aria-hidden="true"]') as HTMLElement
    await act(async () => {
      hatter.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a bezáró gomb az onClose-t hívja', async () => {
    const onClose = vi.fn()
    await act(async () => {
      root.render(
        <OldalsavPanel open={true} onClose={onClose} title="Vevő">
          <p>tartalom</p>
        </OldalsavPanel>,
      )
    })
    const gomb = container.querySelector('button[aria-label="Bezárás"]') as HTMLButtonElement
    await act(async () => {
      gomb.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('Tab a panel végéről az elejére viszi a fókuszt (fókuszcsapda)', async () => {
    await act(async () => {
      root.render(
        <OldalsavPanel
          open={true}
          onClose={vi.fn()}
          title="Vevő"
          footer={
            <button type="button" id="utolso">
              Mentés
            </button>
          }
        >
          <input id="mezo" />
        </OldalsavPanel>,
      )
    })

    // Az első fókuszálható elem a fejléc bezáró gombja (DOM-sorrend), az
    // utolsó a lábléc Mentés gombja — a csapda eközött cirkulál.
    const bezaro = container.querySelector('button[aria-label="Bezárás"]') as HTMLElement
    const utolso = container.querySelector('#utolso') as HTMLElement
    utolso.focus()
    expect(document.activeElement).toBe(utolso)

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(bezaro)
  })

  /* ------------------------------------------------------------------ *
   * Fókusz — a tulajdonos hibajelentése: „minden kitöltésnél az X-re ugrik"
   * ------------------------------------------------------------------ */

  /** Úgy hívja a panelt, AHOGY minden valódi oldal: INLINE `onClose`. */
  function Lap(): ReactElement {
    const [szoveg, setSzoveg] = useState('')
    const [nyitva, setNyitva] = useState(true)
    return (
      <OldalsavPanel open={nyitva} onClose={() => setNyitva(false)} title="Új rendelés">
        <input aria-label="Megjegyzés" value={szoveg} onChange={(e) => setSzoveg(e.target.value)} />
      </OldalsavPanel>
    )
  }

  function bezaroGomb(): HTMLElement {
    return container.querySelector('button[aria-label="Bezárás"]') as HTMLElement
  }

  it('nyitáskor a TÖRZS első mezője kapja a fókuszt, nem a Bezárás gomb', async () => {
    // A fejléc X-e a DOM-ban MEGELŐZI az űrlapot, tehát a „első fókuszálható"
    // ő volt: a panel a kurzorral a bezáráson nyílt ki (Chromiumban is mérve).
    await act(async () => {
      root.render(<Lap />)
    })
    const mezo = container.querySelector('input[aria-label="Megjegyzés"]')
    expect(document.activeElement).toBe(mezo)
    expect(document.activeElement).not.toBe(bezaroGomb())
  })

  it('gépelés közben a fókusz a mezőn MARAD (az inline onClose nem függőség)', async () => {
    // Minden hívó `onClose={() => setPanel(null)}`-t ad: renderenként ÚJ
    // azonosság. Amíg ez effekt-függőség volt, a panel az oldal MINDEN
    // renderjénél újraosztotta a fókuszt — vagyis minden leütött karakter
    // után a kurzor a Bezárás gombra ugrott.
    await act(async () => {
      root.render(<Lap />)
    })
    const mezo = container.querySelector('input[aria-label="Megjegyzés"]') as HTMLInputElement
    // Natív setter: e nélkül a React nem veszi észre a vezérelt mező változását.
    const ertekSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    await act(async () => {
      ertekSetter?.call(mezo, 'A')
      mezo.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(mezo.value).toBe('A')
    expect(document.activeElement).toBe(mezo)
  })
})
