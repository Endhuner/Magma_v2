/**
 * Ütközés-dialógus — a 409 látható formája.
 *
 * A v3.5.1 a 409-et NÉMA reloaddal kezelte: a felhasználó szerkesztése nyom
 * nélkül visszaállt, üzenet nélkül. Itt modális ablak nyílik, ami mezőnként
 * mutatja, mit akart menteni a felhasználó és mi áll most a szerveren, és a
 * döntés az övé.
 *
 * Natív `<dialog>` elem: fókuszcsapda, Esc-kezelés és háttér-elsötétítés
 * könyvtár nélkül. A `showModal()` a böngésző dolga — nincs mit karbantartani.
 */
import { useEffect, useRef, type ReactElement } from 'react'
import { displayValue, fieldLabelFor } from '@produktivpro/contracts'
import { useUtkozes, zarUtkozes, type Elteres } from '@/lib/queries'

function ElteresSor({
  elteres,
  resource,
}: {
  elteres: Elteres
  resource: string
}): ReactElement {
  return (
    <tr className="border-t border-border align-top">
      <th scope="row" className="py-2 pr-3 text-left font-medium">
        {/* Magyar mezőfelirat a KÖZÖS szótárból (`contracts/fieldLabels`) — a
            Változásnapló ugyanezt a nevet írja ki ugyanerre a mezőre. */}
        {fieldLabelFor(resource, elteres.mezo)}
      </th>
      <td className="py-2 pr-3 break-all">{displayValue(elteres.sajat)}</td>
      <td className="py-2 break-all">{displayValue(elteres.szerver)}</td>
    </tr>
  )
}

export function UtkozesDialog(): ReactElement | null {
  const utkozes = useUtkozes()
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (utkozes && !dialog.open) dialog.showModal()
    if (!utkozes && dialog.open) dialog.close()
  }, [utkozes])

  if (!utkozes) return null

  return (
    <dialog
      ref={ref}
      data-testid="utkozes-dialog"
      aria-labelledby="utkozes-cim"
      onCancel={(e) => {
        // Esc: ne tűnjön el nyomtalanul a döntés — a szerver verziója marad.
        e.preventDefault()
        utkozes.elvetes()
      }}
      onClose={zarUtkozes}
      className="max-w-[640px] rounded-[12px] border border-border bg-surface p-0 text-fg shadow-[var(--shadow-lg)] backdrop:bg-black/50"
    >
      <div className="p-6">
        <h2 id="utkozes-cim" className="font-serif text-[20px] font-semibold">
          Valaki más időközben módosította
        </h2>
        <p className="mt-2 text-[14px] text-fg-2">
          A mentés nem történt meg. Az alábbi mezőkben tér el a te verziód a szerverétől — döntsd
          el, melyik maradjon.
        </p>
        {utkozes.egyebek > 0 && (
          <p className="mt-2 text-[13px] text-fg-2">
            Rajtuk kívül {utkozes.egyebek} további mező is megváltozott közben a szerveren — azokhoz
            nem nyúltál, a döntésed nem érinti őket.
          </p>
        )}

        <div className="mt-4 max-h-[320px] overflow-auto rounded-[8px] border border-border bg-panel">
          <table className="num w-full text-[13px]">
            <caption className="sr-only">Eltérések a saját és a szerver-verzió között</caption>
            <thead>
              <tr className="bg-surface">
                <th scope="col" className="p-2 text-left font-medium">
                  Mező
                </th>
                <th scope="col" className="p-2 text-left font-medium">
                  A te verziód
                </th>
                <th scope="col" className="p-2 text-left font-medium">
                  A szerveren
                </th>
              </tr>
            </thead>
            <tbody className="px-2">
              {utkozes.elteresek.length === 0 ? (
                <tr>
                  <td colSpan={3} className="p-3 text-fg-2">
                    A mezők tartalma azonos — csak a rekord verziója változott időközben.
                  </td>
                </tr>
              ) : (
                utkozes.elteresek.map((elteres) => (
                  <ElteresSor key={elteres.mezo} elteres={elteres} resource={utkozes.resource} />
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-5 flex flex-wrap justify-end gap-3">
          <button
            type="button"
            onClick={utkozes.elvetes}
            className="h-[var(--btn)] rounded-[10px] border border-border bg-surface px-4 font-medium"
          >
            A szerver verziója maradjon
          </button>
          <button
            type="button"
            onClick={utkozes.ujraKuldes}
            className="h-[var(--btn)] rounded-[10px] border border-brand bg-brand px-4 font-medium text-brand-fg"
          >
            Az én módosításom nyerjen
          </button>
        </div>
      </div>
    </dialog>
  )
}
