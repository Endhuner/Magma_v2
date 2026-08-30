// @vitest-environment jsdom
/**
 * A hiba-ág a legkevésbé nyilvánvaló: bukott lekérdezésnél a szerver magyar
 * üzenete és a hivatkozási azonosító látszódjon, és az "Újrapróbálom" a
 * `refetch`-et hívja. ponytail: nincs @testing-library (ld. `AppRoot.test.tsx`
 * indoklása) — `react-dom/client` + `act` néhány sorban ugyanezt adja.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/apiFetch'
import { TablaAllapotSor } from './TablaAllapotSor'

declare global {
  // A `declare global` + `var` a globalThis-bővítés kötelező alakja.
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

const szoveg = (): string => document.body.textContent ?? ''

describe('TablaAllapotSor', () => {
  let container: HTMLTableSectionElement
  let root: Root

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('tbody')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    globalThis.IS_REACT_ACT_ENVIRONMENT = false
  })

  it('hiba esetén a szerver üzenetét és a hivatkozást mutatja, az Újrapróbálom a refetch-et hívja', async () => {
    const refetch = vi.fn()
    const error = new ApiError('NOT_FOUND', 'A keresett elem nem található.', {
      status: 404,
      requestId: 'req-aa11bb22-3f9a1c02',
    })

    await act(async () => {
      root.render(
        <TablaAllapotSor
          colSpan={5}
          isLoading={false}
          error={error}
          uresSzoveg="A lista üres."
          refetch={refetch}
        />,
      )
    })

    expect(szoveg()).toContain('A keresett elem nem található.')
    expect(szoveg()).toContain('hivatkozás: 3f9a1c02')
    expect(szoveg()).not.toContain('A lista üres.')

    const gomb = container.querySelector('button')
    expect(gomb).not.toBeNull()
    await act(async () => {
      gomb?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(refetch).toHaveBeenCalledOnce()
  })

  it('hiba és töltés nélkül az üres szöveget mutatja', async () => {
    await act(async () => {
      root.render(
        <TablaAllapotSor
          colSpan={5}
          isLoading={false}
          error={null}
          uresSzoveg="A lista üres."
          refetch={vi.fn()}
        />,
      )
    })

    expect(szoveg()).toContain('A lista üres.')
  })
})
