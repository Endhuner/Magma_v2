/**
 * A kötelező verzióellenőrzés tesztjei.
 *
 * Amit véd (a futtatási terv „Konkurencia" hibaosztálya):
 *  - hiányzó verzió-fejléc → 428, NEM last-write-wins;
 *  - két egyidejű PATCH közül a második 409-et kap, és megkapja a szerver
 *    aktuális rekordját is (ebből rajzolja a kliens a diff-dialógust).
 */
import { describe, expect, it, vi, type Mock } from 'vitest'
import type { FastifyRequest } from 'fastify'
import {
  assertVersionMatches,
  currentVersionOf,
  readVersionHeader,
  VERSION_HEADER,
} from './concurrency.js'

/** A teszt-kérés: csak az kell belőle, amit az ellenőrzés tényleg használ. */
function keres(version?: string): FastifyRequest {
  const headers: Record<string, string> = {}
  if (version !== undefined) headers[VERSION_HEADER] = version
  return {
    headers,
    url: '/api/v1/orders/o-1',
    method: 'PATCH',
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  } as unknown as FastifyRequest
}

/** A teszt-kérés napló-mockja, típushelyesen. */
function naploInfo(req: FastifyRequest): Mock {
  return req.log.info as unknown as Mock
}

const V1 = '2026-08-29T07:12:33.123Z'
const V2 = '2026-08-29T07:12:34.456Z'

describe('readVersionHeader', () => {
  it('hiányzó fejléc esetén 428-at dob (nem enged last-write-wins-t)', () => {
    expect.assertions(3)
    try {
      readVersionHeader(keres())
    } catch (err) {
      const e = err as { code: string; statusCode: number; message: string }
      expect(e.code).toBe('PRECONDITION_REQUIRED')
      expect(e.statusCode).toBe(428)
      expect(e.message).toContain(VERSION_HEADER)
    }
  })

  it('üres fejléc ugyanúgy 428', () => {
    expect(() => readVersionHeader(keres('   '))).toThrowError(
      expect.objectContaining({ statusCode: 428 }),
    )
  })

  it('másodperc-pontosságú HTTP-dátumot NEM fogad el (néma adatvesztés volna)', () => {
    expect(() => readVersionHeader(keres('Sat, 29 Aug 2026 07:12:33 GMT'))).toThrowError(
      expect.objectContaining({ statusCode: 428 }),
    )
  })

  it('ISO-8601 UTC időbélyeget elfogad', () => {
    expect(readVersionHeader(keres(V1))).toBe(V1)
    expect(readVersionHeader(keres(` ${V1} `))).toBe(V1)
  })
})

describe('currentVersionOf', () => {
  it('updatedAt nélküli rekordra 500-as belső hibát dob', () => {
    expect(() => currentVersionOf({ id: 'o-1' })).toThrowError(
      expect.objectContaining({ statusCode: 500 }),
    )
  })
})

describe('assertVersionMatches', () => {
  it('egyező verzióval átenged', () => {
    expect(() => assertVersionMatches(keres(V1), { id: 'o-1', updatedAt: V1 })).not.toThrow()
  })

  it('két egyidejű PATCH közül a második 409-et kap a szerver verziójával', () => {
    expect.assertions(5)

    // Mindkét gép UGYANAZT a rekordot töltötte le (V1), és mindkettő V1-re
    // hivatkozik a fejlécében.
    const elso = keres(V1)
    const masodik = keres(V1)

    let szerverRekord: Record<string, unknown> = { id: 'o-1', updatedAt: V1, mennyiseg: 10 }

    // Az első mentés átmegy, és felviszi a verziót V2-re.
    expect(() => assertVersionMatches(elso, szerverRekord)).not.toThrow()
    szerverRekord = { id: 'o-1', updatedAt: V2, mennyiseg: 25 }

    // A második ugyanarról a V1-ről indulna — ez az elveszett módosítás esete.
    try {
      assertVersionMatches(masodik, szerverRekord)
    } catch (err) {
      const e = err as { code: string; statusCode: number; current: unknown }
      expect(e.code).toBe('CONFLICT')
      expect(e.statusCode).toBe(409)
      // A kliens ebből rajzolja a két verzió különbségét mutató dialógust.
      expect(e.current).toEqual(szerverRekord)
    }

    // A 409 INFO szinten naplózódik: sok ütközés munkaszervezési jel.
    expect(naploInfo(masodik)).toHaveBeenCalledTimes(1)
  })

  it('ütközéskor a kliensnek a REDAKTÁLT nézet megy ki, nem a nyers sor', () => {
    expect.assertions(1)
    const nyers = { id: 'u-1', updatedAt: V2, pinHash: 'titok' }
    const nezet = { id: 'u-1', updatedAt: V2 }
    try {
      assertVersionMatches(keres(V1), nyers, nezet)
    } catch (err) {
      expect((err as { current: unknown }).current).toEqual(nezet)
    }
  })
})
