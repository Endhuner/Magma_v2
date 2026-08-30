// @vitest-environment jsdom
/**
 * A hiba-út smoke-tesztjei: a v3.5.1 néma köreinek egyetlen védőhálója.
 *
 * Négy állítás, mind a VALÓDI `AppRoot` fán (nem másolaton), backend NÉLKÜL:
 *
 *   1. a `<Toaster />` tényleg a DOM-ban van (`data-testid="toaster"`),
 *   2. egy hibaboríték toastot vált ki, a benne lévő MAGYAR üzenettel és a
 *      hivatkozási azonosítóval,
 *   3. egy 401 a belépőképernyőre visz — futó munkamenet közben,
 *   4. belépés ELŐTT ugyanaz a 401 NEM ad „lejárt munkamenet" toastot.
 *
 * SZABÁLY (spec 2.2.6b): egy hibaüzenet-út, amit nem véd teszt, elveszik.
 *
 * ponytail: nincs @testing-library — a React 19 `act` + `createRoot` néhány
 * sorban ugyanezt adja, és eggyel kevesebb függőség.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppRoot } from './AppRoot'
import { apiFetch } from './lib/apiFetch'
import { errorToToast } from './lib/errorToToast'
import { installSessionWatch } from './lib/sessionWatch'

declare global {
  // A `declare global` + `var` a globalThis-bővítés kötelező alakja.
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

/**
 * A jsdom nem ismeri az `EventSource`-t — enélkül az `AuthGate` most már
 * bekötött `startSse()`-je ReferenceError-ral bukna minden hitelesített
 * renderelésnél. A stub a `close()`-t és a példányokat követi, hogy a 38.
 * rés (SSE senki nem hívja) ténylegesen le legyen ellenőrizve: indul
 * belépéskor, zár kijelentkezéskor/lejáratkor.
 */
class FakeEventSource {
  static peldanyok: FakeEventSource[] = []
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((ev: MessageEvent<string>) => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) {
    FakeEventSource.peldanyok.push(this)
  }
  close(): void {
    this.closed = true
  }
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

/** A szerver válaszainak útvonal → válasz térképe, tesztenként átírva. */
type Utvonalak = (path: string) => Response

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** Hibaboríték pontosan abban az alakban, amit az `errorHandler.ts` küld. */
function boritek(
  code: string,
  message: string,
  status: number,
  extra: Record<string, unknown> = {},
): Response {
  return json({ error: { code, message, requestId: 'req-aa11bb22-3f9a1c02', ...extra } }, status)
}

/** Vár, amíg a feltétel teljesül (vagy lejár az idő). Valódi időzítőkkel. */
async function megjelenik(felt: () => boolean, hataridoMs = 1500): Promise<boolean> {
  const vege = Date.now() + hataridoMs
  while (Date.now() < vege) {
    if (felt()) return true
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20))
    })
  }
  return felt()
}

const szoveg = (): string => document.body.textContent ?? ''

describe('AppRoot — hiba-út', () => {
  let container: HTMLDivElement
  let root: Root
  let utvonalak: Utvonalak
  let leszerelFigyelo: (() => void) | null = null

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true

    // Alapértelmezés: nincs munkamenet, nincs felhasználó, a health él.
    utvonalak = (path) => {
      if (path.endsWith('/health')) return json({ status: 'ok' })
      if (path.endsWith('/auth/users-public')) return json([])
      return boritek('AUTH', 'A munkamenet lejárt, jelentkezz be újra.', 401)
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        return utvonalak(url)
      }),
    )
    // A jsdom nem ad matchMedia-t; a next-themes és a sűrűség-modul is kéri.
    vi.stubGlobal('matchMedia', (q: string) => fakeMediaQueryList(q))
    FakeEventSource.peldanyok = []
    vi.stubGlobal('EventSource', FakeEventSource)

    // A 401-figyelő a stubolt fetch-et burkolja — pont úgy, ahogy a main.tsx-ben.
    leszerelFigyelo = installSessionWatch()

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
    leszerelFigyelo?.()
    leszerelFigyelo = null
    vi.unstubAllGlobals()
    globalThis.IS_REACT_ACT_ENVIRONMENT = false
  })

  async function renderel(): Promise<void> {
    await act(async () => {
      root.render(
        <AppRoot>
          <div data-testid="tartalom">Tartalom</div>
        </AppRoot>,
      )
    })
  }

  it('kirendereli a Toastert, hogy a toast-hívások lássanak képernyőt', async () => {
    await renderel()

    expect(
      document.querySelector('[data-testid="toaster"]'),
      'A <Toaster /> nincs a DOM-ban — minden toast.* hívás némán elveszne.',
    ).not.toBeNull()
  })

  it('a hibaborítékból toast lesz, a szerver üzenetével és a hivatkozással', async () => {
    utvonalak = (path) => {
      if (path.endsWith('/health')) return json({ status: 'ok' })
      if (path.endsWith('/auth/users-public')) return json([])
      if (path.endsWith('/rendelesek')) {
        return boritek('VALIDATION', 'A rajzszám kötelező.', 400, {
          fields: { rajzszam: 'Kötelező mező' },
        })
      }
      return boritek('AUTH', 'Nincs munkamenet.', 401)
    }
    await renderel()

    const mezok: Record<string, string> = {}
    await act(async () => {
      try {
        await apiFetch('/rendelesek', { method: 'POST', body: { nev: 'x' } })
        throw new Error('Az apiFetch-nek dobnia kellett volna.')
      } catch (err) {
        errorToToast(err, {
          setError: (mezo, h) => {
            mezok[mezo] = h.message
          },
        })
      }
    })

    expect(await megjelenik(() => szoveg().includes('A rajzszám kötelező.'))).toBe(true)
    // A hivatkozás a requestId UTOLSÓ 8 karaktere.
    expect(szoveg()).toContain('hivatkozás: 3f9a1c02')
    // A fields térkép az űrlapmezőkre képződik.
    expect(mezok).toEqual({ rajzszam: 'Kötelező mező' })
  })

  it('futó munkamenet közben a 401 a belépőképernyőre visz', async () => {
    utvonalak = (path) => {
      if (path.endsWith('/health')) return json({ status: 'ok' })
      if (path.endsWith('/auth/me')) return json({ id: 'u1', name: 'Teszt Elek', role: 'admin' })
      if (path.endsWith('/auth/users-public')) return json([{ id: 'u1', name: 'Teszt Elek', role: 'admin' }])
      return boritek('AUTH', 'A munkamenet lejárt, jelentkezz be újra.', 401)
    }
    await renderel()

    expect(await megjelenik(() => !!document.querySelector('[data-testid="tartalom"]'))).toBe(true)

    // 38. rés: a `startSse()`-t az `AuthGate` hívja, hitelesítés UTÁN — pontosan
    // egy `EventSource` nyílik, nem az auth-előtti állapotban.
    expect(FakeEventSource.peldanyok, 'Az SSE nem indult el a hitelesítés után.').toHaveLength(1)
    expect(FakeEventSource.peldanyok[0]?.url).toContain('/api/v1/events')
    expect(FakeEventSource.peldanyok[0]?.closed).toBe(false)

    // Egy tetszőleges API-hívás 401-et kap — nem az apiFetch-en át, hogy a
    // GLOBÁLIS figyelő legyen bizonyítva (ezen megy a TanStack Query is).
    await act(async () => {
      await fetch('/api/v1/rendelesek')
    })

    expect(
      await megjelenik(() => !!document.querySelector('[data-testid="pin-login"]')),
      'A 401 után nem a belépőképernyő látszik.',
    ).toBe(true)
    expect(document.querySelector('[data-testid="tartalom"]')).toBeNull()
    // A munkamenet elvesztésekor az SSE-kapcsolat is zárnia kell — enélkül a
    // böngésző egy halott session mellett is nyitva tartaná a folyamot.
    expect(FakeEventSource.peldanyok[0]?.closed, 'Az SSE nem záródott a munkamenet lejártakor.').toBe(true)
  })

  it('belépés ELŐTT a 401 nem ad „lejárt munkamenet" toastot', async () => {
    // Az alap útvonal-térkép minden hívásra 401-et ad, az első `/auth/me`-re is.
    // Ez a normál „még nem léptem be" állapot: a belépőképernyő maga a
    // visszajelzés. Toast nélküle minden oldalbetöltéskor felvillanna.
    await renderel()

    expect(await megjelenik(() => !!document.querySelector('[data-testid="pin-login"]'))).toBe(true)
    expect(szoveg()).not.toContain('A munkamenet lejárt')
  })
})
