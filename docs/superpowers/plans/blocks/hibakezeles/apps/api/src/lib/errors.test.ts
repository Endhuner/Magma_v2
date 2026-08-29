import { describe, expect, it } from 'vitest'
import {
  AppError,
  ConflictError,
  RateLimitError,
  STATUS_BY_CODE,
  ValidationError,
  classifySqliteError,
  isZodLike,
  toEnvelope,
  withBusyRetry,
  zodIssuesToFields,
} from './errors.js'

/** A better-sqlite3 hibáinak utánzása: `code` + nyers `message`. */
function sqliteError(code: string, message: string): Error & { code: string } {
  const e = new Error(message) as Error & { code: string }
  e.code = code
  return e
}

describe('hibaboríték', () => {
  it('csak a négy engedett mezőt tartalmazza', () => {
    const err = new ValidationError('Érvénytelen kérés.', {
      fields: { amountPc: 'pozitív egész szükséges' },
      context: { titok: 'ez soha nem mehet ki' },
    })

    const envelope = toEnvelope(err, 'req-1')

    expect(envelope).toEqual({
      error: {
        code: 'VALIDATION',
        message: 'Érvénytelen kérés.',
        fields: { amountPc: 'pozitív egész szükséges' },
        requestId: 'req-1',
      },
    })
    expect(JSON.stringify(envelope)).not.toContain('titok')
  })

  it('a retryAfterSec csak akkor kerül bele, ha van', () => {
    expect(toEnvelope(new RateLimitError('Sok kérés.', { retryAfterSec: 12 }), 'r').error.retryAfterSec).toBe(12)
    expect(toEnvelope(new ConflictError(), 'r').error.retryAfterSec).toBeUndefined()
  })

  it('minden kódhoz a saját státusz tartozik', () => {
    expect(new AppError('FORBIDDEN', 'nem szabad').statusCode).toBe(403)
    expect(new AppError('PRECONDITION', 'kell fejléc').statusCode).toBe(428)
    expect(STATUS_BY_CODE.UNAVAILABLE).toBe(503)
  })
})

describe('Zod → fields', () => {
  it('a hiányzó mezőből magyar üzenet lesz, az útvonal pontokkal', () => {
    const issues = [
      { path: ['amountPc'], code: 'invalid_type', received: 'undefined', expected: 'number', message: 'Required' },
      { path: ['customer', 'email'], code: 'invalid_string', message: 'Invalid email' },
    ]
    expect(isZodLike({ issues })).toBe(true)
    expect(zodIssuesToFields(issues)).toEqual({
      amountPc: 'Kötelező mező',
      'customer.email': 'Érvénytelen formátum',
    })
  })
})

describe('SQLite osztályozás', () => {
  it('UNIQUE ütközés → 409, a nyers üzenet nélkül', () => {
    const err = classifySqliteError(
      sqliteError('SQLITE_CONSTRAINT_UNIQUE', 'UNIQUE constraint failed: products.drawing_no'),
    )
    expect(err?.statusCode).toBe(409)
    expect(err?.code).toBe('CONFLICT')
    expect(err?.fields).toEqual({ drawingNo: 'Ez az érték már foglalt' })

    const envelope = JSON.stringify(toEnvelope(err as AppError, 'r'))
    expect(envelope).not.toContain('UNIQUE constraint failed')
    expect(envelope).not.toContain('products.drawing_no')
  })

  it('NOT NULL → 400 kötelező mezővel', () => {
    const err = classifySqliteError(
      sqliteError('SQLITE_CONSTRAINT_NOTNULL', 'NOT NULL constraint failed: orders.customer_id'),
    )
    expect(err?.statusCode).toBe(400)
    expect(err?.fields).toEqual({ customerId: 'Kötelező mező' })
  })

  it('FOREIGN KEY → 409', () => {
    const err = classifySqliteError(sqliteError('SQLITE_CONSTRAINT_FOREIGNKEY', 'FOREIGN KEY constraint failed'))
    expect(err?.statusCode).toBe(409)
  })

  it('SQLITE_BUSY → 503 retryAfterSec-kel', () => {
    const err = classifySqliteError(sqliteError('SQLITE_BUSY', 'database is locked'))
    expect(err?.statusCode).toBe(503)
    expect(err?.retryAfterSec).toBe(1)
  })

  it('nem SQLite hibára null-t ad', () => {
    expect(classifySqliteError(new Error('sima hiba'))).toBeNull()
  })
})

describe('withBusyRetry', () => {
  it('a harmadik próbálkozásra sikerül', () => {
    let calls = 0
    const result = withBusyRetry(() => {
      calls += 1
      if (calls < 3) throw sqliteError('SQLITE_BUSY', 'database is locked')
      return 'kész'
    }, [1, 1, 1])
    expect(result).toBe('kész')
    expect(calls).toBe(3)
  })

  it('kifogyott próbálkozás után továbbdobja a hibát', () => {
    expect(() =>
      withBusyRetry(() => {
        throw sqliteError('SQLITE_BUSY', 'database is locked')
      }, [1]),
    ).toThrowError(/database is locked/)
  })

  it('nem-busy hibát azonnal továbbdob', () => {
    let calls = 0
    expect(() =>
      withBusyRetry(() => {
        calls += 1
        throw sqliteError('SQLITE_CONSTRAINT_UNIQUE', 'UNIQUE constraint failed: t.c')
      }, [1, 1, 1]),
    ).toThrow()
    expect(calls).toBe(1)
  })
})
