/**
 * A `migration-report.md` gyűjtője, az élesítési kapu döntése és a
 * Markdown-renderelés.
 *
 * A kapu itt van, egy helyen és tesztelve: ha eltér egy darabszám vagy nem
 * üres egy párosítatlan lista, az ETL semmit nem ír.
 */
import type { DuplicateName, SourceFeature } from './inspect.js'

export type CountRow = {
  table: string
  /** Forrás-darabszám. */
  source: number
  /** Cél-darabszám (ami ténylegesen beírásra került). */
  target: number
  /** Elvárt cél-darabszám — alapesetben a forrás, összevont tábláknál más. */
  expected: number
  note?: string
}

export type UnmatchedCustomer = { table: string; id: string; value: string; reason: string }
export type UnmatchedProduct = {
  orderId: string
  customerName: string
  productName: string
  designation: string
  reason: string
}
export type UnconvertibleNumber = {
  table: string
  id: string
  column: string
  raw: string
  reason: string
}
export type SkippedTable = { table: string; rows: number; reason: string }
export type SkippedRow = { table: string; id: string; reason: string }

export type MigrationReport = {
  generatedAt: string
  appVersion: string
  sourceFile: string
  targetFile: string
  dryRun: boolean
  acceptRaw: boolean
  counts: CountRow[]
  missingFeatures: SourceFeature[]
  duplicateNames: (DuplicateName & { resolvedTo: string | null })[]
  unmatchedCustomers: UnmatchedCustomer[]
  unmatchedProducts: UnmatchedProduct[]
  unconvertibleNumbers: UnconvertibleNumber[]
  skippedTables: SkippedTable[]
  skippedRows: SkippedRow[]
  /** Séma-szintű bajok (hiányzó cél-oszlop, árva hivatkozás) — mindig kapu-hiba. */
  schemaIssues: string[]
  notes: string[]
}

export type Reporter = {
  report: MigrationReport
  count(row: CountRow): void
  unmatchedCustomer(row: UnmatchedCustomer): void
  unmatchedProduct(row: UnmatchedProduct): void
  unconvertible(row: UnconvertibleNumber): void
  skippedTable(row: SkippedTable): void
  skippedRow(row: SkippedRow): void
  schemaIssue(message: string): void
  note(message: string): void
}

export function createReporter(base: {
  appVersion: string
  sourceFile: string
  targetFile: string
  dryRun: boolean
  acceptRaw: boolean
}): Reporter {
  const report: MigrationReport = {
    generatedAt: new Date().toISOString(),
    appVersion: base.appVersion,
    sourceFile: base.sourceFile,
    targetFile: base.targetFile,
    dryRun: base.dryRun,
    acceptRaw: base.acceptRaw,
    counts: [],
    missingFeatures: [],
    duplicateNames: [],
    unmatchedCustomers: [],
    unmatchedProducts: [],
    unconvertibleNumbers: [],
    skippedTables: [],
    skippedRows: [],
    schemaIssues: [],
    notes: [],
  }
  // Az azonos szövegű megjegyzések és séma-panaszok táblánként 26-szor is
  // keletkeznének — egyszer soroljuk fel őket.
  const seenNotes = new Set<string>()
  const seenIssues = new Set<string>()
  return {
    report,
    count: (row) => void report.counts.push(row),
    unmatchedCustomer: (row) => void report.unmatchedCustomers.push(row),
    unmatchedProduct: (row) => void report.unmatchedProducts.push(row),
    unconvertible: (row) => void report.unconvertibleNumbers.push(row),
    skippedTable: (row) => void report.skippedTables.push(row),
    skippedRow: (row) => void report.skippedRows.push(row),
    schemaIssue: (message) => {
      if (seenIssues.has(message)) return
      seenIssues.add(message)
      report.schemaIssues.push(message)
    },
    note: (message) => {
      if (seenNotes.has(message)) return
      seenNotes.add(message)
      report.notes.push(message)
    },
  }
}

/**
 * Az élesítési kapu. Üres lista = mehet az írás.
 *
 * A hiányzó forrás-séma elemek (lemaradt másolat) SZÁNDÉKOSAN nem buknak:
 * azokat jelenteni kell, nem megakadályozni — az adat, ami ott van, migrálható.
 */
export function gateFailures(report: MigrationReport): string[] {
  const failures: string[] = []

  for (const row of report.counts) {
    if (row.target !== row.expected) {
      failures.push(
        `Darabszám-eltérés: ${row.table} — forrás ${row.source}, elvárt ${row.expected}, beírt ${row.target}.`,
      )
    }
  }
  for (const dup of report.duplicateNames) {
    if (dup.resolvedTo === null) {
      failures.push(
        `Duplikált vevőnév eldöntetlen: "${dup.name}" (${dup.ids.length} rekord). ` +
          `Add meg a --dontesek fájlban: { "duplicateCustomers": { "${dup.key}": "<megtartott id>" } }.`,
      )
    }
  }
  if (report.unmatchedCustomers.length > 0) {
    failures.push(`${report.unmatchedCustomers.length} párosítatlan vevőnév — a cél-oszlop NOT NULL.`)
  }
  if (report.unmatchedProducts.length > 0) {
    failures.push(`${report.unmatchedProducts.length} párosítatlan rendelés→termék — az orders.product_id NOT NULL.`)
  }
  if (report.unconvertibleNumbers.length > 0 && !report.acceptRaw) {
    failures.push(
      `${report.unconvertibleNumbers.length} konvertálhatatlan számérték. ` +
        `Javítsd őket a forrásban, vagy futtasd --nyers-elfogadasa kapcsolóval (az érték NULL lesz, a nyers szöveg a *_raw oszlopba kerül).`,
    )
  }
  for (const issue of report.schemaIssues) {
    failures.push(`Séma-hiba: ${issue}`)
  }
  return failures
}

const table = (header: string[], rows: string[][]): string => {
  if (rows.length === 0) return '_(nincs tétel)_\n'
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n') + '\n'
}

const esc = (value: unknown) => String(value ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ')

/** A `migration-report.md` tartalma. */
export function renderReport(report: MigrationReport): string {
  const failures = gateFailures(report)
  const out: string[] = []

  out.push('# ProduktívPro — v3 → v4 migrációs riport\n')
  out.push(
    [
      `**Készült:** ${report.generatedAt}`,
      `**ETL-verzió:** ${report.appVersion}`,
      `**Mód:** ${report.dryRun ? 'próbafuttatás (`--dry-run`) — semmi nem íródott ki' : 'éles futtatás'}`,
      `**Forrás:** \`${report.sourceFile}\` (csak olvasásra megnyitva)`,
      `**Cél:** \`${report.targetFile}\``,
    ].join('  \n'),
  )
  out.push('')

  out.push('## Élesítési kapu\n')
  if (failures.length === 0) {
    out.push('**MEHET** — a darabszámok egyeznek, a párosítatlan listák üresek.\n')
  } else {
    out.push('**ELUTASÍTVA** — az alábbiak miatt a szkript semmit nem írt ki:\n')
    for (const failure of failures) out.push(`- ${failure}`)
    out.push('')
  }

  out.push('## Darabszámok táblánként\n')
  out.push(
    table(
      ['Tábla', 'Forrás', 'Elvárt', 'Beírt', 'Állapot', 'Megjegyzés'],
      report.counts.map((row) => [
        `\`${row.table}\``,
        String(row.source),
        String(row.expected),
        String(row.target),
        row.target === row.expected ? 'egyezik' : '**ELTÉR**',
        esc(row.note ?? ''),
      ]),
    ),
  )

  out.push('\n## Lemaradt forrás-séma\n')
  out.push(
    report.missingFeatures.length === 0
      ? '_A forrás-másolat séma szerint naprakész._\n'
      : 'A másolat el van maradva; az alábbi elemek NINCSENEK benne, ezért nem is migrálhatók:\n\n' +
          table(
            ['Hiányzik', 'Migráció', 'Mire kellene'],
            report.missingFeatures.map((f) => [
              `\`${f.table}${f.column ? `.${f.column}` : ''}\` (${f.column ? 'oszlop' : 'tábla'})`,
              `\`${f.migration}\``,
              esc(f.reason),
            ]),
          ),
  )

  out.push('\n## Duplikált vevőnevek\n')
  out.push(
    table(
      ['Normalizált kulcs', 'Név', 'Azonosítók', 'Döntés'],
      report.duplicateNames.map((dup) => [
        `\`${dup.key}\``,
        esc(dup.name),
        dup.ids.map((id) => `\`${id}\``).join(', '),
        dup.resolvedTo ? `\`${dup.resolvedTo}\`` : '**eldöntetlen**',
      ]),
    ),
  )

  out.push('\n## Párosítatlan vevőnevek\n')
  out.push(
    table(
      ['Tábla', 'Rekord', 'Vevőnév', 'Ok'],
      report.unmatchedCustomers.map((row) => [`\`${row.table}\``, `\`${row.id}\``, esc(row.value), esc(row.reason)]),
    ),
  )

  out.push('\n## Párosítatlan rendelés → termék\n')
  out.push(
    table(
      ['Rendelés', 'Vevő', 'Terméknév', 'Megnevezés', 'Ok'],
      report.unmatchedProducts.map((row) => [
        `\`${row.orderId}\``,
        esc(row.customerName),
        esc(row.productName),
        esc(row.designation),
        esc(row.reason),
      ]),
    ),
  )

  out.push('\n## Konvertálhatatlan számértékek\n')
  out.push(
    'Konverziós sorrend: (1) egység-utótag levágása, (2) `,` → `.`, (3) parse.\n\n' +
      table(
        ['Tábla', 'Rekord', 'Mező', 'Nyers érték', 'Ok'],
        report.unconvertibleNumbers.map((row) => [
          `\`${row.table}\``,
          `\`${row.id}\``,
          `\`${row.column}\``,
          `\`${esc(row.raw)}\``,
          esc(row.reason),
        ]),
      ),
  )

  out.push('\n## Kihagyott táblák\n')
  out.push(
    table(
      ['Tábla', 'Sorok', 'Miért'],
      report.skippedTables.map((row) => [`\`${row.table}\``, String(row.rows), esc(row.reason)]),
    ),
  )

  out.push('\n## Kihagyott sorok\n')
  out.push(
    table(
      ['Tábla', 'Rekord', 'Miért'],
      report.skippedRows.map((row) => [`\`${row.table}\``, `\`${row.id}\``, esc(row.reason)]),
    ),
  )

  out.push('\n## Séma-panaszok\n')
  out.push(
    report.schemaIssues.length === 0
      ? '_Nincs._\n'
      : report.schemaIssues.map((issue) => `- ${issue}`).join('\n') + '\n',
  )

  out.push('\n## Megjegyzések\n')
  out.push(report.notes.length === 0 ? '_Nincs._\n' : report.notes.map((note) => `- ${note}`).join('\n') + '\n')

  return out.join('\n')
}
