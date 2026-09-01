// @vitest-environment jsdom
/**
 * A rendelés-űrlap és a címke EGY db/dobozból számol (4.3.1, P1).
 *
 * Amit a záró átnézés MÉRT: a 3. kör a `pieces_per_box`-ot RÁFAGYASZTOTTA a
 * rendelésre, és a címke már onnan olvas — de a Rendelések űrlap kimaradt.
 * A `kalkulal()` és a kézi-mező-felismerés a termék MAI értékéből számolt,
 * ezért a 350→700-ra emelt termék mellett a tárolt 143 doboz
 * (= felkerekít(50050 ÷ 350)) KÉZI értéknek látszott, és a 100 000 db-ra
 * átírt rendelésen is 143 doboz maradt állva — miközben a címke a rögzített
 * 350-nel nyomtatott.
 *
 * A mérés a VALÓDI oldalfán megy (az `irasGatak.test.tsx` harness-mintája):
 * valódi `AppRoot`, mockolt fetch — nem egy segédfüggvényen.
 */
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RoleLevels } from '@produktivpro/contracts'
import { PERMISSION_RESOURCES } from '@produktivpro/contracts'
import { AppRoot } from '@/AppRoot'
import { queryClient } from '@/lib/queryClient'
import { RendelesekPage } from './RendelesekPage'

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

const IRAS_SZINTEK: RoleLevels = {
  ...(Object.fromEntries(PERMISSION_RESOURCES.map((r) => [r, 'none'])) as RoleLevels),
  orders: 'write',
  customers: 'read',
  products: 'read',
}

/** A MÉRT eset: rögzített 350 a rendelésen, 700 a terméktörzsben. */
const RENDELES = {
  id: 'r1',
  updatedAt: '2026-01-02T10:00:00.000Z',
  customerId: 'v1',
  customerNameSnapshot: 'Teszt Kft.',
  productId: 't1',
  productName: 'Alkatrész',
  designation: 'megnevezés',
  notes: '',
  ownOrderNumber: 'SR-1',
  material: '',
  orderNumber: '4500105052',
  amountPc: 50050,
  orderDate: '2026-01-01',
  requiredDate: '2026-02-01',
  pickupDate: '',
  boxesCount: 143, // = felkerekít(50050 ÷ 350) — a képlet szerinti, NEM kézi
  palletsCount: 2, // = felkerekít(143 ÷ 72)
  grossWeightKg: null,
  requiredMaterialKg: null,
  plannedProductionHours: null,
  deliveryNote: '',
  cmr: '',
  status: 'Felvéve',
  piecesPerBox: 350,
}

const VEVO = { id: 'v1', updatedAt: '2026-01-02T10:00:00.000Z', name: 'Teszt Kft.' }

const TERMEK = {
  id: 't1',
  updatedAt: '2026-01-02T10:00:00.000Z',
  customerId: 'v1',
  productName: 'Alkatrész',
  drawingNumber: 'RJ-1',
  articleNumber: '',
  piecesPerBox: 700, // a termék MAI értéke — időközben megemelték
  boxesPerPallet: 72,
  weightPerPiece: null,
}

describe('a rendelés-űrlap a RÖGZÍTETT db/dobozból számol', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    queryClient.clear()
    vi.stubGlobal('matchMedia', (q: string) => fakeMediaQueryList(q))
    vi.stubGlobal('EventSource', FakeEventSource)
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

  async function renderel(): Promise<void> {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const href =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const { pathname } = new URL(href, 'http://localhost')
        if (pathname.endsWith('/auth/me')) return json({ id: 'u1', name: 'Iroda', role: 'operator' })
        if (pathname.endsWith('/permissions/me')) {
          return json({ role: 'operator', levels: IRAS_SZINTEK })
        }
        if (pathname.endsWith('/orders')) return json({ items: [RENDELES], total: 1 })
        if (pathname.endsWith('/customers')) return json({ items: [VEVO], total: 1 })
        if (pathname.endsWith('/products')) return json({ items: [TERMEK], total: 1 })
        return json({ items: [], total: 0 })
      }),
    )

    await act(async () => {
      root.render(
        <AppRoot>
          <RendelesekPage />
        </AppRoot>,
      )
    })
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20))
      })
    }
  }

  /** A felirat szerinti mező inputja az űrlapon. */
  function mezo(felirat: string): HTMLInputElement {
    const cimke = [...container.querySelectorAll('label')].find((l) =>
      (l.textContent ?? '').startsWith(felirat),
    )
    const input = cimke?.querySelector('input')
    expect(input, `nincs „${felirat}" mező az űrlapon`).toBeTruthy()
    return input as HTMLInputElement
  }

  /** Kontrollált React-input átírása natív érték-setterrel + input eseménnyel. */
  async function beir(input: HTMLInputElement, ertek: string): Promise<void> {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
      ?.set as (this: HTMLInputElement, v: string) => void
    await act(async () => {
      setter.call(input, ertek)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  async function sorNyit(): Promise<void> {
    const sor = container.querySelector('tbody tr.cursor-pointer')
    expect(sor, 'nincs adatsor, amire kattintani lehetne').not.toBeNull()
    await act(async () => {
      sor?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  }

  it('a rögzített db/doboz LÁTSZIK és a kalkuláció belőle megy — nem a termék mai értékéből', async () => {
    await renderel()
    await sorNyit()

    // A rögzített érték látható, szerkeszthető mező.
    expect(mezo('Db/doboz (rendelésen rögzített)').value).toBe('350')

    // A tárolt 143 doboz a RÖGZÍTETT 350 képlete szerinti — tehát NEM kézi:
    // a darabszám átírására újra kell számolódnia (a mért hibában 143 maradt).
    await beir(mezo('Mennyiség (db)'), '100000')
    expect(mezo('Dobozok').value).toBe('286') // felkerekít(100 000 ÷ 350)
    expect(mezo('Raklapok').value).toBe('4') // felkerekít(286 ÷ 72)
  })

  it('a rögzített érték átírására a dobozszám követi az ÚJ db/dobozt', async () => {
    await renderel()
    await sorNyit()

    await beir(mezo('Db/doboz (rendelésen rögzített)'), '700')
    expect(mezo('Dobozok').value).toBe('72') // felkerekít(50050 ÷ 700)
  })
})
