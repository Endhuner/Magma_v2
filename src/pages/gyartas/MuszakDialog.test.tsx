// @vitest-environment jsdom
/**
 * A MŰSZAKRÖGZÍTŐ KÉT BEVITELI MÓDJA.
 *
 * MIÉRT EZ A TESZT: a v4 eredetileg a kezdő ÉS a vég számlálóállást is
 * kötelezőnek kérte. A valódi v3-adaton mérve (2026-10-29) a 121 műszak közül
 * 14-ben a kezdő 0 volt, és a „vég" mezőbe a MŰSZAK LÖVÉSSZÁMA került — a 14
 * közül 13 a rendelés ELSŐ műszaka volt, vagyis amikor még nincs mihez képest
 * különbséget számolni. Ez tehát nem elírás, hanem munkafolyamat (összeg-mód),
 * és a dialógus most támogatja. A támogatásnak ÁRA van: 0-s kezdő mellett a
 * gép abszolút állását beírni néma, hatalmas hibát adna — ezért van rá
 * figyelmeztetés, és ezért mérjük itt mind a kettőt.
 *
 * A NAP MEZŐ is itt mérjük. A tulajdonos jelezte, hogy a rögzítés nem a mai
 * napra áll. A kiváltó ok a HÍVÓ oldalon volt (`GyartasPage.tsx`: a gomb a
 * legrégebbi hiányzó műszakot töltötte elő) — az ott van javítva. Ez a két
 * mérés a dialógus SAJÁT felét szögezi le: előtöltés nélkül MA, előtöltéssel
 * pedig pontosan a kért nap, hogy a pótlás se csússzon el.
 *
 * ponytail: nincs @testing-library (ld. `kezdolap.test.tsx`) — React 19 `act`
 * + `createRoot` ugyanezt adja néhány sorban.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isoDate, type ShiftPeriod } from '@produktivpro/contracts'
import { queryClient } from '@/lib/queryClient'
import { MuszakDialog, type MuszakDialogProps } from './MuszakDialog'

const RENDELES = {
  id: 'o1',
  orderNumber: 'M-2026-014',
  productName: 'Fedél',
  nestCount: 8,
  lastMachineIdForProduct: null,
}

/** A két számláló-mező, beírási sorrendben: [kezdő, vég]. */
function szamlalok(container: HTMLElement): HTMLInputElement[] {
  return Array.from(container.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]'))
}

/**
 * Beírás a React változáskövetőjén KERESZTÜL. A sima `input.value = …` nem jó:
 * a React a saját értéknyilvántartása miatt nem veszi észre a változást, és az
 * onChange nem fut le. Ugyanez a minta, mint a `KeresoValaszto.test.tsx`-ben.
 */
const ERTEK_SETTER = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
async function beir(input: HTMLInputElement, ertek: string): Promise<void> {
  await act(async () => {
    ERTEK_SETTER?.call(input, ertek)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('műszakrögzítő dialógus', () => {
  let container: HTMLDivElement
  let root: Root
  let kuldott: Record<string, unknown> | null

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    queryClient.clear()
    kuldott = null
    // A jsdom nem implementálja a scrollIntoView-t, a dialógus pedig a vég-mező
    // fókuszára meghívja (hogy a mentés-gomb a látótérbe kerüljön). Böngészőben
    // működik; itt pótoljuk, különben a fókusz-teszt kezeletlen hibát dob.
    if (typeof Element.prototype.scrollIntoView !== 'function') {
      Element.prototype.scrollIntoView = () => {}
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        kuldott = init?.body != null ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
        return new Response(
          JSON.stringify({
            shift: { id: 's1', producedQuantity: 13600, shotsCount: 1700 },
            rollover: null,
            producedTotal: 13600,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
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

  async function renderel(
    muszakok: MuszakDialogProps['muszakok'],
    elotoltes: MuszakDialogProps['elotoltes'] = null,
  ): Promise<void> {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MuszakDialog
            open
            onClose={() => {}}
            rendeles={RENDELES}
            muszakok={muszakok}
            gepek={[]}
            elotoltes={elotoltes}
            onSaved={() => {}}
          />
        </QueryClientProvider>,
      )
    })
  }

  /** A „Nap" mező. Egyetlen `type="date"` van a dialógusban. */
  function napMezo(): HTMLInputElement | null {
    return container.querySelector<HTMLInputElement>('input[type="date"]')
  }

  it('előtöltés NÉLKÜL a Nap a MAI dátum — akkor is, ha a rendelésnek régi műszakjai vannak', async () => {
    await renderel([
      { date: '2026-07-14', shift: 'de' as ShiftPeriod, endShotsAbsolute: 11000 },
      { date: '2026-07-15', shift: 'du' as ShiftPeriod, endShotsAbsolute: 12125 },
    ])
    // A MÉRÉS LÉNYEGE: a dialógus a saját óráját kérdezi, nem a lista
    // legutolsó/legrégebbi napját veszi át.
    expect(napMezo()?.value).toBe(isoDate(new Date()))
  })

  it('ELŐTÖLTÉSSEL pontosan a kért napra áll — a pótlás nem csúszhat el', async () => {
    await renderel([{ date: '2026-07-15', shift: 'du' as ShiftPeriod, endShotsAbsolute: 12125 }], {
      date: '2026-07-16',
      shift: 'de' as ShiftPeriod,
    })
    expect(napMezo()?.value).toBe('2026-07-16')
  })

  it('ELSŐ műszaknál a kezdő 0, és a dialógus kiírja, hogy a vég az összeg', async () => {
    await renderel([])
    const [kezdo] = szamlalok(container)
    expect(kezdo?.value).toBe('0')
    // A v3-ban ez a mező üresen maradt volna a v4-ben, és a mentés elutasít.
    expect(container.querySelector('[data-teszt="osszeg-mod"]')).not.toBeNull()
  })

  it('ha VAN előző műszak vég-állása, az a kezdő, és nincs összeg-mód jelzés', async () => {
    await renderel([{ date: '2026-07-15', shift: 'du' as ShiftPeriod, endShotsAbsolute: 12125 }])
    const [kezdo] = szamlalok(container)
    expect(kezdo?.value).toBe('12125')
    expect(container.querySelector('[data-teszt="osszeg-mod"]')).toBeNull()
  })

  it('összeg-módban a mentés ÁTMEGY, és a lövésszám maga a beírt szám', async () => {
    await renderel([])
    const [, veg] = szamlalok(container)
    expect(veg).toBeDefined()
    await beir(veg!, '1700')

    const form = container.querySelector('form')
    expect(form).not.toBeNull()
    await act(async () => {
      form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    // A szerver a `max(0, endShots - startShots)`-ból számol: 1700 - 0 = 1700.
    expect(kuldott).toMatchObject({ orderId: 'o1', startShots: 0, endShots: 1700 })
  })

  it('nyitáskor a VÉG mezőben van a fókusz, KIJELÖLT javaslattal (mint a v3-ban)', async () => {
    await renderel([{ date: '2026-07-15', shift: 'du' as ShiftPeriod, endShotsAbsolute: 12125 }])
    // A fókuszt egy 60 ms-os időzítő adja: előbb a vég-javaslatnak be kell
    // kerülnie, különben egy üres mezőt jelölnénk ki.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 90))
    })
    const [, veg] = szamlalok(container)
    expect(document.activeElement).toBe(veg)
    // A javaslat ki van JELÖLVE: elég ráírni a leolvasott számot. Kijelölés
    // nélkül a számjegyek a javaslat végére kerülnének — néma nagyságrendi hiba.
    expect(veg?.value).toBe(String(12125 + 1440))
    expect(veg?.selectionStart).toBe(0)
    expect(veg?.selectionEnd).toBe(veg?.value.length)
  })

  it('0-s kezdő mellett a gyanúsan nagy vég-érték FIGYELMEZTET (a v3-ban nem volt ilyen)', async () => {
    await renderel([])
    const [, veg] = szamlalok(container)
    // 12 125 lövés egy műszakra: ez a tipikus elírás — a gép ABSZOLÚT állása
    // 0-s kezdő mellett. Három műszaknyi (3 × 1440 = 4320) a határ.
    await beir(veg!, '12125')
    const box = container.querySelector('[data-teszt="osszeg-mod"]')
    expect(box?.textContent).toContain('gyanúsan sok')

    // És a határ alatt NINCS pánik: egy valódi műszak-érték nem figyelmeztet.
    await beir(veg!, '1700')
    expect(container.querySelector('[data-teszt="osszeg-mod"]')?.textContent).not.toContain('gyanúsan sok')
  })
})
