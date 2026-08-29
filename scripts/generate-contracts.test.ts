import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OUTPUT_FILE, renderContracts } from './generate-contracts.js'

describe('packages/contracts generálás', () => {
  it('a becheckelt generált fájl megegyezik a sémából generálttal', () => {
    expect(readFileSync(OUTPUT_FILE, 'utf-8')).toBe(renderContracts())
  })

  it('minden táblához kiad select- és insert-sémát', () => {
    const rendered = renderContracts()

    expect(rendered).toContain('export const attendancePunchSelectSchema')
    expect(rendered).toContain('export const attendancePunchInsertSchema')
    expect(rendered).toContain('export type AttendancePunch =')
  })
})
