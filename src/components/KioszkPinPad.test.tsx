// @vitest-environment jsdom
/**
 * A két szabály, amiért ez a komponens létezik (l. fájl-fejléc):
 *  1. a vezető nulla NEM vész el (`0123` marad, nem `123`);
 *  2. a beírt PIN sosem látszik számjegyként a képernyőn, csak pöttyként.
 *
 * ponytail: nincs @testing-library (ld. `TablaAllapotSor.test.tsx`
 * indoklása) — `react-dom/client` + `act` néhány sorban ugyanezt adja.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KioszkPinPad } from './KioszkPinPad'

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

function gombSzoveggel(container: HTMLElement, szoveg: string): HTMLButtonElement {
  const gomb = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent === szoveg,
  )
  if (!gomb) throw new Error(`Nincs "${szoveg}" feliratú gomb.`)
  return gomb
}

function kattint(gomb: HTMLButtonElement): void {
  gomb.dispatchEvent(new MouseEvent('click', { bubbles: true }))
}

describe('KioszkPinPad', () => {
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

  it('a vezető nulla megmarad a beküldött PIN-ben', async () => {
    const onSubmit = vi.fn()

    await act(async () => {
      root.render(
        <KioszkPinPad
          employeeName="Kovács Ádám"
          actionLabel="Érkezés"
          pending={false}
          errorMessage={null}
          lockedFor={null}
          onSubmit={onSubmit}
          onCancel={vi.fn()}
        />,
      )
    })

    for (const jegy of ['0', '1', '2', '3']) {
      await act(async () => {
        kattint(gombSzoveggel(container, jegy))
      })
    }

    await act(async () => {
      kattint(gombSzoveggel(container, 'Érkezés'))
    })

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledWith('0123')
  })

  it('a beírt jegyek pöttyként jelennek meg, nem számjegyként a kijelzőn', async () => {
    await act(async () => {
      root.render(
        <KioszkPinPad
          employeeName="Kovács Ádám"
          actionLabel="Érkezés"
          pending={false}
          errorMessage={null}
          lockedFor={null}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
        />,
      )
    })

    for (const jegy of ['4', '2']) {
      await act(async () => {
        kattint(gombSzoveggel(container, jegy))
      })
    }

    // A kijelző (aria-hidden pötty-sor) két kitöltött kört mutat — a
    // beírt „42” szám sehol nem jelenik meg szövegként a kijelzőn.
    const pottyok = container.querySelectorAll('[aria-hidden="true"] > .bg-brand')
    expect(pottyok).toHaveLength(2)
    expect(container.querySelector('[aria-live="polite"]')?.textContent).toBe(
      '2 / 4–8 számjegy',
    )
  })

  it('zárolás alatt a numpad tiltva van, és a visszaszámláló szövege látszik', async () => {
    await act(async () => {
      root.render(
        <KioszkPinPad
          employeeName="Kovács Ádám"
          actionLabel="Érkezés"
          pending={false}
          errorMessage={null}
          lockedFor={{ sec: 42 }}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
        />,
      )
    })

    expect(gombSzoveggel(container, '1').disabled).toBe(true)
    expect(container.textContent).toContain('Túl sok hibás PIN — próbáld újra 42 másodperc múlva')
  })
})
