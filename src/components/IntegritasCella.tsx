/**
 * Adatintegritás-cella — a `crudFactory` `_integrity` mezőjét jeleníti meg
 * (3. terv 6. feladat, spec 3.3 + 3.5).
 *
 * Ha egy rekord valamelyik `*_raw` oszlopa nem üres (az ETL nem tudta számmá
 * alakítani az eredeti értéket), a szerver a válaszba tesz egy `_integrity`
 * tömböt: `['weightPerPiece: nem szám ("3,5")']`. A hibás mező ÉRTÉKE `null`,
 * de a REKORD visszamegy — degradálás, nem elnyelés. Ez a `<td>` a saját
 * mezőjéhez tartozó üzenetet keresi meg ebben a tömbben, és ha talál, halvány
 * sárga hátteret (`--warn-soft` token) + natív `title`-tooltipet ad neki.
 *
 * Jövőbeli entitás-listaoldalak (Termékek, Rendelések stb.) ezzel a
 * cellával renderelik a `*_raw` párral rendelkező oszlopokat, a saját
 * `<td>`-jük helyett:
 *
 *   <IntegritasCella mezo="weightPerPiece" integritas={row._integrity}>
 *     {row.weightPerPiece ?? '—'}
 *   </IntegritasCella>
 */
import type { ReactElement, ReactNode, TdHTMLAttributes } from 'react'

/**
 * A `_integrity` a `crudFactory` VÁLASZ-only mezője — nem oszlop, ezért a
 * generált kontraktus-sémákban (`@produktivpro/contracts`) nincs benne.
 * Listaoldalak ezzel bővítik a sor-típust: `WithIntegrity<Product>`.
 */
export type WithIntegrity<T> = T & { _integrity?: string[] }

export interface IntegritasCellaProps extends TdHTMLAttributes<HTMLTableCellElement> {
  /** A mező TS-oldali neve (pl. `'weightPerPiece'`) — ezzel keres a `_integrity` tömbben. */
  mezo: string
  /** A rekord `_integrity` tömbje a szerver válaszából (ha nincs sérült oszlop, `undefined`). */
  integritas?: string[]
  children?: ReactNode
}

const TD = 'border-t border-border px-[14px] py-[10px] text-[var(--fs-sm)]'

export function IntegritasCella({
  mezo,
  integritas,
  className,
  children,
  ...rest
}: IntegritasCellaProps): ReactElement {
  const uzenet = integritas?.find((sor) => sor.startsWith(`${mezo}: `))
  const cls = [TD, uzenet ? 'bg-warn-soft' : '', className].filter(Boolean).join(' ')

  return (
    <td className={cls} title={uzenet} {...rest}>
      {children}
    </td>
  )
}
