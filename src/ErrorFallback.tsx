/**
 * Hibakártya — a React ErrorBoundary tartaléknézete.
 *
 * A v3.5.1-ben ez a komponens DEV-ben ÚJRADOBTA a hibát („a szülő UI majd
 * mutat egy jobb dialógust"), de ilyen dev-overlay ebben a projektben nincs —
 * fejlesztés közben ezért fehér képernyő lett minden render-hibából.
 *
 * A v4-ben a kártya MINDIG megjelenik (DEV-ben is), magyarul, hivatkozási
 * azonosítóval, és a hibát elküldi a szerver naplójába. Nem toaston múlik:
 * ha a fa összeomlik, a Toaster is vele omlik, ezért önhordó felület.
 */
import { useEffect, useState, type ReactElement } from 'react'
import { hivatkozas } from '@/lib/errorToToast'
import { newRequestId, reportClientError } from '@/lib/errorReporting'
import { IS_DEV } from '@/lib/config'

export interface ErrorFallbackProps {
  error: unknown
  /** A react-error-boundary adja; ha van, felajánljuk az újrapróbálást. */
  resetErrorBoundary?: () => void
}

export function ErrorFallback({ error, resetErrorBoundary }: ErrorFallbackProps): ReactElement {
  // Az azonosítót azonnal képezzük, hogy a kártya első festésekor már látszódjon.
  const [requestId] = useState(newRequestId)

  useEffect(() => {
    reportClientError({ error, source: 'react-error-boundary', requestId })
  }, [error, requestId])

  const uzenet = error instanceof Error ? error.message : String(error)
  const stack = error instanceof Error ? error.stack : undefined

  return (
    <div className="flex min-h-[100dvh] w-full items-center justify-center bg-bg p-6 text-fg">
      <div className="w-full max-w-[520px] rounded-[12px] border border-border bg-surface p-6 shadow-[var(--shadow-lg)]">
        <h1 className="font-serif text-[22px] font-semibold">Váratlan hiba történt</h1>
        <p className="mt-2 text-[14px] text-fg-2">
          A művelet közben hiba lépett fel, ezért ez a képernyő nem tudott betöltődni. A hibát
          automatikusan naplóztuk — ha jelented, mondd be a hivatkozási azonosítót.
        </p>

        <p className="num mt-4 rounded-[8px] border border-border bg-panel p-3 text-[13px]">
          {hivatkozas(requestId)}
        </p>

        {IS_DEV && (
          <pre className="num mt-4 max-h-[220px] overflow-auto rounded-[8px] border border-border bg-panel p-3 text-[12px] whitespace-pre-wrap">
            {uzenet}
            {stack ? `\n\n${stack}` : ''}
          </pre>
        )}

        <div className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-[var(--btn)] rounded-[10px] border border-brand bg-brand px-5 font-medium text-brand-fg"
          >
            Újratöltés
          </button>
          {resetErrorBoundary && (
            <button
              type="button"
              onClick={resetErrorBoundary}
              className="h-[var(--btn)] rounded-[10px] border border-border bg-surface px-5 font-medium"
            >
              Újrapróbálom
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
