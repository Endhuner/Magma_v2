import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { allocateSequence, formatSequence } from './sequenceService.js'

const DDL = `
  CREATE TABLE document_sequences (
    kind TEXT PRIMARY KEY,
    next INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  );
`

let root: string
let file: string

function open(): Database.Database {
  const conn = new Database(file)
  conn.pragma('journal_mode = WAL')
  conn.pragma('busy_timeout = 5000')
  return conn
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'pp-seq-'))
  file = path.join(root, 'teszt.sqlite')
  const setup = open()
  setup.exec(DDL)
  setup.close()
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('formatSequence', () => {
  it('négy számjegyre tölt, előtaggal', () => {
    expect(formatSequence('delivery', 1)).toBe('SZL0001')
    expect(formatSequence('cmr', 42)).toBe('CMR0042')
  })

  it('nem csonkol a tízezredik jegynél', () => {
    expect(formatSequence('delivery', 10_000)).toBe('SZL10000')
  })
})

describe('allocateSequence', () => {
  it('1-től indul és egyesével lép, fajtánként külön', () => {
    const conn = open()
    expect(allocateSequence('delivery', conn)).toBe('SZL0001')
    expect(allocateSequence('delivery', conn)).toBe('SZL0002')
    expect(allocateSequence('cmr', conn)).toBe('CMR0001')
    expect(allocateSequence('delivery', conn)).toBe('SZL0003')
    conn.close()
  })

  /**
   * A v3.5.1 hibája: a kliens a maximumból számolt, két gép egyidejű exportja
   * ugyanazt a számot adta. Itt KÉT külön kapcsolat (= két folyamat) foglal
   * váltakozva ugyanabból a fájlból — egyetlen szám sem ismétlődhet.
   */
  it('két párhuzamos foglaló nem ad azonos számot', () => {
    const a = open()
    const b = open()
    const kiosztott: string[] = []

    for (let i = 0; i < 50; i++) {
      kiosztott.push(allocateSequence('delivery', a))
      kiosztott.push(allocateSequence('delivery', b))
    }

    a.close()
    b.close()

    expect(new Set(kiosztott).size).toBe(100)
    expect(kiosztott[0]).toBe('SZL0001')
    expect(kiosztott[99]).toBe('SZL0100')
  })

  it('a hívó tranzakciójának visszagörgetésekor a sorszám sem használódik el', () => {
    const conn = open()
    expect(allocateSequence('delivery', conn)).toBe('SZL0001')

    const tx = conn.transaction(() => {
      allocateSequence('delivery', conn)
      throw new Error('a fő művelet elbukott')
    })
    expect(() => tx.immediate()).toThrow('a fő művelet elbukott')

    expect(allocateSequence('delivery', conn)).toBe('SZL0002')
    conn.close()
  })
})
