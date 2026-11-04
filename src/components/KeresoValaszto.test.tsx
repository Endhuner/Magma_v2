// @vitest-environment jsdom
/**
 * ponytail: nincs @testing-library (ld. `OldalsavPanel.test.tsx` indoklása) —
 * `react-dom/client` + `act` ugyanezt adja néhány sorban.
 *
 * A négy bizonyítandó állítás a visszajelzés 1–2. pontjából jön: a lista
 * gépelésre szűkül, ÉKEZET nélkül is talál, a RAJZSZÁMRA is talál, és
 * billentyűvel is választható.
 *
 * AZ ÖTÖDIK a tulajdonos hibajelentéséből: „ha már kiválasztom akkor ne
 * jöjjön fel megint". Ez CSAK `<label>`-be csomagolva jön elő — ezért van
 * annak a tesztnek saját, label-es kirajzolása.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeresoValaszto, type KeresoElem } from './KeresoValaszto'

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

const ELEMEK: KeresoElem[] = [
  { id: 'a', cimke: 'Árvíztűrő tükörfúrógép', mellek: 'RJ-1001' },
  { id: 'b', cimke: 'Fedél', mellek: 'RJ-2002' },
  // A 14 névtelen termék alakja: a rajzszám maga a FŐ felirat.
  { id: 'c', cimke: 'BD-3003' },
]

describe('KeresoValaszto', () => {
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

  async function kirajzol(props: Partial<Parameters<typeof KeresoValaszto>[0]> = {}): Promise<void> {
    await act(async () => {
      root.render(
        <KeresoValaszto
          elemek={ELEMEK}
          ertek=""
          onValaszt={vi.fn()}
          ariaLabel="Termék"
          {...props}
        />,
      )
    })
  }

  function mezo(): HTMLInputElement {
    return container.querySelector('[role="combobox"]') as HTMLInputElement
  }

  function opciok(): string[] {
    return Array.from(container.querySelectorAll('[role="option"]')).map((o) => o.textContent ?? '')
  }

  /** Gépelés a mezőbe — a React onChange-hez a natív setter kell. */
  async function beir(szoveg: string): Promise<void> {
    const input = mezo()
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set as (this: HTMLInputElement, v: string) => void
    await act(async () => {
      setter.call(input, szoveg)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  async function billentyu(key: string): Promise<void> {
    await act(async () => {
      mezo().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    })
  }

  it('zárva nincs lista, fókuszra kinyílik és mindent mutat', async () => {
    await kirajzol()
    expect(container.querySelector('[role="listbox"]')).toBeNull()
    await act(async () => {
      mezo().dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    })
    expect(opciok()).toHaveLength(3)
    expect(mezo().getAttribute('aria-expanded')).toBe('true')
  })

  it('gépelésre szűkít, ékezet- és kisbetű-érzéketlenül', async () => {
    await kirajzol()
    await beir('arvizturo')
    expect(opciok()).toEqual(['Árvíztűrő tükörfúrógép — RJ-1001'])
  })

  it('a rajzszámra is talál — a mellék-feliratra és a névtelen termékre is', async () => {
    await kirajzol()
    await beir('rj-2002')
    expect(opciok()).toEqual(['Fedél — RJ-2002'])

    await beir('bd-3003')
    expect(opciok()).toEqual(['BD-3003'])
  })

  it('üres találatnál beszédes üzenet, opció nélkül', async () => {
    await kirajzol({ uresSzoveg: 'Ehhez a vevőhöz nincs ilyen termék.' })
    await beir('nincsilyen')
    expect(opciok()).toHaveLength(0)
    expect(container.textContent).toContain('Ehhez a vevőhöz nincs ilyen termék.')
  })

  it('lefelé nyíl + Enter választ, a szűrt listából', async () => {
    const onValaszt = vi.fn()
    await kirajzol({ onValaszt })
    await beir('rj')
    // A szűrt lista: Árvíztűrő (0) és Fedél (1) — egy lépés lefelé a Fedél.
    await billentyu('ArrowDown')
    expect(mezo().getAttribute('aria-activedescendant')).toBe(
      container.querySelectorAll('[role="option"]')[1].id,
    )
    await billentyu('Enter')
    expect(onValaszt).toHaveBeenCalledWith('b')
    // A választás után a lista bezár.
    expect(container.querySelector('[role="listbox"]')).toBeNull()
  })

  it('Escape csak a listát csukja be, és nem száll fel a panelhez', async () => {
    await kirajzol()
    const panelLatta = vi.fn()
    document.addEventListener('keydown', panelLatta)
    await beir('rj')
    expect(container.querySelector('[role="listbox"]')).not.toBeNull()
    await billentyu('Escape')
    document.removeEventListener('keydown', panelLatta)
    expect(container.querySelector('[role="listbox"]')).toBeNull()
    expect(panelLatta).not.toHaveBeenCalled()
  })

  it('zárva a kiválasztott elem feliratát mutatja', async () => {
    await kirajzol({ ertek: 'c' })
    expect(mezo().value).toBe('BD-3003')
  })

  it('tiltva nem nyílik ki', async () => {
    await kirajzol({ disabled: true, placeholder: 'Előbb válassz vevőt…' })
    expect(mezo().disabled).toBe(true)
    expect(mezo().placeholder).toBe('Előbb válassz vevőt…')
  })

  /* ------------------------------------------------------------------ *
   * A `<label>`-csapda (a tulajdonos hibajelentése)
   * ------------------------------------------------------------------ */

  it('`<label>`-be csomagolva a választás NEM nyitja vissza a listát', async () => {
    // A hívók a mezőt feliratos `<label>`-be teszik (`Mezo` a Rendelések, az
    // Árajánlat és a Készlet képernyőn). A `<label>`-en BELÜLI kattintás
    // alapértelmezett viselkedése, hogy a böngésző TOVÁBBÍT egy kattintást a
    // felirathoz tartozó mezőre — annak `onClick`-ja pedig újranyitja a
    // listát. Chromiumban mérve: a választás után még egy
    // `click target=INPUT.combobox` érkezett, és a lista csak akkor tűnt el,
    // amikor a felhasználó MÁSHOVA kattintott.
    const onValaszt = vi.fn()
    await act(async () => {
      root.render(
        <label>
          Termék
          <KeresoValaszto elemek={ELEMEK} ertek="" onValaszt={onValaszt} ariaLabel="Termék" />
        </label>,
      )
    })

    await act(async () => {
      mezo().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    expect(container.querySelector('[role="listbox"]')).not.toBeNull()

    const elsoOpcio = container.querySelectorAll('[role="option"]')[0]
    await act(async () => {
      elsoOpcio.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      elsoOpcio.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })

    expect(onValaszt).toHaveBeenCalledWith('a')
    // EZ a lényeg: a lista eltűnt, és nem kell máshova kattintani érte.
    expect(container.querySelector('[role="listbox"]')).toBeNull()
  })
})
