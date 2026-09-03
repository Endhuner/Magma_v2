/**
 * Űrlap-mező felirattal — a Vevők és a Termékek oldalsáv-paneljének közös
 * mezője.
 *
 * A két oldalon BETŰRE azonos másolat állt (`VevokPage`, `TermekekPage`); a
 * `tabla.ts` fegyelmét követve itt egy hely van belőle. Ami VALÓDI, szándékos
 * eltérés, az marad helyben: a `RendelesekPage` mezője `min-w-0`-t is visel (a
 * `number` inputok és a hosszú feliratok különben szétfeszítik a sort), és az
 * a saját, dokumentált változata — nem ennek a másolata.
 */
import type { ReactElement, ReactNode } from 'react'

export function Mezo({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <label className="flex flex-1 flex-col gap-[6px] text-[13px] font-medium text-fg-2">
      {label}
      {children}
    </label>
  )
}
