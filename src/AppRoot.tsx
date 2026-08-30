/**
 * IDEIGLENES szolgáltató-fa — a `blocks/dizajn-shell/src/AppRoot.tsx` vázlatának
 * MEGKURTÍTOTT változata. A 3. feladat (11. döntés) ezt a fájlt a `frontend-api`
 * végleges változatára cseréli, ami az itt hiányzó rétegeket is hozza.
 *
 * Amit a vázlathoz képest KIHAGYTUNK, mert a hozzá tartozó modul még nem
 * létezik (a hozzá tartozó feladat sorszáma zárójelben):
 *   - `AuthProvider` / `AuthGate` (@/lib/auth, @/components/AuthGate) — 3. feladat
 *     (a `@/lib/auth` itt IS létezik már, de csak egy ideiglenes, statikus
 *     admin-felhasználót adó csonk — ld. a fájl saját fejlécét)
 *   - `QueryClientProvider` (@/lib/queryClient) — csak a 3. feladattól kezdve
 *     van bármi, amit lekérdezni kellene
 *
 * Ami ÚJ ebben a feladatban: a `BrowserRouter` — a route-fát (`AppShell` mint
 * elrendezés-route + a NAV útvonalai, `RequireRole`-lal védve) a `main.tsx`
 * adja, itt csak a keret.
 *
 * Ami MARADT, mert önmagában is helyes és a hiba-út (spec 2.2.6b) korai
 * bizonyítéka: az `ErrorBoundary` + `HibaKepernyo`, a `ThemeProvider`
 * (világos/sötét — külön hangolt, nem invertált) és a `<Toaster />`.
 *
 * 14. döntés: a `<Toaster />` kötelezően kap `data-testid="toaster"`-t —
 * ez az egyetlen teszthorgony, amit a 3. feladat majd a valódi hiba-út
 * smoke-tesztjéhez használ, ezért itt is megtartjuk.
 */
import { ThemeProvider, useTheme } from 'next-themes'
import type { ReactElement, ReactNode } from 'react'
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'
import { BrowserRouter } from 'react-router-dom'
import { Toaster } from 'sonner'

/**
 * Teljes képernyős hibahatár. Nem toaston múlik: ha a fa összeomlik, a
 * Toaster is vele omlik, tehát itt saját, önhordó felület kell.
 */
function HibaKepernyo({ error, resetErrorBoundary }: FallbackProps): ReactElement {
  const uzenet = error instanceof Error ? error.message : String(error)
  return (
    <div className="flex h-[100dvh] w-full items-center justify-center bg-bg p-6 text-fg">
      <div className="w-full max-w-[520px] rounded-[12px] border border-border bg-surface p-6 shadow-[var(--shadow-lg)]">
        <h1 className="font-serif text-[22px] font-semibold">Váratlan hiba történt</h1>
        <p className="mt-2 text-[14px] text-fg-2">
          A felület egy kezeletlen hibába futott. Az alábbi üzenet segít a hiba beazonosításában.
        </p>
        <pre className="num mt-4 max-h-[220px] overflow-auto rounded-[8px] border border-border bg-panel p-3 text-[12px] whitespace-pre-wrap">
          {uzenet}
        </pre>
        <button
          type="button"
          onClick={resetErrorBoundary}
          className="mt-5 h-[var(--btn)] rounded-[10px] border border-brand bg-brand px-5 font-medium text-brand-fg"
        >
          Újrapróbálom
        </button>
      </div>
    </div>
  )
}

/**
 * A toast-ok gyökere. A ThemeProvider ALATT kell lennie (a `useTheme` miatt).
 */
function AppToaster(): ReactElement {
  const { resolvedTheme } = useTheme()
  return (
    <Toaster
      data-testid="toaster"
      richColors
      closeButton
      position="top-right"
      theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
      toastOptions={{ style: { fontFamily: 'var(--font-sans)' } }}
    />
  )
}

export function AppRoot({ children }: { children: ReactNode }): ReactElement {
  return (
    <ErrorBoundary FallbackComponent={HibaKepernyo}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <BrowserRouter>{children}</BrowserRouter>
        <AppToaster />
      </ThemeProvider>
    </ErrorBoundary>
  )
}
