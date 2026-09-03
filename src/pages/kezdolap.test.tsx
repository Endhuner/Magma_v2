// @vitest-environment jsdom
/**
 * A KEZDŐLAP (`/`) mérése a VALÓDI oldalfán (11. terv 1. feladat).
 *
 * Miért a valódi fa: a kezdőlap NEM egy új összesítő végpont, hanem a meglévő
 * végpontok kliens-oldali összerakása — a hiba éppen abban tud lenni, hogy egy
 * kártya lekérdezése akkor is elindul/kirenderel, amikor a szerep nem látná az
 * adatot. Egy segédfüggvény-teszt ezt nem méri.
 *
 * Három állítás:
 *  (a) adminként MIND AZ ÖT kártya megjelenik, és a számok a mockolt
 *      válaszokból helyesek,
 *  (b) alapértelmezett megtekintőként (`machines: none`) a jog nélküli kártya
 *      NEM renderel — se hibaüzenet, se üres doboz: nincs ott,
 *  (c) üres adatnál értelmes üres állapot, nem „0" zuhatag és nem végtelen
 *      töltés; jog nélküli szerepnél barátságos üres oldal.
 *
 * ponytail: nincs @testing-library (ld. `AppRoot.test.tsx`, `irasGatak.test.tsx`) —
 * React 19 `act` + `createRoot` néhány sorban ugyanezt adja.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PermissionLevel, PermissionResource, RoleLevels } from '@produktivpro/contracts'
import { PERMISSION_RESOURCES, isoDate } from '@produktivpro/contracts'
import { AppRoot } from '@/AppRoot'
import { queryClient } from '@/lib/queryClient'
import { KezdolapPage } from './KezdolapPage'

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

/** Nap-eltolás a mai naptól, `YYYY-MM-DD` alakban. */
function nap(eltolas: number): string {
  const d = new Date()
  d.setDate(d.getDate() + eltolas)
  return isoDate(d)
}

const MA = nap(0)

// ---------------------------------------------------------------------------
// Mockolt szerver-válaszok — a számok ELLENŐRIZHETŐEK, nem kerekek véletlenül
// ---------------------------------------------------------------------------

const OVERVIEW = {
  orders: [],
  today: { shots: 1234, produced: 340, defects: 7, activeMachines: 2 },
}

/** Három mai műszak — a kártya „Műszak" számának forrása a `total`. */
const SHIFTS = { items: [], total: 3 }

/**
 * Négy aktív rendelés. Hátralékos (rendelt > szállított) HÁROM: r1, r2, r4 —
 * az r3 teljesen ki van szállítva, tehát nem hátralék. Az r2 Szünetel.
 */
const ORDERS = {
  items: [
    {
      id: 'r1',
      updatedAt: '2026-01-02T10:00:00.000Z',
      status: 'Gyártásban',
      requiredDate: nap(3),
      amountPc: 100,
      productName: 'Alkatrész A',
      customerNameSnapshot: 'Teszt Kft.',
      ownOrderNumber: 'SR-1',
      orderNumber: 'V-1',
    },
    {
      id: 'r2',
      updatedAt: '2026-01-02T10:00:00.000Z',
      status: 'Szünetel',
      requiredDate: nap(1),
      amountPc: 50,
      productName: 'Alkatrész B',
      customerNameSnapshot: 'Másik Kft.',
      ownOrderNumber: 'SR-2',
      orderNumber: 'V-2',
    },
    {
      id: 'r3',
      updatedAt: '2026-01-02T10:00:00.000Z',
      status: 'Kész',
      requiredDate: nap(2),
      amountPc: 20,
      productName: 'Alkatrész C',
      customerNameSnapshot: 'Harmadik Kft.',
      ownOrderNumber: 'SR-3',
      orderNumber: 'V-3',
    },
    {
      id: 'r4',
      updatedAt: '2026-01-02T10:00:00.000Z',
      status: 'Felvéve',
      requiredDate: nap(30),
      amountPc: 10,
      productName: 'Alkatrész D',
      customerNameSnapshot: 'Negyedik Kft.',
      ownOrderNumber: 'SR-4',
      orderNumber: 'V-4',
    },
  ],
  total: 4,
}

/** r3 teljesen szállítva (20/20), r1 részben (40/100), r2/r4 semennyi. */
const SHIPPED = { r1: 40, r3: 20 }

/** Két küszöb alatti tétel (i1, i3); az i2 a küszöb felett, az i4 alapanyag. */
const INVENTORY = {
  items: [
    {
      id: 'i1',
      updatedAt: '2026-01-02T10:00:00.000Z',
      itemType: 'termek',
      productName: 'Alkatrész A',
      quantity: 12,
      lowStockThreshold: 50,
    },
    {
      id: 'i2',
      updatedAt: '2026-01-02T10:00:00.000Z',
      itemType: 'termek',
      productName: 'Alkatrész B',
      quantity: 900,
      lowStockThreshold: 50,
    },
    {
      id: 'i3',
      updatedAt: '2026-01-02T10:00:00.000Z',
      itemType: 'termek',
      productName: 'Alkatrész C',
      quantity: 0,
      lowStockThreshold: 10,
    },
    {
      id: 'i4',
      updatedAt: '2026-01-02T10:00:00.000Z',
      itemType: 'alapanyag',
      productName: 'PA6 granulátum',
      quantity: 1,
      lowStockThreshold: 100,
    },
  ],
  total: 4,
}

/** Egy lejárt, egy 14 napon belüli, egy távoli — a kártya KETTŐT számol. */
const MAINTENANCE = {
  items: [
    {
      id: 'k1',
      updatedAt: '2026-01-02T10:00:00.000Z',
      machineId: 'g1',
      description: 'Olajcsere',
      nextDueAt: nap(-5),
    },
    {
      id: 'k2',
      updatedAt: '2026-01-02T10:00:00.000Z',
      machineId: 'g2',
      description: 'Szűrő',
      nextDueAt: nap(10),
    },
    {
      id: 'k3',
      updatedAt: '2026-01-02T10:00:00.000Z',
      machineId: 'g1',
      description: 'Nagyjavítás',
      nextDueAt: nap(200),
    },
  ],
  total: 3,
}

const MACHINES = {
  items: [
    { id: 'g1', updatedAt: '2026-01-02T10:00:00.000Z', name: 'ARB 500' },
    { id: 'g2', updatedAt: '2026-01-02T10:00:00.000Z', name: 'ENG 250' },
  ],
  total: 2,
}

/** Két e havi jegy (MA), egy tavalyi — a kártya KETTŐT mutat. */
const NOTES = {
  items: [
    {
      id: 'j1',
      updatedAt: '2026-01-02T10:00:00.000Z',
      type: 'delivery',
      sequenceNumber: 'SZL-1',
      customer: 'Teszt Kft.',
      fileName: 'a.pdf',
      issueDate: MA,
      createdAt: `${MA}T08:00:00.000Z`,
      customerSnapshotAt: '',
    },
    {
      id: 'j2',
      updatedAt: '2026-01-02T10:00:00.000Z',
      type: 'cmr',
      sequenceNumber: 'CMR-1',
      customer: 'Teszt Kft.',
      fileName: 'b.pdf',
      issueDate: MA,
      createdAt: `${MA}T09:00:00.000Z`,
      customerSnapshotAt: '',
    },
    {
      id: 'j3',
      updatedAt: '2026-01-02T10:00:00.000Z',
      type: 'delivery',
      sequenceNumber: 'SZL-0',
      customer: 'Régi Kft.',
      fileName: 'c.pdf',
      issueDate: '2020-03-01',
      createdAt: '2020-03-01T09:00:00.000Z',
      customerSnapshotAt: '',
    },
  ],
  total: 3,
}

const URES_OVERVIEW = {
  orders: [],
  today: { shots: 0, produced: 0, defects: 0, activeMachines: 0 },
}

/**
 * MŰSZAK NÉLKÜLI, DE SELEJTES nap. A selejt műszak nélkül is rögzíthető
 * (`POST /defects` nem kér `shiftId`-t), tehát ez valós napi állapot — ilyenkor
 * a selejt az EGYETLEN valós szám, amit a kártyának mutatnia kell.
 */
const CSAK_SELEJT = {
  orders: [],
  today: { shots: 0, produced: 0, defects: 4, activeMachines: 0 },
}

// ---------------------------------------------------------------------------

describe('kezdőlap — a meglévő végpontokból, kártyánként jogosultság-függően', () => {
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

  /** A megszólított útvonalak — a jogosulatlan kártya NEM is kérdezhet rá. */
  let hivottUtak: string[] = []

  async function renderel(levels: RoleLevels, ures = false, csakSelejt = false): Promise<void> {
    hivottUtak = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const href =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const { pathname } = new URL(href, 'http://localhost')
        hivottUtak.push(pathname)
        if (pathname.endsWith('/auth/me')) return json({ id: 'u1', name: 'Teszt', role: 'admin' })
        if (pathname.endsWith('/permissions/me')) return json({ role: 'admin', levels })
        if (pathname.endsWith('/production/overview')) {
          if (!ures) return json(OVERVIEW)
          return json(csakSelejt ? CSAK_SELEJT : URES_OVERVIEW)
        }
        if (pathname.endsWith('/shifts')) return json(ures ? { items: [], total: 0 } : SHIFTS)
        if (pathname.endsWith('/orders')) return json(ures ? { items: [], total: 0 } : ORDERS)
        if (pathname.endsWith('/delivery-notes/shipped-summary')) return json(ures ? {} : SHIPPED)
        if (pathname.endsWith('/delivery-notes')) return json(ures ? { items: [], total: 0 } : NOTES)
        if (pathname.endsWith('/inventory')) return json(ures ? { items: [], total: 0 } : INVENTORY)
        if (pathname.endsWith('/maintenance')) {
          return json(ures ? { items: [], total: 0 } : MAINTENANCE)
        }
        if (pathname.endsWith('/machines')) return json(ures ? { items: [], total: 0 } : MACHINES)
        return json({ items: [], total: 0 })
      }),
    )

    await act(async () => {
      root.render(
        <AppRoot>
          <KezdolapPage />
        </AppRoot>,
      )
    })
    // A `/auth/me` és a `/permissions/me` két külön mikro-kör, a kártyák
    // lekérdezései csak utána indulnak — hagyjuk leülni.
    for (let i = 0; i < 8; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20))
      })
    }
  }

  const kartya = (kulcs: string): HTMLElement | null =>
    container.querySelector<HTMLElement>(`[data-kartya="${kulcs}"]`)

  const szoveg = (kulcs: string): string => (kartya(kulcs)?.textContent ?? '').replace(/\s+/g, ' ')

  const TELJES = szintek({
    production: 'read',
    orders: 'read',
    inventory: 'read',
    machines: 'read',
    'delivery-notes': 'read',
  })

  it('(a) adminként mind az öt kártya megjelenik, a számok helyesek', async () => {
    await renderel(TELJES)

    for (const kulcs of ['gyartas', 'rendelesek', 'keszlet', 'karbantartas', 'szallitas']) {
      expect(kartya(kulcs), `hiányzik a(z) „${kulcs}" kártya`).not.toBeNull()
    }

    // Mai gyártás: 3 műszak / 1234 lövés / 340 darab / 7 selejt.
    const gyartas = szoveg('gyartas')
    expect(gyartas).toContain('3')
    expect(gyartas).toContain('1234')
    expect(gyartas).toContain('340')
    expect(gyartas).toContain('7')

    // Figyelmet igényel: 3 hátralékos rendelés, ebből 1 szünetel; a
    // legsürgősebb a holnapi határidejű r2.
    const rendelesek = szoveg('rendelesek')
    expect(rendelesek).toMatch(/3 hátralékos/)
    expect(rendelesek).toMatch(/1 szünetel/i)
    expect(rendelesek).toContain('Alkatrész B')
    // Az r3 teljesen kiszállított — nem tartozás, nem is szerepelhet.
    expect(rendelesek).not.toContain('Alkatrész C')

    // Alacsony készlet: két küszöb alatti TERMÉK-tétel (az alapanyag nem az).
    const keszlet = szoveg('keszlet')
    expect(keszlet).toMatch(/2 tétel/)
    expect(keszlet).toContain('Alkatrész A')
    expect(keszlet).not.toContain('PA6 granulátum')

    // Esedékes karbantartás: egy lejárt + egy 14 napon belüli = 2.
    const karbantartas = szoveg('karbantartas')
    expect(karbantartas).toMatch(/2 esedékes/i)
    expect(karbantartas).toContain('Olajcsere')
    expect(karbantartas).toContain('ARB 500')
    expect(karbantartas).not.toContain('Nagyjavítás')

    // Szállítás: két e havi jegy a háromból.
    expect(szoveg('szallitas')).toMatch(/2 jegy/)
  })

  it('(b) megtekintőként a jog nélküli kártyák NEM renderelnek', async () => {
    // Az alapértelmezett megtekintő: `machines: none` (58. döntés).
    await renderel(
      szintek({
        production: 'read',
        orders: 'read',
        inventory: 'read',
        machines: 'none',
        'delivery-notes': 'read',
      }),
    )

    expect(kartya('gyartas')).not.toBeNull()
    expect(kartya('karbantartas'), 'machines: none mellett nem lehet karbantartás-kártya').toBeNull()
    // Se hibaüzenet, se üres doboz: a kártya egyszerűen hiányzik.
    expect(container.textContent ?? '').not.toContain('Esedékes karbantartás')
    // És nem is kérdez rá a szerverre.
    expect(hivottUtak.some((p) => p.endsWith('/maintenance'))).toBe(false)
  })

  it('(c) üres adatnál értelmes üres állapot, nem „0" zuhatag és nem végtelen töltés', async () => {
    await renderel(TELJES, true)

    expect(container.textContent ?? '').not.toContain('Betöltés')
    expect(szoveg('gyartas')).toMatch(/nincs .*műszak/i)
    expect(szoveg('rendelesek')).toMatch(/nincs .*hátralék/i)
    expect(szoveg('keszlet')).toMatch(/küszöb/i)
    expect(szoveg('karbantartas')).toMatch(/nincs esedékes/i)
    expect(szoveg('szallitas')).toMatch(/nincs .*jegy/i)
  })

  /**
   * A kezdőlap-ellenőrzés kötelező javítása: a „Ma még nincs rögzített műszak."
   * üres állapot ELNYELTE a mai selejtet. A selejt műszak nélkül is rögzíthető,
   * tehát egy műszak nélküli, selejtes napon a kártya az egyetlen valós számot
   * hallgatta el.
   */
  it('(d) műszak nélküli, de SELEJTES nap: a selejt látszik, nem az üres állapot', async () => {
    await renderel(TELJES, true, true)

    const gyartas = szoveg('gyartas')
    expect(gyartas, 'a selejtes nap nem lehet „nincs rögzített műszak"').not.toMatch(
      /nincs .*műszak/i,
    )
    expect(gyartas).toContain('4')
  })

  it('(c2) egyetlen kártyához sincs jog → barátságos üres oldal, nem üres képernyő', async () => {
    await renderel(szintek({}))

    for (const kulcs of ['gyartas', 'rendelesek', 'keszlet', 'karbantartas', 'szallitas']) {
      expect(kartya(kulcs)).toBeNull()
    }
    expect(container.textContent ?? '').toMatch(/nincs megjeleníthető/i)
  })
})
