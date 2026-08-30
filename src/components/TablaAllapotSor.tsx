/**
 * Közös háromállapotú táblasor — töltés / hiba / üres lista.
 *
 * A `queryClient.ts` fejléce szerint a LEKÉRDEZÉS-hibák (nem a mutáció-hibák)
 * megjelenítése a lista-képernyők dolga — nincs rá globális toast. A három
 * admin-oldal (Lomtár, Mentett fájlok, Változásnapló) mindegyike ezt a sort
 * használja a saját kézzel írt "Betöltés…"/üres `<tr>`-je helyett, hogy egy
 * bukott lekérdezés ne ugyanazt az "üres" szöveget mutassa, mint egy tényleg
 * üres lista.
 */
import type { ReactElement } from 'react'
import { isApiError } from '@/lib/apiFetch'
import { hivatkozas } from '@/lib/errorToToast'

export interface TablaAllapotSorProps {
  /** A sor `colSpan`-ja — a táblázat oszlopszáma. */
  colSpan: number
  isLoading: boolean
  /** A `useQuery` `error` mezője. */
  error: unknown
  uresSzoveg: string
  refetch: () => unknown
}

const TD = 'border-t border-border px-[14px] py-[10px] text-[var(--fs-sm)]'

export function TablaAllapotSor({
  colSpan,
  isLoading,
  error,
  uresSzoveg,
  refetch,
}: TablaAllapotSorProps): ReactElement {
  if (isLoading) {
    return (
      <tr>
        <td colSpan={colSpan} className={`${TD} text-fg-2`}>
          Betöltés…
        </td>
      </tr>
    )
  }

  if (error) {
    const uzenet = isApiError(error) ? error.message : 'Váratlan hiba történt.'
    const hiv = isApiError(error) ? hivatkozas(error.requestId) : undefined
    return (
      <tr>
        <td colSpan={colSpan} className={`${TD} text-bad`}>
          {uzenet}
          {hiv ? ` (${hiv})` : ''}{' '}
          <button type="button" onClick={() => refetch()} className="font-medium underline">
            Újrapróbálom
          </button>
        </td>
      </tr>
    )
  }

  return (
    <tr>
      <td colSpan={colSpan} className={`${TD} text-fg-2`}>
        {uresSzoveg}
      </td>
    </tr>
  )
}
