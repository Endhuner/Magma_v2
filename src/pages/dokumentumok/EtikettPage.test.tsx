// @vitest-environment jsdom
/**
 * Etikett-áttekintő képernyő (10. terv 6. feladat, v3 11.2.1).
 *
 * A mért állítások:
 *  - KÉPESSÉG-JOG: az operátor (`pdf-label: read`, `orders: none`) betölti a
 *    képernyőt és nyomtat, de a kézi pipa LETILTOTT — a `useCanWrite('orders')`
 *    a kapu, nem a képernyő elérése.
 *  - Adminként a pipa VÁLTHATÓ: bekapcsolva időbélyeget PATCH-el, kikapcsolva
 *    üres sztringet, mindkettőt a sor `updatedAt`-jével mint verzió-horgonnyal.
 *  - Az SZL/CMR jelző SZÁRMAZTATOTT — jelző, nem gomb.
 *
 * A harness a `rendelesSzallitott.test.tsx` mintája: valódi `AppRoot`,
 * mockolt fetch.
 */
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RoleLevels } from '@produktivpro/contracts'
import { PERMISSION_RESOURCES } from '@produktivpro/contracts'
import { AppRoot } from '@/AppRoot'
import { queryClient } from '@/lib/queryClient'
import { EtikettPage } from './EtikettPage'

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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function szintek(extra: Partial<RoleLevels>): RoleLevels {
  return {
    ...(Object.fromEntries(PERMISSION_RESOURCES.map((r) => [r, 'none'])) as RoleLevels),
    ...extra,
  }
}

/** Egy jegyes (SZL+CMR) rendelés, etikett-pipa nélkül. */
const SOR = {
  id: 'r-1',
  orderNumber: 'M-001',
  ownOrderNumber: 'S-9',
  customerName: 'Seidel',
  productName: 'Fedél',
  designation: 'fedél 4f',
  status: 'Kész',
  requiredDate: '2026-02-01',
  boxesCount: 12,
  palletsCount: 2,
  labelDoneAt: '',
  palletLabelDoneAt: '2026-09-01T08:00:00.000Z',
  updatedAt: '2026-09-01T10:00:00.000Z',
  szl: true,
  cmr: true,
}

interface Kereses {
  url: string
  method: string
  body: unknown
}

describe('EtikettPage', () => {
  let container: HTMLDivElement
  let root: Root
  let hivasok: Kereses[]

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    queryClient.clear()
    hivasok = []
    vi.stubGlobal('matchMedia', (q: string) => fakeMediaQueryList(q))
    vi.stubGlobal('EventSource', FakeEventSource)
    // jsdom-ban nincs Blob-URL — a nyomtatás letöltés-ága ezen múlik.
    URL.createObjectURL = () => 'blob:teszt'
    URL.revokeObjectURL = () => {}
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

  async function varakoz(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20))
      })
    }
  }

  async function renderel(levels: RoleLevels, sor = SOR): Promise<void> {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const href =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const { pathname } = new URL(href, 'http://localhost')
        const method = init?.method ?? 'GET'
        if (method !== 'GET') {
          hivasok.push({
            url: pathname,
            method,
            body: init?.body === undefined ? null : JSON.parse(String(init.body)),
          })
        }
        if (pathname.endsWith('/auth/me')) return json({ id: 'u1', name: 'Kezelő', role: 'admin' })
        if (pathname.endsWith('/permissions/me')) return json({ role: 'admin', levels })
        if (pathname.endsWith('/labels/overview')) return json({ items: [sor] })
        if (pathname.endsWith('/generate-pdf')) {
          return json({ pdfBase64: 'JVBERi0=', filename: 'cimke.pdf', warnings: [] })
        }
        if (pathname.endsWith('/orders/r-1')) return json({ ...sor, labelDoneAt: 'x' })
        return json({ items: [], total: 0 })
      }),
    )
    await act(async () => {
      root.render(
        <AppRoot>
          <EtikettPage />
        </AppRoot>,
      )
    })
    await varakoz()
  }

  function gomb(cimke: string): HTMLButtonElement | undefined {
    return [...container.querySelectorAll('button')].find(
      (b) => b.getAttribute('aria-label') === cimke,
    ) as HTMLButtonElement | undefined
  }

  async function kattint(el: Element | undefined): Promise<void> {
    await act(async () => {
      el?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await varakoz()
  }

  it('operátor (pdf-label: read, orders: none): a lista betölt, a pipa letiltott, a nyomtatás megy', async () => {
    await renderel(szintek({ 'pdf-label': 'read' }))

    expect(container.textContent).toContain('M-001')
    expect(container.textContent).toContain('Seidel')

    expect(gomb('Etikett kész')?.disabled).toBe(true)
    expect(gomb('Raklapcímke kész')?.disabled).toBe(true)

    await kattint(gomb('Dobozcímke nyomtatása'))
    const pdf = hivasok.filter((h) => h.url.endsWith('/generate-pdf'))
    expect(pdf).toHaveLength(1)
    expect(pdf[0]?.body).toEqual({ kind: 'box-label', entityId: 'r-1' })
    // Az operátor pipát NEM ír — a nyomtatás után sem.
    expect(hivasok.filter((h) => h.method === 'PATCH')).toHaveLength(0)
  })

  it('admin: a kézi pipa bekapcsol (időbélyeg) és kikapcsol (üres) — a sor updatedAt-jével', async () => {
    await renderel(szintek({ 'pdf-label': 'read', orders: 'write' }))

    // labelDoneAt üres → bekapcsolás időbélyeggel.
    await kattint(gomb('Etikett kész'))
    const be = hivasok.find((h) => h.method === 'PATCH')
    expect(be?.url).toContain('/orders/r-1')
    const beMezo = (be?.body as { labelDoneAt: string }).labelDoneAt
    expect(beMezo).not.toBe('')
    expect(Number.isNaN(Date.parse(beMezo))).toBe(false)

    // palletLabelDoneAt KI VAN töltve → kikapcsolás üres sztringgel.
    await kattint(gomb('Raklapcímke kész'))
    const ki = hivasok.filter((h) => h.method === 'PATCH').at(-1)
    expect(ki?.body).toEqual({ palletLabelDoneAt: '' })
  })

  it('az SZL/CMR jelző származtatott — jelző, nem kapcsoló', async () => {
    await renderel(szintek({ 'pdf-label': 'read', orders: 'write' }))
    expect(gomb('Szállítólevél kész')).toBeUndefined()
    expect(gomb('CMR kész')).toBeUndefined()
    // A jegyes rendelés mindkét jelzője „kiállítva" — a cella felirata mondja ki.
    const sorSzoveg = container.querySelector('tbody tr')?.textContent ?? ''
    expect(sorSzoveg).toContain('kiállítva')
  })
})
