// @vitest-environment jsdom
/**
 * ponytail: nincs @testing-library (ld. `TablaAllapotSor.test.tsx` indoklása)
 * — `react-dom/client` + `act` néhány sorban ugyanezt adja.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { IntegritasCella } from './IntegritasCella'

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

describe('IntegritasCella', () => {
  let container: HTMLTableRowElement
  let root: Root

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('tr')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    globalThis.IS_REACT_ACT_ENVIRONMENT = false
  })

  it('sérült mezőnél sárga hátteret és a hozzá tartozó üzenetet mutatja tooltipként', async () => {
    await act(async () => {
      root.render(
        <IntegritasCella
          mezo="weightPerPiece"
          integritas={['weightPerPiece: nem szám ("3,5")']}
        >
          —
        </IntegritasCella>,
      )
    })

    const td = container.querySelector('td')
    expect(td?.className).toContain('bg-warn-soft')
    expect(td?.title).toBe('weightPerPiece: nem szám ("3,5")')
  })

  it('ép mezőnél nincs sárga háttér és nincs tooltip', async () => {
    await act(async () => {
      root.render(
        <IntegritasCella mezo="weightPerPiece" integritas={undefined}>
          3.5
        </IntegritasCella>,
      )
    })

    const td = container.querySelector('td')
    expect(td?.className).not.toContain('bg-warn-soft')
    expect(td?.title).toBe('')
  })

  it('csak a SAJÁT mezőjére reagál — másik mező hibája nem fest sárgára', async () => {
    await act(async () => {
      root.render(
        <IntegritasCella mezo="weightPerPiece" integritas={['nestCount: nem szám ("négy")']}>
          3.5
        </IntegritasCella>,
      )
    })

    const td = container.querySelector('td')
    expect(td?.className).not.toContain('bg-warn-soft')
    expect(td?.title).toBe('')
  })
})
