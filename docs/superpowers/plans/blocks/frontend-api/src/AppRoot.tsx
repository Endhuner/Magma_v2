import { QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider, useTheme } from 'next-themes'
import type { ReactElement, ReactNode } from 'react'
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'
import { BrowserRouter } from 'react-router-dom'
import { Toaster } from 'sonner'
import { AuthGate } from '@/components/AuthGate'
import { ConnectionBanner } from '@/components/ConnectionBanner'
import { DevBypassBanner } from '@/components/DevBypassBanner'
import { AuthProvider } from '@/lib/auth'
import { queryClient } from '@/lib/queryClient'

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
 * A toast-ok gyökere.
 *
 * KÖTELEZŐ, hogy ez ténylegesen kirenderelődjön. A v3.5.1-ben 298 `toast.*`
 * hívás mellett a `Toaster` egyetlen fájlban sem szerepelt a saját
 * definícióján kívül — ezért a felhasználó SEMMILYEN visszajelzést nem
 * látott, se sikert, se hibát. Az `AppRoot.test.tsx` pontosan ezt védi.
 *
 * A `data-testid="toaster"` NEM díszítés: a kötelező smoke-teszt horgonya
 * (döntések 14.). Ne töröld, és ne írd át.
 *
 * A ThemeProvider ALATT kell lennie (a `useTheme` miatt), de az auth-kapun
 * KÍVÜL, hogy a bejelentkező képernyő hibaüzenetei is látszódjanak.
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

/**
 * A két állandó rendszer-sáv: fejlesztői auth-megkerülés és kapcsolatvesztés.
 *
 * Fixen a képernyő tetején, az auth-kapun KÍVÜL — a belépőképernyőn is
 * látszania kell, hogy „nincs kapcsolat" és nem „rossz a PIN". Mindkét sáv
 * `null`-t ad, amikor nincs mondanivalója, tehát alap esetben semmit nem takar.
 */
function RendszerSavok(): ReactElement {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-50 [&>*]:pointer-events-auto">
      <DevBypassBanner />
      <ConnectionBanner />
    </div>
  )
}

/**
 * Az alkalmazás szolgáltató-fája.
 *
 * Külön fájlban a `main.tsx`-től, hogy a smoke-teszt a VALÓDI fát tudja
 * renderelni — egy tesztben újraépített másolat semmit nem védene.
 */
export function AppRoot({ children }: { children: ReactNode }): ReactElement {
  return (
    <ErrorBoundary FallbackComponent={HibaKepernyo}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <AuthProvider>
              <AuthGate>{children}</AuthGate>
            </AuthProvider>
          </BrowserRouter>
        </QueryClientProvider>
        <RendszerSavok />
        <AppToaster />
      </ThemeProvider>
    </ErrorBoundary>
  )
}
