// @vitest-environment jsdom
/**
 * A Frissítés lap GOMBJA a valódi kérésig mérve.
 *
 * Miért a valódi `fetch`-ig, és nem az `apiFetch` mockjáig: a lap első
 * változata `body: JSON.stringify({ commit })`-ot adott az `apiFetch`-nek. Az
 * a kész szöveget `content-type` fejléc NÉLKÜL küldi tovább, a szerver pedig
 * 400-zal dobja vissza („várt: object") — a gomb élesben némán nem csinált
 * volna semmit. Se a típusellenőrzés, se a végpont saját tesztje nem láthatta:
 * a hiba a kettő KÖZÖTT volt. Ezt csak a böngészős próba fogta meg; ez a teszt
 * azért van, hogy legközelebb ne csak ott derüljön ki.
 *
 * ponytail: nincs @testing-library (ld. `kezdolap.test.tsx`) — React 19 `act`
 * + `createRoot` ugyanezt adja.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from '@/lib/queryClient'
import { FrissitesPage } from './FrissitesPage'

declare global {
  // A `declare global` + `var` a globalThis-bővítés kötelező alakja.
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

const FUT = 'f7a8a0e' + '1'.repeat(33)
const UJ = 'a1b2c3d' + '2'.repeat(33)

const VAN_UJ = {
  allapot: 'keszen',
  ellenorizve: '2026-12-08T11:00:00Z',
  ag: 'v4-vaz',
  fut: { verzio: '4.49.0', commit: FUT },
  elerheto: { verzio: '4.50.0', commit: UJ },
  ujCommitok: [{ sha: 'a1b2c3d', uzenet: 'rendelés: bruttó = anyag + 20 kg "raklap"' }],
  naplo: '',
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

describe('FrissitesPage', () => {
  let container: HTMLDivElement
  let root: Root
  let postok: Array<{ fejlec: string | null; torzs: unknown }> = []

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    queryClient.clear()
    postok = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'POST') {
          postok.push({
            fejlec: new Headers(init.headers).get('content-type'),
            torzs: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : init.body,
          })
          return json({ kerve: UJ })
        }
        return json(VAN_UJ)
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

  async function renderel(): Promise<void> {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <FrissitesPage />
        </QueryClientProvider>,
      )
    })
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10))
      })
    }
  }

  it('megmutatja, mi fut, mi elérhető, és mely commitok kerülnek be', async () => {
    await renderel()
    const szoveg = (container.textContent ?? '').replace(/\s+/g, ' ')
    expect(szoveg).toContain('Most fut: 4.49.0')
    expect(szoveg).toContain('Elérhető: 4.50.0')
    expect(szoveg).toContain('rendelés: bruttó = anyag + 20 kg "raklap"')
  })

  it('a gomb JSON-ként, a TELJES SHA-val küldi a kérelmet', async () => {
    await renderel()
    const gomb = [...container.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Frissítés élesítése'),
    )
    expect(gomb).toBeDefined()
    expect(gomb?.disabled).toBe(false)

    await act(async () => {
      gomb?.click()
      await new Promise((r) => setTimeout(r, 20))
    })

    expect(postok).toEqual([{ fejlec: 'application/json', torzs: { commit: UJ } }])
  })
})
