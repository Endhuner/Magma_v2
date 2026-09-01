// @vitest-environment jsdom
/**
 * A Termékek vevő-szűrője a SZERVEREN szűr (4.3.1, P3).
 *
 * Amit a záró átnézés MÉRT: a 2. kör a Rendelések vevő-szűrőjét szerver-oldalra
 * tette (`?customerId=`), de a Termékek képernyő — a testvér-hívó — kimaradt:
 * ott maradt a `useList('products', {q, sort, limit: 500})` + kliens-oldali
 * `vevoSzerintSzurve`, és vele a hazug „szűrt/total" számláló. A szerver-oldali
 * `?customerId=` a products-on IS él (crudFactory) — a képernyőnek azt kell
 * hívnia.
 *
 * A mérés a VALÓDI oldalfán megy (az `irasGatak.test.tsx` harness-mintája):
 * beállítjuk a vevő-szűrőt, és azt mérjük, hogy a products-lekérés URL-jében
 * ott van-e a `customerId`.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RoleLevels } from '@produktivpro/contracts'
import { PERMISSION_RESOURCES } from '@produktivpro/contracts'
import { AppRoot } from '@/AppRoot'
import { queryClient } from '@/lib/queryClient'
import { TermekekPage } from './TermekekPage'

declare global {
  // A `declare global` + `var` a globalThis-bővítés kötelező alakja.
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

class FakeEventSource {
  onopen: (() => void) | null = null
  onmessage: ((ev: MessageEvent<string>) => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) {}
  close(): void {}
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

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

const SZINTEK: RoleLevels = {
  ...(Object.fromEntries(PERMISSION_RESOURCES.map((r) => [r, 'none'])) as RoleLevels),
  customers: 'read',
  products: 'read',
}

const VEVO = { id: 'v1', updatedAt: '2026-01-02T10:00:00.000Z', name: 'Teszt Kft.' }
const TERMEK = {
  id: 't1',
  updatedAt: '2026-01-02T10:00:00.000Z',
  customerId: 'v1',
  productName: 'Alkatrész',
  drawingNumber: 'RJ-1',
  material: '',
  notes: '',
}

describe('a Termékek vevő-szűrője', () => {
  let container: HTMLDivElement
  let root: Root
  /** Minden kimenő kérés útvonal+query alakban — ezen mérünk. */
  let hivasok: string[]

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    queryClient.clear()
    hivasok = []
    vi.stubGlobal('matchMedia', (q: string) => fakeMediaQueryList(q))
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const href =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const url = new URL(href, 'http://localhost')
        hivasok.push(url.pathname + url.search)
        if (url.pathname.endsWith('/auth/me')) return json({ id: 'u1', name: 'Néző', role: 'viewer' })
        if (url.pathname.endsWith('/permissions/me')) return json({ role: 'viewer', levels: SZINTEK })
        if (url.pathname.endsWith('/customers')) return json({ items: [VEVO], total: 1 })
        if (url.pathname.endsWith('/products')) return json({ items: [TERMEK], total: 1 })
        return json({ items: [], total: 0 })
      }),
    )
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

  async function leul(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20))
      })
    }
  }

  it('a vevő kiválasztása `?customerId=`-vel a SZERVERT kéri, nem kliens-oldalon szűr', async () => {
    await act(async () => {
      root.render(
        <AppRoot>
          <TermekekPage />
        </AppRoot>,
      )
    })
    await leul()

    const szuro = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Szűrés vevő szerint"]',
    )
    expect(szuro, 'nincs vevő-szűrő a képernyőn').not.toBeNull()
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')
      ?.set as (this: HTMLSelectElement, v: string) => void
    await act(async () => {
      setter.call(szuro as HTMLSelectElement, 'v1')
      szuro?.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await leul()

    const termekHivasok = hivasok.filter((h) => h.includes('/products'))
    expect(
      termekHivasok.some((h) => h.includes('customerId=v1')),
      `a products-lekérések között nincs customerId-s: ${termekHivasok.join(' | ')}`,
    ).toBe(true)
  })
})
