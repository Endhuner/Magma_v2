/**
 * A `packages/contracts` generátora.
 *
 * Használat:
 *   npm run contracts          # újraírja a generált fájlt
 *   npm run contracts:check    # csak ellenőriz (CI-kapu)
 *
 * SZABÁLY: a generált fájlt kézzel nem szerkesztjük. A `--check` a buildben és a
 * CI-ban is fut; ha a fájl és a séma eltér, a build hibával áll meg.
 *
 * A kimenet determinisztikus (a CONTRACT_NAMES deklarációs sorrendje szerint),
 * ezért a szöveges összehasonlítás elég — nem kell AST-diff.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getTableName, is } from 'drizzle-orm'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'
import * as schema from '../apps/api/src/db/schema.js'

const here = path.dirname(fileURLToPath(import.meta.url))

/** A generált fájl helye a repóban. */
export const OUTPUT_FILE = path.resolve(here, '../packages/contracts/src/generated/schema.ts')

// RELATÍV útvonal a '@produktivpro/api' csomagnév helyett — SZÁNDÉKOS (ld.
// packages/contracts/src/index.ts fejléce): az apps/api csomagnak nincs
// package.json main/exports mezője, tehát ez mindig a nyers .ts forrást
// töltené be — de egy csomagnév-alapú (nem relatív) specifikátor '.ts'
// kiterjesztéssel a `tsc` EMIT lépését töri (TS2877: csak relatív útvonalnál
// tudja a fordítás '.js'-re írni). Relatív útvonallal ez nem probléma: a
// `rewriteRelativeImportExtensions` (tsconfig.base.json) fordításkor '.js'-re
// írja, dev-ben és a fordított kiszolgálásnál pedig a nyers .ts-t tölti be
// közvetlenül a fájlrendszerből, csomag-feloldás nélkül.
const HEADER = `// GENERÁLT FÁJL — NE SZERKESZD KÉZZEL.
// Forrás: apps/api/src/db/schema.ts
// Újragenerálás: npm run contracts
// A CI diffeli ezt a fájlt; eltérés = build-hiba.

import { createInsertSchema, createSelectSchema } from 'drizzle-zod'
import type { z } from 'zod'
import * as schema from '../../../../apps/api/src/db/schema.ts'
`

function lowerFirst(value: string): string {
  return value.charAt(0).toLowerCase() + value.slice(1)
}

/** Az összes exportált Drizzle-tábla, export-név szerint. */
function exportedTables(): Map<string, SQLiteTable> {
  const found = new Map<string, SQLiteTable>()
  for (const [exportName, value] of Object.entries(schema)) {
    if (is(value, SQLiteTable)) found.set(exportName, value)
  }
  return found
}

/** A generált fájl teljes tartalma. Tiszta függvény — a teszt ezt hívja. */
export function renderContracts(): string {
  const tables = exportedTables()
  const names = schema.CONTRACT_NAMES as Record<string, string>

  const missing = [...tables.keys()].filter((t) => !(t in names))
  if (missing.length > 0) {
    throw new Error(
      `Hiányzó CONTRACT_NAMES bejegyzés a következő táblákhoz: ${missing.join(', ')} — ` +
        'vedd fel őket az apps/api/src/db/schema.ts CONTRACT_NAMES térképébe'
    )
  }
  const unknown = Object.keys(names).filter((n) => !tables.has(n))
  if (unknown.length > 0) {
    throw new Error(
      `A CONTRACT_NAMES olyan nevekre hivatkozik, amik nem exportált táblák: ${unknown.join(', ')}`
    )
  }

  let out = HEADER
  for (const [exportName, contractName] of Object.entries(names)) {
    const table = tables.get(exportName)!
    const camel = lowerFirst(contractName)
    out +=
      `\n/** \`${getTableName(table)}\` — ${contractName} */\n` +
      `export const ${camel}SelectSchema = createSelectSchema(schema.${exportName})\n` +
      `export const ${camel}InsertSchema = createInsertSchema(schema.${exportName})\n` +
      `export type ${contractName} = z.infer<typeof ${camel}SelectSchema>\n` +
      `export type ${contractName}Insert = z.infer<typeof ${camel}InsertSchema>\n`
  }
  return out
}

function main(): void {
  const rendered = renderContracts()
  const checkOnly = process.argv.includes('--check')

  let current: string | null = null
  try {
    current = readFileSync(OUTPUT_FILE, 'utf-8')
  } catch {
    // ponytail: szándékos — a hiányzó fájl az első generálás normál esete.
  }

  if (checkOnly) {
    if (current === rendered) {
      process.stdout.write('[contracts] a generált csomag naprakész\n')
      return
    }
    process.stderr.write(
      '[contracts] a generált csomag ELTÉR a sémától — futtasd: npm run contracts\n'
    )
    process.exitCode = 1
    return
  }

  if (current === rendered) {
    process.stdout.write('[contracts] nincs változás\n')
    return
  }
  mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true })
  writeFileSync(OUTPUT_FILE, rendered, 'utf-8')
  process.stdout.write(`[contracts] újragenerálva: ${OUTPUT_FILE}\n`)
}

// Csak közvetlen futtatáskor dolgozunk — importálva (teszt) nem.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
