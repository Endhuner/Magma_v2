/**
 * Hibakártya — a React ErrorBoundary tartaléknézete.
 *
 * A v3.5.1-ben ez a komponens DEV-ben ÚJRADOBTA a hibát („a szülő UI majd
 * mutat egy jobb dialógust"), de ilyen dev-overlay ebben a projektben nincs —
 * fejlesztés közben ezért fehér képernyő lett minden render-hibából.
 *
 * A v4-ben a kártya MINDIG megjelenik, magyarul, hivatkozási azonosítóval,
 * és a hibát elküldi a szerver naplójába.
 */
import { useEffect, useState } from 'react'
import { newRequestId, reportClientError } from './lib/errorReporting'

export interface ErrorFallbackProps {
  error: Error
  /** A react-error-boundary adja; ha van, felajánljuk az újrapróbálást. */
  resetErrorBoundary?: () => void
}

export function ErrorFallback({ error, resetErrorBoundary }: ErrorFallbackProps) {
  // Az azonosítót azonnal képezzük, hogy a kártya első festésekor már látszódjon.
  const [requestId] = useState(newRequestId)
  const isDev = Boolean((import.meta as { env?: Record<string, unknown> }).env?.DEV)

  useEffect(() => {
    reportClientError({ error, source: 'react-error-boundary', requestId })
  }, [error, requestId])

  return (
    <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-lg border border-destructive/40 bg-card p-6 shadow-sm">
        <h1 className="text-lg font-semibold text-destructive">Váratlan hiba történt</h1>

        <p className="mt-2 text-sm text-muted-foreground">
          A művelet közben hiba lépett fel, ezért ez a képernyő nem tudott betöltődni. A hibát
          automatikusan naplóztuk. Ha jelented, mondd be a hivatkozási azonosítót.
        </p>

        <div className="mt-4 rounded-md border bg-muted/40 p-3">
          <div className="text-xs text-muted-foreground">Hivatkozási azonosító</div>
          <code className="select-all font-mono text-sm">{requestId.slice(0, 8)}</code>
        </div>

        {isDev && (
          <div className="mt-4">
            <div className="text-xs font-semibold text-muted-foreground">
              Fejlesztői részletek (csak DEV módban látszik)
            </div>
            <pre className="mt-1 max-h-48 overflow-auto rounded-md border bg-muted/40 p-3 text-xs whitespace-pre-wrap">
              {error.message}
              {error.stack ? `\n\n${error.stack}` : ''}
            </pre>
          </div>
        )}

        <div className="mt-6 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Újratöltés
          </button>

          {resetErrorBoundary && (
            <button
              type="button"
              onClick={resetErrorBoundary}
              className="rounded-md border px-4 py-2 text-sm font-medium hover:bg-muted"
            >
              Próbáld újra
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default ErrorFallback
