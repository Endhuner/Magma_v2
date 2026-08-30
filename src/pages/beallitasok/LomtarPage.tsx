/**
 * Lomtár — a puha törölt rekordok listája és kezelése.
 *
 * Vékony oldal: a `GET /api/v1/trash` (`apps/api/src/routes/trash.ts`) listáz,
 * a visszaállítás (`POST /trash/:id/restore`) és a végleges törlés
 * (`DELETE /trash/:id`) egy-egy egyszerű mutáció.
 *
 * A visszaállítás négy kimenetelét (siker / nincs már ilyen elem / ismeretlen
 * típus / az eredeti időközben újra létrejött) a szerver KÉSZ, teljes magyar
 * mondatként adja vissza a hibaborítékban — és a globális
 * `mutationCache.onError` (22./34. döntés, `@/lib/queryClient`) ezt MÁR
 * kiírja toastként. Itt szándékosan NINCS helyi hibaüzenet-térkép: az
 * második, könnyen szétcsúszó forrás volna ugyanarra a szövegre.
 */
import { useMutation, useQuery } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { ArrowCounterClockwise, Trash } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { apiFetch } from '@/lib/apiFetch'
import { formatHuDateTime } from '@/lib/formatDate'
import { keys } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'

/** A `GET /api/v1/trash` egy sora — a `trashService.ts` `TrashListItem`-je. */
interface TrashListItem {
  id: string
  entityType: string
  entityLabel: string
  entityId: string
  entityName: string
  deletedBy: string | null
  deletedByName: string
  deletedAt: string
}

const TH = 'h-[38px] px-[14px] text-left text-[12px] font-medium uppercase tracking-[0.05em] text-fg-2'
const TD = 'h-[var(--row)] border-t border-border px-[14px] text-[var(--fs-sm)]'

export function LomtarPage(): ReactElement {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: keys.list('trash'),
    queryFn: () => apiFetch<{ items: TrashListItem[]; total: number }>('/trash'),
  })

  const visszaallit = useMutation({
    mutationFn: (id: string) => apiFetch<TrashListItem>(`/trash/${id}/restore`, { method: 'POST' }),
    onSuccess: () => toast.success('Visszaállítva.'),
    // Hibaágon szándékosan nincs semmi — ld. fájl-fejléc.
    // `onSettled` (nem csak `onSuccess`): hibánál (pl. valaki más már
    // visszaállította/törölte) is újratöltjük a listát, hogy az elavult sor
    // ne maradjon ott — ugyanaz a minta, mint a `@/lib/queries` hookjaié.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.resource('trash') })
    },
  })

  const veglegesTorles = useMutation({
    mutationFn: (id: string) => apiFetch<void>(`/trash/${id}`, { method: 'DELETE' }),
    onSuccess: () => toast.success('Véglegesen törölve.'),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.resource('trash') })
    },
  })

  const items = data?.items ?? []

  return (
    <div className="flex flex-col gap-[14px]">
      <p className="text-[13px] text-fg-2">{data ? `${data.total} elem a lomtárban` : ''}</p>

      <div className="overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              <th className={TH}>Típus</th>
              <th className={TH}>Név</th>
              <th className={TH}>Ki törölte</th>
              <th className={TH}>Mikor</th>
              <th className={`${TH} text-right`}>Műveletek</th>
            </tr>
          </thead>
          <tbody>
            {isLoading || error || items.length === 0 ? (
              <TablaAllapotSor
                colSpan={5}
                isLoading={isLoading}
                error={error}
                uresSzoveg="A lomtár üres."
                refetch={refetch}
              />
            ) : (
              items.map((item, i) => (
                <tr key={item.id} className={i % 2 === 1 ? 'bg-panel' : undefined}>
                  <td className={TD}>{item.entityLabel}</td>
                  <td className={`${TD} font-medium`}>{item.entityName || '—'}</td>
                  <td className={`${TD} text-fg-2`}>{item.deletedByName || '—'}</td>
                  <td className={`${TD} num text-fg-2`}>{formatHuDateTime(item.deletedAt)}</td>
                  <td className={`${TD} text-right`}>
                    <div className="inline-flex items-center gap-[14px]">
                      <button
                        type="button"
                        title="Visszaállítás"
                        aria-label={`${item.entityLabel} „${item.entityName}" visszaállítása`}
                        disabled={visszaallit.isPending}
                        onClick={() => visszaallit.mutate(item.id)}
                        className="text-fg-2 transition-colors hover:text-fg disabled:opacity-50"
                      >
                        <ArrowCounterClockwise size={17} />
                      </button>
                      <button
                        type="button"
                        title="Végleges törlés"
                        aria-label={`${item.entityLabel} „${item.entityName}" végleges törlése`}
                        disabled={veglegesTorles.isPending}
                        onClick={() => {
                          // ponytail: natív `window.confirm` — ez az EGYETLEN
                          // megerősítést igénylő művelet a felületen, egy közös
                          // <dialog>-alapú komponens (ld. `UtkozesDialog`) neki
                          // önmagában nem térülne meg. Ha lesz második ilyen
                          // hely, akkor közös komponens.
                          const biztos = window.confirm(
                            `Biztosan véglegesen törlöd: „${item.entityName}"? Ez nem vonható vissza.`,
                          )
                          if (biztos) veglegesTorles.mutate(item.id)
                        }}
                        className="text-bad transition-colors hover:opacity-70 disabled:opacity-50"
                      >
                        <Trash size={17} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
