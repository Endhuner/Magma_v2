/**
 * `/arajanlat` — Ajánlatok lista (12. terv 2. feladat, 69–73. döntés).
 *
 * A 66. döntés az AKKORI funkciót zárta ki (a ~25 mezős Quotation-PDF
 * nyilvántartás); ami itt megépül, az a tulajdonos által ténylegesen vezetett
 * „Csaba" kalkulációs munkalap — annak VAN használója. Az ajánlat-PDF és az
 * ajánlatszám-generátor továbbra sem épül (50. döntés).
 *
 * A lista két összege soronként a `calcQuoteSheet`-ből jön, a sor SAJÁT
 * FAGYASZTOTT fejével (`parseQuoteHead(q.calc)`) — már a listán is látszik,
 * hogy nem a mai árfolyammal számolunk (70. döntés).
 *
 * A jogosultság a MEGLÉVŐ `price-lists` mátrix-sor (73. döntés): az ajánlat a
 * vevői darabár, a lövésár és az árfolyam — ugyanaz a kereskedelmi know-how,
 * amit az árlista-sor véd. A szerver ugyanezt kényszeríti ki
 * (`permissionResource: 'price-lists'`).
 */
import { type ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Trash } from '@phosphor-icons/react'
import { calcQuoteSheet, parseQuoteHead } from '@produktivpro/contracts'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { BTN, TD, TH } from '@/components/tabla'
import { formatHuDateTime } from '@/lib/formatDate'
import { useCanWrite } from '@/lib/permissions'
import { useCreate, useList, useRemove } from '@/lib/queries'
import { sorokBol, type Ajanlat } from './ajanlatSeged'
import { beallitasBetolt, hu } from './kalkulatorSeged'

export function AjanlatokPage(): ReactElement {
  const navigate = useNavigate()
  const irhat = useCanWrite('price-lists')
  const { data, isLoading, error, refetch } = useList<Ajanlat>('quotes', { limit: 500 })
  const letrehoz = useCreate<Ajanlat>('quotes')
  const torol = useRemove('quotes')

  const items = data?.items ?? []

  /**
   * Új ajánlat: üres sorlistával, a fej az ESZKÖZ kalkulátor-beállításából
   * (52. döntés). Ez a `localStorage` EGYETLEN szerepe innentől — az új
   * ajánlat KEZDŐértéke; a mentéssel a fej befagy, és onnantól a rekordé.
   */
  function ujAjanlat(): void {
    const beallitas = beallitasBetolt()
    letrehoz.mutate(
      {
        customerName: '',
        items: [],
        calc: { ...beallitas, mpbEurPerKg: beallitas.defaultMpbEurPerKg },
      },
      { onSuccess: (sor) => void navigate(`/arajanlat/${sor.id}`) },
    )
  }

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex flex-wrap items-center gap-[10px]">
        <span className="text-[13px] text-fg-2">{data ? `${data.total} ajánlat` : ''}</span>
        <div className="flex-1" />
        {irhat && (
          <button type="button" onClick={ujAjanlat} disabled={letrehoz.isPending} className={BTN}>
            <Plus size={16} />
            Új ajánlat
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              <th className={TH}>Vevő</th>
              <th className={TH}>Hivatkozás</th>
              <th className={TH}>Dátum</th>
              <th className={`${TH} text-right`}>Tételsorok</th>
              <th className={`${TH} text-right`}>Éves árbevétel (€)</th>
              <th className={`${TH} text-right`}>Szerszámár össz (€)</th>
              <th className={TH}>Módosítva</th>
              {irhat && <th className={`${TH} text-right`}>Törlés</th>}
            </tr>
          </thead>
          <tbody>
            {isLoading || error || items.length === 0 ? (
              <TablaAllapotSor
                colSpan={irhat ? 8 : 7}
                isLoading={isLoading}
                error={error}
                uresSzoveg="Még nincs ajánlat. Az »Új ajánlat« gombbal indíthatsz egyet."
                refetch={refetch}
              />
            ) : (
              items.map((sor, i) => {
                const sorok = sorokBol(sor.items)
                // A sor SAJÁT fagyasztott fejével — nem a mai beállítással.
                const { totals } = calcQuoteSheet(parseQuoteHead(sor.calc), sorok)
                return (
                  <tr
                    key={sor.id}
                    onClick={() => void navigate(`/arajanlat/${sor.id}`)}
                    className={`cursor-pointer hover:bg-panel ${i % 2 === 1 ? 'bg-panel' : ''}`}
                  >
                    <td className={`${TD} font-medium`}>{sor.customerName || '—'}</td>
                    <td className={`${TD} text-fg-2`}>{sor.number || '—'}</td>
                    <td className={`${TD} num text-fg-2`}>{formatHuDateTime(sor.createdAt)}</td>
                    <td className={`${TD} num text-right`}>{sorok.length}</td>
                    <td className={`${TD} num text-right`}>{hu(totals.yearlyRevenueEur, 2)}</td>
                    {/* A TELJES szerszámköltség: a `toolPriceEur` a 10. kör óta CSAK a külön
                        tételes sorokat összegzi, így egy beépítéses ajánlaton 17 000 €
                        helyett 8500 €-t írt ki egy „össz" feliratú oszlopba. */}
                    <td className={`${TD} num text-right`}>{hu(totals.toolTotalEur, 2)}</td>
                    <td className={`${TD} num text-fg-2`}>{formatHuDateTime(sor.updatedAt)}</td>
                    {irhat && (
                      <td className={`${TD} text-right`}>
                        <button
                          type="button"
                          title="Lomtárba"
                          aria-label={`„${sor.customerName || sor.id}" ajánlat lomtárba`}
                          disabled={torol.isPending}
                          onClick={(e) => {
                            e.stopPropagation()
                            // A törlés a gyárból LOMTÁR: visszaállítható.
                            if (
                              window.confirm(
                                `Lomtárba kerül: „${sor.customerName || 'névtelen ajánlat'}". Visszaállítható a Beállítások → Lomtár alatt.`,
                              )
                            ) {
                              torol.mutate(sor.id)
                            }
                          }}
                          className="text-bad transition-colors hover:opacity-70 disabled:opacity-50"
                        >
                          <Trash size={17} />
                        </button>
                      </td>
                    )}
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
