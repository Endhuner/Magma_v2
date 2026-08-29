/**
 * Az SSE-kiadó tesztjei.
 *
 * A megerősített v3.5.1-hiba: a kiadó az AUDIT-entitás nevét küldte
 * (`deliveryNote`), a kliens viszont a resource nevére (`delivery-notes`)
 * iratkozott fel — ezért a szállítólevél-lista NEM frissült, a sablonlisták
 * viszont MINDEN rendelés-mentésnél újratöltődtek. Itt egyetlen névtér van, és
 * a rossz alakú név nem megy át némán.
 */
import { describe, expect, it, vi } from 'vitest'
import { broadcast, formatSseFrame, subscribe, subscriberCount } from './sseBroadcaster.js'

describe('broadcast', () => {
  it('az esemény típusa a resource neve (nem az audit-entitásé)', () => {
    const kapott = vi.fn()
    const leiratkozas = subscribe(kapott)

    const esemeny = broadcast('delivery-notes', 'create', 'sz-1')

    expect(esemeny.type).toBe('delivery-notes')
    expect(esemeny.action).toBe('create')
    expect(esemeny.id).toBe('sz-1')
    expect(kapott).toHaveBeenCalledWith(esemeny)

    leiratkozas()
  })

  it('az audit-entitás nevét (camelCase) elutasítja', () => {
    // Ez a sor a v3-hiba: `broadcast(auditEntity, ...)`. Fejlesztéskor
    // azonnal kibukik, nem hónapokkal később, hiányzó frissítésként.
    expect(() => broadcast('deliveryNote', 'update', 'sz-1')).toThrow(TypeError)
    expect(() => broadcast('', 'update', 'sz-1')).toThrow(TypeError)
    expect(() => broadcast('Orders', 'update', 'o-1')).toThrow(TypeError)
  })

  it('leiratkozás után nem kap többet', () => {
    const kapott = vi.fn()
    const leiratkozas = subscribe(kapott)
    const elotte = subscriberCount()

    leiratkozas()
    expect(subscriberCount()).toBe(elotte - 1)

    broadcast('orders', 'delete', 'o-9')
    expect(kapott).not.toHaveBeenCalled()
  })
})

describe('formatSseFrame', () => {
  it('nincs `event:` sor — minden esemény az alapértelmezett típusban megy', () => {
    const keret = formatSseFrame({
      type: 'orders',
      action: 'update',
      id: 'o-1',
      ts: '2026-08-29T07:12:33.123Z',
    })

    expect(keret).toBe(
      'data: {"type":"orders","action":"update","id":"o-1","ts":"2026-08-29T07:12:33.123Z"}\n\n',
    )
    expect(keret).not.toContain('event:')
    // A dupla sortörés zárja a keretet — enélkül a böngésző nem továbbítja.
    expect(keret.endsWith('\n\n')).toBe(true)
  })
})
