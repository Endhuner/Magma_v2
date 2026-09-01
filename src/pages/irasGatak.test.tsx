// @vitest-environment jsdom
/**
 * ÍRÁS-SZINTŰ GÁTAK a három törzsadat-képernyőn (8. visszajelzési pont).
 *
 * Amit a záró átnézés MÉRT: a csak-olvasó szerep megkapta a TELJES
 * írás-felületet. Az alapértelmezett megtekintő `orders: read`-del látta a
 * narancs „Új rendelés" gombot, bármely sorra kattintva megnyílt a szerkesztő
 * „Törlés" és „Mentés" gombbal, végigtöltött egy egész rendelést, és csak a
 * Mentésnél kapott elutasítást. A Törlés még rosszabb volt: ELŐBB kérdezett rá
 * (`window.confirm` — „a Lomtárba kerül"), és csak utána bukott el.
 *
 * A mérés ezért a VALÓDI oldalfán megy, a valódi `AppRoot` szolgáltatóival és
 * a valódi `/permissions/me` válasszal — nem egy segédfüggvényen. A hiba nem
 * abban szokott lenni, hogy a `levelAllows` rosszul számol, hanem hogy egy
 * gombról lemaradt a gát.
 *
 * ponytail: nincs @testing-library (ld. `AppRoot.test.tsx`) — React 19 `act` +
 * `createRoot` néhány sorban ugyanezt adja.
 */
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PermissionResource, PermissionLevel, RoleLevels } from '@produktivpro/contracts'
import { PERMISSION_RESOURCES } from '@produktivpro/contracts'
import { AppRoot } from '@/AppRoot'
import { queryClient } from '@/lib/queryClient'
import { RendelesekPage } from './RendelesekPage'
import { VevokPage } from './VevokPage'
import { TermekekPage } from './TermekekPage'

declare global {
  // A `declare global` + `var` a globalThis-bővítés kötelező alakja.
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

class FakeEventSource {
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((ev: MessageEvent<string>) => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) {}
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

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** Mindenre `none`, a megadott felülírásokkal — a szerver `/permissions/me` válasza. */
function szintek(felulir: Partial<Record<PermissionResource, PermissionLevel>>): RoleLevels {
  return {
    ...(Object.fromEntries(PERMISSION_RESOURCES.map((r) => [r, 'none'])) as RoleLevels),
    ...felulir,
  }
}

/** Egy teljes rendelés-sor — annyi, hogy a táblázat kirendereljen egy kattintható sort. */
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
  orderNumber: 'V-1',
  amountPc: 10,
  orderDate: '2026-01-01',
  requiredDate: '2026-02-01',
  pickupDate: '',
  boxesCount: null,
  palletsCount: null,
  grossWeightKg: null,
  requiredMaterialKg: null,
  plannedProductionHours: null,
  deliveryNote: '',
  cmr: '',
  status: 'uj',
}

const VEVO = {
  id: 'v1',
  updatedAt: '2026-01-02T10:00:00.000Z',
  name: 'Teszt Kft.',
  address: '',
  taxNumber: '',
  language: 'hu',
  email: '',
  contact: '',
  phone: '',
  notes: '',
  printedAddress: '',
}

const TERMEK = {
  id: 't1',
  updatedAt: '2026-01-02T10:00:00.000Z',
  customerId: 'v1',
  productName: 'Alkatrész',
  drawingNumber: 'RJ-1',
  material: '',
  notes: '',
}

/** Az összes gomb felirata a fában — a gát MEGLÉTÉT/HIÁNYÁT ezen mérjük. */
function gombok(container: HTMLElement): string[] {
  return [...container.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim())
}

describe('írás-szintű gátak — a csak-olvasó szerep nem kap írás-felületet', () => {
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

  /** A valódi fa renderelése, a szerver válaszainak megadott szintjeivel. */
  async function renderel(Oldal: () => ReactElement, levels: RoleLevels): Promise<void> {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const href =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const { pathname } = new URL(href, 'http://localhost')
        if (pathname.endsWith('/auth/me')) {
          return json({ id: 'u1', name: 'Néző', role: 'viewer' })
        }
        if (pathname.endsWith('/permissions/me')) return json({ role: 'viewer', levels })
        if (pathname.endsWith('/orders')) return json({ items: [RENDELES], total: 1 })
        if (pathname.endsWith('/customers')) return json({ items: [VEVO], total: 1 })
        if (pathname.endsWith('/products')) return json({ items: [TERMEK], total: 1 })
        return json({ items: [], total: 0 })
      }),
    )

    await act(async () => {
      root.render(
        <AppRoot>
          <Oldal />
        </AppRoot>,
      )
    })
    // A `/auth/me` és a `/permissions/me` két külön mikro-kör — hagyjuk leülni.
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20))
      })
    }
  }

  /** Az első adatsorra kattintás — ettől nyílik meg a szerkesztő oldalsáv. */
  async function elsoSortNyit(): Promise<void> {
    // A három oldal más-más sor-osztályt használ (a Rendelések az állapot
    // színét viselő `pp-row`-t) — a közös jegy a `cursor-pointer` a `tbody`-ban.
    const sor = container.querySelector('tbody tr.cursor-pointer')
    expect(sor, 'nincs adatsor, amire kattintani lehetne').not.toBeNull()
    await act(async () => {
      sor?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  }

  const esetek = [
    { nev: 'Rendelések', Oldal: RendelesekPage, resource: 'orders' as const, uj: 'Új rendelés' },
    { nev: 'Vevők', Oldal: VevokPage, resource: 'customers' as const, uj: 'Új vevő' },
    { nev: 'Termékek', Oldal: TermekekPage, resource: 'products' as const, uj: 'Új termék' },
  ]

  for (const { nev, Oldal, resource, uj } of esetek) {
    it(`${nev}: \`read\` szinten NINCS „${uj}", Törlés és Mentés gomb`, async () => {
      await renderel(Oldal as () => ReactElement, szintek({ [resource]: 'read', customers: 'read', products: 'read' }))

      expect(gombok(container)).not.toContain(uj)

      await elsoSortNyit()
      const lathato = gombok(container)
      expect(lathato, 'a szerkesztő oldalsáv Törlés gombja csak írás-joggal jelenhet meg').not.toContain('Törlés')
      expect(lathato, 'a szerkesztő oldalsáv Mentés gombja csak írás-joggal jelenhet meg').not.toContain('Mentés')
    })

    it(`${nev}: \`write\` szinten MEGVAN a „${uj}", a Törlés és a Mentés`, async () => {
      await renderel(
        Oldal as () => ReactElement,
        szintek({ [resource]: 'write', customers: 'write', products: 'write' }),
      )

      expect(gombok(container)).toContain(uj)

      await elsoSortNyit()
      const lathato = gombok(container)
      expect(lathato).toContain('Törlés')
      expect(lathato).toContain('Mentés')
    })
  }
})
