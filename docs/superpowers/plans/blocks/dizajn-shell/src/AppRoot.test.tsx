// @vitest-environment jsdom
/**
 * Váz-smoke: a <Toaster /> tényleg benne van a DOM-ban.
 *
 * A v3.5.1-ben 298 `toast.*` hívás mellett a `Toaster` komponens a saját
 * definícióján kívül EGYETLEN fájlban sem szerepelt — a felhasználó semmilyen
 * visszajelzést nem látott, a rendszer némán működött és némán hibázott.
 *
 * SZABÁLY (spec 2.2.6b): egy hibaüzenet-út, amit nem véd teszt, elveszik.
 *
 * A teszt szándékosan a VALÓDI `AppRoot` fát rendereli (nem egy másolatát),
 * és szándékosan backend NÉLKÜL: így egyben azt is bizonyítja, hogy a Toaster
 * az auth-kapun kívül van, tehát a bejelentkező képernyő hibaüzenetei is
 * látszanak.
 *
 * ponytail: nincs @testing-library — a React 19 `act` + `createRoot` néhány
 * sorban ugyanezt adja, és eggyel kevesebb függőség. Ha később komplexebb
 * interakciós tesztek jönnek, akkor jöhet a könyvtár is.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoot } from './AppRoot'

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

function fakeMediaQueryList(query: string): MediaQueryList {
  return {
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  } as unknown as MediaQueryList
}

describe('AppRoot', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true

    // Nincs backend a tesztben: az auth /me hívása ne dobjon kezeletlen hibát.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } }),
      ),
    )
    // A jsdom nem ad matchMedia-t; a next-themes és a sűrűség-modul is kéri.
    vi.stubGlobal('matchMedia', (q: string) => fakeMediaQueryList(q))

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    vi.unstubAllGlobals()
    globalThis.IS_REACT_ACT_ENVIRONMENT = false
  })

  it('kirendereli a Toastert, hogy a toast-hívások lássanak képernyőt', async () => {
    await act(async () => {
      root.render(
        <AppRoot>
          <div data-testid="tartalom" />
        </AppRoot>,
      )
    })

    const toaster = document.querySelector('[data-sonner-toaster]')
    expect(
      toaster,
      'A <Toaster /> nincs a DOM-ban — minden toast.* hívás némán elveszne.',
    ).not.toBeNull()
  })
})
