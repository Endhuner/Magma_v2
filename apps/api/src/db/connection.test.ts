import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pino, { type Logger } from 'pino'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DatabaseFileError,
  closeDatabase,
  getSqlite,
  openDatabase,
  registerGracefulShutdown,
} from './connection.js'

let root: string
const lines: string[] = []

/** pino, ami a kiírt sorokat memóriába gyűjti — így a naplót is állíthatjuk. */
function captureLogger(): Logger {
  return pino(
    { level: 'info' },
    {
      write(chunk: string) {
        lines.push(chunk)
      },
    }
  )
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'pp-conn-'))
  lines.length = 0
})

afterEach(() => {
  closeDatabase()
  rmSync(root, { recursive: true, force: true })
})

describe('openDatabase', () => {
  it('új adatbázisnál jelzi, hogy ÚJ, üres fájl jön létre', () => {
    const result = openDatabase(path.join(root, 'uj.sqlite'), captureLogger())

    expect(result.created).toBe(true)
    expect(lines.join('')).toContain('ÚJ, üres adatbázis jön létre')
  })

  it('a kötött sorrendű pragmákat beállítja', () => {
    const { sqlite } = openDatabase(path.join(root, 'p.sqlite'), captureLogger())

    expect(String(sqlite.pragma('journal_mode', { simple: true })).toLowerCase()).toBe('wal')
    expect(Number(sqlite.pragma('synchronous', { simple: true }))).toBe(1) // NORMAL
    expect(Number(sqlite.pragma('foreign_keys', { simple: true }))).toBe(1)
    expect(Number(sqlite.pragma('busy_timeout', { simple: true }))).toBe(5000)
  })

  it('nem SQLite fájlnál fail-fast, nem néma új adatbázis', () => {
    const file = path.join(root, 'nem-db.sqlite')
    writeFileSync(file, 'ez egy szövegfájl, nem adatbázis — véletlenül rossz DATABASE_FILE')

    expect(() => openDatabase(file, captureLogger())).toThrow(DatabaseFileError)
  })

  it('a 0 bájtos fájlt új adatbázisnak tekinti', () => {
    const file = path.join(root, 'ures.sqlite')
    writeFileSync(file, '')

    expect(openDatabase(file, captureLogger()).created).toBe(true)
  })

  it('a bootstrap előtti lekérdezés érthető hibát ad, nem undefined-ot', () => {
    expect(() => getSqlite()).toThrow(/nincs megnyitva/)
  })

  it('másik útvonal megnyitása nyitott kapcsolat mellett hibát ad', () => {
    openDatabase(path.join(root, 'egy.sqlite'), captureLogger())

    expect(() => openDatabase(path.join(root, 'ketto.sqlite'), captureLogger())).toThrow(
      DatabaseFileError
    )
  })
})

describe('registerGracefulShutdown', () => {
  it('SIGTERM-re lezárja az adatbázist, lefuttatja az onShutdown-t, majd exit(0)', async () => {
    openDatabase(path.join(root, 'shutdown.sqlite'), captureLogger())
    const onShutdown = vi.fn()
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const unregister = registerGracefulShutdown(captureLogger(), onShutdown)

    process.emit('SIGTERM')
    // A kezelő egy Promise-láncban zár le — egy mikrotaszk-kör kell, hogy lefusson.
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))

    expect(onShutdown).toHaveBeenCalledTimes(1)
    expect(exitSpy).toHaveBeenCalledWith(0)
    expect(() => getSqlite()).toThrow(/nincs megnyitva/)

    unregister()
    exitSpy.mockRestore()
  })

  it('a leiratkozás után a jel már nem indít leállást', async () => {
    openDatabase(path.join(root, 'shutdown2.sqlite'), captureLogger())
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const unregister = registerGracefulShutdown(captureLogger())
    unregister()

    process.emit('SIGTERM')
    await new Promise((resolve) => setImmediate(resolve))

    expect(exitSpy).not.toHaveBeenCalled()
    exitSpy.mockRestore()
  })
})
