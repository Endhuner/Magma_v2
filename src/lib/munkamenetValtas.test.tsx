// @vitest-environment jsdom
/**
 * MUNKAMENET-VÁLTÁS — a kliens-gyorsítótár nem szivárogtathatja ki az ELŐZŐ
 * felhasználó adatát (biztonsági javítás).
 *
 * Amit a felülvizsgálat MÉRT egy futó rendszeren: az admin felvett egy
 * karbantartást „BIZALMAS gepadat proba" leírással, kilépett, és UGYANAZON a
 * lapbetöltésen (oldal-újratöltés NÉLKÜL) belépett egy megtekintő. A
 * megtekintő képernyőjén ott volt az Agrati gép és a bizalmas leírás — pedig a
 * szerver ugyanarra a lekérdezésre 403-at ad neki. A szerver nem szivárgott: a
 * böngésző az ELŐZŐ munkamenet gyorsítótárazott másolatát rajzolta újra
 * (`staleTime: 30_000`, `@/lib/queryClient`).
 *
 * Ez a rendszer kemény invariánsát sérti (szerep-alapú hozzáférés), ezért a
 * mérés a VALÓDI fán megy: valódi `AppRoot`, valódi belépőképernyő (névválasztás
 * + PIN), valódi `useLevels()`, valódi oldalak. Egy segédfüggvény-teszt ezt nem
 * mérné, mert a hiba nem egy számításban van, hanem a gyorsítótár élettartamában.
 *
 * Három állítás:
 *  (a) váltás után az előző felhasználó adata NINCS a DOM-ban — se villanásra,
 *      se utána —, és a jog nélküli lekérdezés el sem indul,
 *  (b) az ÍRÁS-gombok azonnal az ÚJ felhasználó szintjeit tükrözik,
 *  (c) EGY munkameneten belül a gyorsítótár változatlanul dolgozik (oldalt
 *      elhagyva és visszatérve nincs újratöltés) — a javítás nem kapcsolhatja ki.
 *
 * ponytail: nincs @testing-library (ld. `kezdolap.test.tsx`, `irasGatak.test.tsx`) —
 * React 19 `act` + `createRoot` néhány sorban ugyanezt adja.
 */
import { act, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PermissionLevel, PermissionResource, RoleLevels } from '@produktivpro/contracts'
import { PERMISSION_RESOURCES, isoDate } from '@produktivpro/contracts'
import { AppRoot } from '@/AppRoot'
import { useAuth } from '@/lib/auth'
import { queryClient } from '@/lib/queryClient'
import { KezdolapPage } from '@/pages/KezdolapPage'
import { RendelesekPage } from '@/pages/RendelesekPage'

declare global {
  // A `declare global` + `var` a globalThis-bővítés kötelező alakja.
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

/** A megnyitott folyamok — a váltásnak az ELŐZŐ munkamenet SSE-jét is zárnia kell. */
let sseFolyamok: FakeEventSource[] = []

class FakeEventSource {
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((ev: MessageEvent<string>) => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly url: string) {
    sseFolyamok.push(this)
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

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** A szerver hiba-borítéka (`apps/api/src/lib/errors.ts` alakja). */
function hiba(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: { code, message, requestId: 'teszt' } }), {
    status,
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

/** Nap-eltolás a mai naptól, `YYYY-MM-DD` alakban. */
function nap(eltolas: number): string {
  const d = new Date()
  d.setDate(d.getDate() + eltolas)
  return isoDate(d)
}

/** A felülvizsgálat jelölője — pontosan ez villant fel a megtekintő képernyőjén. */
const JELOLO = 'BIZALMAS gepadat proba'

const ADMIN = { id: 'u-admin', name: 'Admin Anna', role: 'admin' as const }
const NEZO = { id: 'u-nezo', name: 'Néző Nóra', role: 'viewer' as const }

const ADMIN_SZINTEK = szintek({
  production: 'write',
  orders: 'write',
  inventory: 'write',
  machines: 'write',
  customers: 'write',
  products: 'write',
  'delivery-notes': 'write',
})

/** Az alapértelmezett megtekintő: `machines: none` (58. döntés), írásjog sehol. */
const NEZO_SZINTEK = szintek({
  production: 'read',
  orders: 'read',
  inventory: 'read',
  machines: 'none',
  customers: 'read',
  products: 'read',
  'delivery-notes': 'read',
})

const MAINTENANCE = {
  items: [
    {
      id: 'k1',
      updatedAt: '2026-01-02T10:00:00.000Z',
      machineId: 'g1',
      description: JELOLO,
      nextDueAt: nap(-5),
    },
  ],
  total: 1,
}

const MACHINES = {
  items: [{ id: 'g1', updatedAt: '2026-01-02T10:00:00.000Z', name: 'Agrati' }],
  total: 1,
}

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
  requiredDate: nap(3),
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

/**
 * A kilépés gombja. Élesben az `AppSidebar` alsó sávjában van, és ugyanezt az
 * EGY `auth.logout()`-ot hívja; a teljes héjat nem kell a fába húzni ahhoz,
 * hogy a munkamenet-váltás mérhető legyen.
 */
function Kilepteto(): ReactElement {
  const { logout } = useAuth()
  return <button type="button" data-testid="kilep" onClick={() => void logout()} />
}

describe('munkamenet-váltás — a gyorsítótár nem viheti át az előző felhasználó adatát', () => {
  let container: HTMLDivElement
  let root: Root
  /** A megszólított útvonalak, sorrendben. */
  let hivottUtak: string[] = []
  /** Kit ismer el a „szerver" — a belépés/kilépés állítja. */
  let szerep: 'admin' | 'viewer' | null = null

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    queryClient.clear()
    hivottUtak = []
    sseFolyamok = []
    szerep = null
    vi.stubGlobal('matchMedia', (q: string) => fakeMediaQueryList(q))
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const href =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const { pathname } = new URL(href, 'http://localhost')
        hivottUtak.push(pathname)

        if (pathname.endsWith('/auth/me')) {
          if (szerep === null) return hiba(401, 'UNAUTHORIZED', 'Nincs munkamenet.')
          return json(szerep === 'admin' ? ADMIN : NEZO)
        }
        if (pathname.endsWith('/auth/users-public')) return json([ADMIN, NEZO])
        if (pathname.endsWith('/auth/login')) {
          const { userId } = JSON.parse(String(init?.body ?? '{}')) as { userId?: string }
          if (userId === ADMIN.id) {
            szerep = 'admin'
            return json(ADMIN)
          }
          szerep = 'viewer'
          return json(NEZO)
        }
        if (pathname.endsWith('/auth/logout')) {
          szerep = null
          return json({})
        }
        if (pathname.endsWith('/permissions/me')) {
          if (szerep === null) return hiba(401, 'UNAUTHORIZED', 'Nincs munkamenet.')
          return json(
            szerep === 'admin'
              ? { role: 'admin', levels: ADMIN_SZINTEK }
              : { role: 'viewer', levels: NEZO_SZINTEK },
          )
        }

        // A gépadat a szerveren is ZÁRT a megtekintő elől — ha a kliens mégis
        // rákérdezne, 403-at kapna. A szivárgás pont abban áll, hogy nem kérdez.
        if (pathname.endsWith('/maintenance') || pathname.endsWith('/machines')) {
          if (szerep !== 'admin') return hiba(403, 'FORBIDDEN', 'Ehhez nincs jogosultságod.')
          return json(pathname.endsWith('/maintenance') ? MAINTENANCE : MACHINES)
        }

        if (pathname.endsWith('/orders')) return json({ items: [RENDELES], total: 1 })
        if (pathname.endsWith('/production/overview')) {
          return json({ orders: [], today: { shots: 0, produced: 0, defects: 0, activeMachines: 0 } })
        }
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

  /** A `/auth/me` és a `/permissions/me` külön mikro-kör — hagyjuk leülni. */
  async function leul(korok = 8): Promise<void> {
    for (let i = 0; i < korok; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20))
      })
    }
  }

  async function renderel(gyerek: ReactNode): Promise<void> {
    await act(async () => {
      root.render(
        <AppRoot>
          <Kilepteto />
          {gyerek}
        </AppRoot>,
      )
    })
    await leul()
  }

  const szoveg = (): string => container.textContent ?? ''

  const gombok = (): string[] =>
    [...container.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim())

  /** Belépés a VALÓDI belépőképernyőn: névválasztás, PIN, küldés. */
  async function belep(nev: string): Promise<void> {
    const nevGomb = [...container.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes(nev),
    )
    expect(nevGomb, `nincs „${nev}" gomb a belépőképernyőn`).toBeDefined()
    await act(async () => {
      nevGomb?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const mezo = container.querySelector<HTMLInputElement>('input[aria-label="PIN kód"]')
    expect(mezo, 'nem nyílt meg a PIN-panel').not.toBeNull()
    const ertekSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    await act(async () => {
      ertekSetter?.call(mezo, '1234')
      mezo?.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await act(async () => {
      container
        .querySelector('form')
        ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
  }

  async function kilep(): Promise<void> {
    await act(async () => {
      container
        .querySelector('[data-testid="kilep"]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await leul(2)
  }

  it('(a) kilépés után MÁS felhasználóként az előző adat nincs a képernyőn', async () => {
    await renderel(<KezdolapPage />)

    await belep(ADMIN.name)
    await leul()
    expect(szoveg(), 'az adminnak látnia kell a karbantartás-kártyát').toContain(JELOLO)
    expect(szoveg()).toContain('Agrati')
    expect(sseFolyamok.length, 'belépés után nyílik az SSE-folyam').toBe(1)

    const valtasElott = hivottUtak.length
    await kilep()
    await belep(NEZO.name)

    // A hiba EZEN a ponton mérhető: egyetlen renderrel a belépés után a
    // gyorsítótárból már ki lenne rajzolva az előző munkamenet adata.
    expect(szoveg(), 'az előző felhasználó adata a belépés pillanatában sem villanhat fel').not.toContain(
      JELOLO,
    )

    await leul()
    expect(szoveg(), 'a megtekintő nem láthatja az előző munkamenet gépadatát').not.toContain(JELOLO)
    expect(szoveg()).not.toContain('Agrati')

    // És nem is a kiszolgálótól kapta meg: a lekérdezés el sem indult
    // (`machines: none`) — tehát a képernyőn ILYEN adat sehonnan nem jöhet.
    const valtasUtan = hivottUtak.slice(valtasElott)
    expect(valtasUtan.some((p) => p.endsWith('/maintenance'))).toBe(false)
    expect(valtasUtan.some((p) => p.endsWith('/machines'))).toBe(false)
    // Az új szinteket viszont MEGKÉRDEZTE — nem a gyorsítótárból vette.
    expect(valtasUtan.some((p) => p.endsWith('/permissions/me'))).toBe(true)

    // Az előző munkamenet SSE-folyama sem élhet tovább: zárva, és új nyílt.
    expect(sseFolyamok[0]?.closed, 'az előző munkamenet SSE-folyamát zárni kell').toBe(true)
    expect(sseFolyamok.length, 'az új munkamenet saját folyamot nyit').toBe(2)
    expect(sseFolyamok[1]?.closed).toBe(false)
  })

  it('(b) az írás-gombok azonnal az ÚJ felhasználó szintjeit tükrözik', async () => {
    await renderel(<RendelesekPage />)

    await belep(ADMIN.name)
    await leul()
    expect(gombok(), 'az admin írhat, tehát van „Új rendelés"').toContain('Új rendelés')

    await kilep()
    await belep(NEZO.name)

    expect(
      gombok(),
      'a csak-olvasó megtekintőnek egy renderre sem villanhat fel az írás-gomb',
    ).not.toContain('Új rendelés')

    await leul()
    expect(gombok()).not.toContain('Új rendelés')
  })

  it('(c) EGY munkameneten belül a gyorsítótár változatlanul dolgozik', async () => {
    await renderel(<KezdolapPage />)
    await belep(ADMIN.name)
    await leul()

    const karbantartasKeresek = (): number =>
      hivottUtak.filter((p) => p.endsWith('/maintenance')).length
    expect(karbantartasKeresek()).toBe(1)

    // Elnavigálás és vissza — ugyanaz a munkamenet, a `staleTime` áll.
    await act(async () => {
      root.render(
        <AppRoot>
          <Kilepteto />
        </AppRoot>,
      )
    })
    await leul(2)
    await act(async () => {
      root.render(
        <AppRoot>
          <Kilepteto />
          <KezdolapPage />
        </AppRoot>,
      )
    })
    await leul(2)

    expect(
      karbantartasKeresek(),
      'oldalt elhagyva és visszatérve nem szabad újratölteni — a javítás nem kapcsolhatja ki a gyorsítótárat',
    ).toBe(1)
    expect(szoveg()).toContain(JELOLO)
  })
})
