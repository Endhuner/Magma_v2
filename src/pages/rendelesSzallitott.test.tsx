// @vitest-environment jsdom
/**
 * Hátralék a VALÓS szállított összegből (59. döntés, 10. terv 5. feladat).
 *
 * A régi heurisztika — „bármilyen jegy = TELJES szállítás" — az elavult
 * `orders.delivery_note` héj-mezőből következtetett. Itt azt mérjük, hogy a
 * Rendelések képernyő a `GET /delivery-notes/shipped-summary` összegből
 * számol: egy 500 db-os rendelés 200 db-os részszállítása után a hátralék
 * 300 (a heurisztika 0-t mondott volna, mert a héj-mező ki van töltve).
 *
 * A harness a `rendelesDbDoboz.test.tsx` mintája: valódi `AppRoot`, mockolt
 * fetch.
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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const SZINTEK: RoleLevels = {
  ...(Object.fromEntries(PERMISSION_RESOURCES.map((r) => [r, 'none'])) as RoleLevels),
  // `write`, mert az utolsó eset a panelen MENT — a szállított oszlop
  // származtatott adata a mentés után is helyes kell legyen.
  orders: 'write',
  customers: 'read',
  products: 'read',
}

/**
 * A mért eset: 500 db-os rendelés, az ELAVULT `orders.delivery_note` héj
 * kitöltve (v3-migráció) — a heurisztika erre teljes szállítást mondana.
 */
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
  amountPc: 500,
  orderDate: '2026-01-01',
  requiredDate: '2026-02-01',
  pickupDate: '',
  boxesCount: null,
  palletsCount: null,
  grossWeightKg: null,
  requiredMaterialKg: null,
  plannedProductionHours: null,
  deliveryNote: 'SZL0003', // örökölt héj — NEM forrás többé
  cmr: '',
  status: 'Felvéve',
  piecesPerBox: null,
}

const VEVO = { id: 'v1', updatedAt: '2026-01-02T10:00:00.000Z', name: 'Teszt Kft.' }

describe('hátralék és szállított oszlop a shipped-summary-ból', () => {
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

  /** @param summary a shipped-summary válasza — `403` esetén jog-hiba jön. */
  async function renderel(summary: Record<string, number> | 403): Promise<void> {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const href =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const { pathname } = new URL(href, 'http://localhost')
        if (pathname.endsWith('/auth/me')) return json({ id: 'u1', name: 'Iroda', role: 'operator' })
        if (pathname.endsWith('/permissions/me')) {
          return json({ role: 'operator', levels: SZINTEK })
        }
        if (pathname.endsWith('/delivery-notes/shipped-summary')) {
          return summary === 403 ? json({ error: 'Tiltott.' }, 403) : json(summary)
        }
        if (pathname.endsWith('/orders')) return json({ items: [RENDELES], total: 1 })
        if (pathname.endsWith('/customers')) return json({ items: [VEVO], total: 1 })
        if (pathname.endsWith('/products')) return json({ items: [], total: 0 })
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
    await varakoz()
  }

  /** Néhány kör, hogy a lekérdezések és az invalidálás leülepedjenek. */
  async function varakoz(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20))
      })
    }
  }

  async function sorNyit(): Promise<void> {
    const sor = container.querySelector('tbody tr.cursor-pointer')
    expect(sor, 'nincs adatsor, amire kattintani lehetne').not.toBeNull()
    await act(async () => {
      sor?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  }

  /** A „Szállított" oszlop cellája az első adatsorban. */
  function szallitottCellaElem(): Element {
    const fejlec = [...container.querySelectorAll('thead th')].map((th) =>
      (th.textContent ?? '').trim(),
    )
    const oszlop = fejlec.findIndex((t) => t.startsWith('Szállított'))
    expect(oszlop, 'nincs „Szállított" oszlop a táblázatban').toBeGreaterThan(-1)
    const cella = container.querySelector('tbody tr.cursor-pointer')?.children[oszlop]
    expect(cella, 'nincs Szállított-cella az adatsorban').toBeTruthy()
    return cella as Element
  }

  function szallitottCella(): string {
    return (szallitottCellaElem().textContent ?? '').trim()
  }

  it('a panel hátraléka a shipped-summary-ból számol, nem a deliveryNote-mező meglétéből', async () => {
    await renderel({ r1: 200 })
    await sorNyit()

    // 500 rendelt − 200 szállított = 300 hátralék. A heurisztika a kitöltött
    // `deliveryNote` héj miatt 0-t mondott volna.
    const bekezdes = [...container.querySelectorAll('p')].find((p) =>
      (p.textContent ?? '').includes('Hátralék'),
    )
    expect(bekezdes, 'nincs Hátralék-sor a panelen').toBeTruthy()
    expect(bekezdes?.textContent).toContain('300')
  })

  it('szállított/rendelt oszlop a listában: „200 / 500"', async () => {
    await renderel({ r1: 200 })
    expect(szallitottCella()).toBe('200 / 500')
  })

  it('summary nélküli rendelésnél „0 / 500" — a jegy-nélküli rendelés semmit nem szállított', async () => {
    await renderel({})
    expect(szallitottCella()).toBe('0 / 500')
  })

  /**
   * TÚLSZÁLLÍTÁS (10. terv záró felmérése). Örökölt, mennyiség nélküli jegynél
   * a szerver a rendelt darabot tekinti szállítottnak — ha a rendelt mennyiség
   * azóta csökkent, a nyers tört „800 / 500"-at írt, ami elsőre hibának
   * látszik. A hátralék-számítás HELYES és marad (0); csak a MEGJELENÍTÉS
   * változik: a tört a rendeltnél áll meg, a többlet külön jelölésben — a
   * valós szám a jelölés címkéjében ott van, nem hazudjuk le.
   */
  it('túlszállításnál a tört a rendeltnél áll meg, a valós szám a jelölésben marad', async () => {
    await renderel({ r1: 800 })

    const cella = szallitottCellaElem()
    expect((cella.textContent ?? '').trim()).toContain('500 / 500')
    const jeloles = cella.querySelector('[data-tulszallitas]')
    expect(jeloles, 'nincs túlszállítás-jelölés a cellában').not.toBeNull()
    const cim = `${jeloles?.getAttribute('title') ?? ''} ${jeloles?.textContent ?? ''}`
    // A VALÓS szállított darab és a többlet is kiolvasható a jelölésből.
    expect(cim).toContain('800')
    expect(cim).toContain('300')
  })

  it('summary nélkül (403) kötőjel, nem heurisztika', async () => {
    await renderel(403)
    expect(szallitottCella()).toBe('—')
  })

  /**
   * ÉLŐBEN REPRODUKÁLT hiba (5. feladat ellenőrzése, M261019): a szállított
   * összeg SZÁRMAZTATOTT — örökölt, mennyiség nélküli jegynél a szerver a
   * rendelt mennyiséget adja vissza. A mennyiség átírása tehát a summary-t is
   * elmozdítja, de a `useUpdate` csak az `orders` kulcsot dobja el, így a
   * panel és a lista a BEPISZKOLT cache-ből hamis számot mutatott.
   */
  it('a mennyiség mentése után a szállított a szerver ÚJ összegét mutatja (örökölt jegy = teljes szállítás)', async () => {
    // A kiszolgáló-utánzat egyetlen állapota: a rendelt mennyiség. Örökölt
    // jegy van a rendelésen, ezért a summary MINDIG ezt tükrözi.
    let mennyiseg = 10000
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const href =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const { pathname } = new URL(href, 'http://localhost')
        const sor = { ...RENDELES, amountPc: mennyiseg }
        if (pathname.endsWith('/auth/me')) return json({ id: 'u1', name: 'Iroda', role: 'admin' })
        if (pathname.endsWith('/permissions/me')) return json({ role: 'admin', levels: SZINTEK })
        if (pathname.endsWith('/orders/r1') && init?.method === 'PATCH') {
          mennyiseg = Number((JSON.parse(String(init.body)) as { amountPc: number }).amountPc)
          return json({ ...RENDELES, amountPc: mennyiseg })
        }
        if (pathname.endsWith('/delivery-notes/shipped-summary')) return json({ r1: mennyiseg })
        if (pathname.endsWith('/orders')) return json({ items: [sor], total: 1 })
        if (pathname.endsWith('/customers')) return json({ items: [VEVO], total: 1 })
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
    await varakoz()

    await sorNyit()
    const mezo = [...container.querySelectorAll('label')]
      .find((l) => (l.textContent ?? '').startsWith('Mennyiség (db)'))
      ?.querySelector('input')
    expect(mezo, 'nincs „Mennyiség (db)" mező a panelen').toBeTruthy()
    // Kontrollált React-input: natív érték-setter + input esemény
    // (a `rendelesDbDoboz.test.tsx` mintája).
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set as (
      this: HTMLInputElement,
      v: string,
    ) => void
    await act(async () => {
      if (mezo) {
        setter.call(mezo, '12000')
        mezo.dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
    const mentes = [...container.querySelectorAll('button')].find(
      (b) => (b.textContent ?? '').trim() === 'Mentés',
    )
    expect(mentes, 'nincs Mentés gomb a panelen').toBeTruthy()
    await act(async () => {
      mentes?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await varakoz()

    // A szerver 12 000-et szállítottnak tekint (örökölt jegy) — a listának is
    // ezt kell mutatnia, nem a mentés előtti 10 000-et.
    expect(szallitottCella().replace(/ /g, ' ')).toBe('12 000 / 12 000')
  })
})
