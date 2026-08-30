/**
 * Mentett fájlok — a `GET /api/v1/backup/list` listája, „Mentés most" gomb és
 * letöltés.
 *
 * A `consecutiveFailures` NEM a `/backup/list` válaszában van (az csak
 * fájl-metaadat: méret, időpont) — az ÜTEMEZETT mentés egészsége a
 * `GET /api/v1/ready` `checks.backupDir` blokkjában él
 * (`apps/api/src/routes/health.ts`, 36. döntés). Innen jön a piros sáv.
 *
 * A `/ready` szándékosan NEM `apiFetch`-en megy: degradált állapotban 503-at
 * ad, de a törzse NEM a szokásos `{error:{code,message,...}}` boríték, hanem
 * a `checks` objektum — pont az, amire itt szükség van. Az `apiFetch` minden
 * nem-2xx válasznál eldobná ezt a törzset.
 */
import { useMutation, useQuery } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { DownloadSimple, FloppyDisk, Warning } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { apiFetch } from '@/lib/apiFetch'
import { apiUrl } from '@/lib/config'
import { formatHuDateTime } from '@/lib/formatDate'
import { keys } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'

type BackupLabel = 'auto' | 'kezi' | 'migracio-elott'

interface BackupInfo {
  filename: string
  label: BackupLabel
  sizeBytes: number
  createdAt: string
}

interface BackupListResponse {
  items: BackupInfo[]
  total: number
  nextRunAt: string | null
}

interface ReadyResponse {
  checks: {
    backupDir: {
      consecutiveFailures: number
      lastBackup: string | null
    }
  }
}

const LABEL_TEXT: Record<BackupLabel, string> = {
  auto: 'Automatikus',
  kezi: 'Kézi',
  'migracio-elott': 'Migráció előtt',
}

/** Bájt → olvasható méret. ponytail: nincs könyvtár, négy ág elég. */
function formatMeret(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(1)} MB`
  return `${(mb / 1024).toFixed(1)} GB`
}

async function fetchReady(): Promise<ReadyResponse> {
  const res = await fetch(apiUrl('/ready'), { credentials: 'include', cache: 'no-store' })
  return (await res.json()) as ReadyResponse
}

const BACKUP_LIST_KEY = keys.list('backup')
const TH = 'h-[38px] px-[14px] text-left text-[12px] font-medium uppercase tracking-[0.05em] text-fg-2'
const TD = 'h-[var(--row)] border-t border-border px-[14px] text-[var(--fs-sm)]'

export function MentettPage(): ReactElement {
  const { data: ready } = useQuery({ queryKey: ['ready'], queryFn: fetchReady })
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: BACKUP_LIST_KEY,
    queryFn: () => apiFetch<BackupListResponse>('/backup/list'),
  })

  const mentesMost = useMutation({
    mutationFn: () => apiFetch<BackupInfo>('/backup/run', { method: 'POST' }),
    onSuccess: () => {
      toast.success('Mentés kész.')
      void queryClient.invalidateQueries({ queryKey: BACKUP_LIST_KEY })
    },
  })

  // Fail-open: alak-eltérésnél (pl. a `/ready` hálózati hibát ad, vagy a
  // teszt-környezet más törzset küld) a `?.`-lánc degradál `undefined`-re, a
  // sáv egyszerűen eltűnik — nem render-crash. Ez rendben van: a VALÓS
  // kapcsolatvesztést a `ConnectionBanner` már lefedi, ez a sáv csak az
  // ÜTEMEZETT mentés egészségét jelzi.
  const failures = ready?.checks?.backupDir?.consecutiveFailures ?? 0
  const items = data?.items ?? []

  return (
    <div className="flex flex-col gap-[14px]">
      {failures >= 2 && (
        <div
          role="alert"
          className="flex items-center gap-[8px] rounded-[var(--radius)] bg-bad px-[14px] py-[10px] text-[13px] font-medium text-white"
        >
          <Warning size={17} />
          {failures} egymást követő ütemezett mentés sikertelen volt. Utolsó sikeres mentés:{' '}
          {formatHuDateTime(ready?.checks?.backupDir?.lastBackup)}.
        </div>
      )}

      <div className="flex items-center justify-between">
        <p className="text-[13px] text-fg-2">
          {data ? `${data.total} mentés` : ''}
          {data?.nextRunAt ? ` · következő automatikus mentés: ${formatHuDateTime(data.nextRunAt)}` : ''}
        </p>
        <button
          type="button"
          onClick={() => mentesMost.mutate()}
          disabled={mentesMost.isPending}
          className="inline-flex h-[var(--btn)] items-center gap-[8px] rounded-[10px] border border-brand bg-brand px-[15px] text-[14px] font-medium text-brand-fg disabled:opacity-50"
        >
          <FloppyDisk size={16} />
          {mentesMost.isPending ? 'Mentés folyamatban…' : 'Mentés most'}
        </button>
      </div>

      <div className="overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              <th className={TH}>Fájlnév</th>
              <th className={TH}>Fajta</th>
              <th className={`${TH} text-right`}>Méret</th>
              <th className={TH}>Létrehozva</th>
              <th className={`${TH} text-right`}>Letöltés</th>
            </tr>
          </thead>
          <tbody>
            {isLoading || error || items.length === 0 ? (
              <TablaAllapotSor
                colSpan={5}
                isLoading={isLoading}
                error={error}
                uresSzoveg="Még nincs mentés."
                refetch={refetch}
              />
            ) : (
              items.map((item, i) => (
                <tr key={item.filename} className={i % 2 === 1 ? 'bg-panel' : undefined}>
                  <td className={`${TD} num`}>{item.filename}</td>
                  <td className={`${TD} text-fg-2`}>{LABEL_TEXT[item.label]}</td>
                  <td className={`${TD} num text-right`}>{formatMeret(item.sizeBytes)}</td>
                  <td className={`${TD} num text-fg-2`}>{formatHuDateTime(item.createdAt)}</td>
                  <td className={`${TD} text-right`}>
                    <a
                      href={apiUrl(`/backup/download/${encodeURIComponent(item.filename)}`)}
                      download={item.filename}
                      title="Letöltés"
                      aria-label={`${item.filename} letöltése`}
                      className="inline-flex text-fg-2 transition-colors hover:text-fg"
                    >
                      <DownloadSimple size={17} />
                    </a>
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
