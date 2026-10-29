/**
 * Az alkalmazás szolgáltató-fája.
 *
 * Külön fájlban a `main.tsx`-től, hogy a smoke-teszt (`AppRoot.test.tsx`) a
 * VALÓDI fát tudja renderelni — egy tesztben újraépített másolat semmit nem
 * védene.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider, useTheme } from 'next-themes'
import { useEffect, type ReactElement, type ReactNode } from 'react'
import { ErrorBoundary } from 'react-error-boundary'
import { BrowserRouter } from 'react-router-dom'
import { toast, Toaster } from 'sonner'
import { ErrorFallback } from '@/ErrorFallback'
import { AuthGate } from '@/components/AuthGate'
import { ConnectionBanner } from '@/components/ConnectionBanner'
import { DevBypassBanner } from '@/components/DevBypassBanner'
import { UtkozesDialog } from '@/components/UtkozesDialog'
import { AuthProvider, useAuth } from '@/lib/auth'
import { applyMegjelenes, cacheMegjelenes, clearCachedMegjelenes } from '@/lib/megjelenes'
import { queryClient } from '@/lib/queryClient'

/**
 * A toast-ok gyökere.
 *
 * KÖTELEZŐ, hogy ez ténylegesen kirenderelődjön. A v3.5.1-ben 298 `toast.*`
 * hívás mellett a `Toaster` egyetlen fájlban sem szerepelt a saját
 * definícióján kívül — ezért a felhasználó SEMMILYEN visszajelzést nem
 * látott, se sikert, se hibát. Az `AppRoot.test.tsx` pontosan ezt védi.
 *
 * A `data-testid="toaster"` NEM díszítés: a kötelező smoke-teszt horgonya
 * (14. döntés). Ne töröld, és ne írd át. A jelölő egy MINDIG renderelt
 * burkolón van, mert a sonner `<Toaster>`-e üres toast-listánál `null`-t ad
 * vissza — közvetlenül rárakva a horgony pont akkor tűnne el a DOM-ból,
 * amikor a teszt keresi.
 *
 * A ThemeProvider ALATT kell lennie (a `useTheme` miatt), de az auth-kapun
 * KÍVÜL, hogy a bejelentkező képernyő hibaüzenetei is látszódjanak.
 */
function AppToaster(): ReactElement {
  const { resolvedTheme } = useTheme()

  // Ha a toast-felület lecsatolódik (a fa teljes cseréje — élesben csak a lap
  // elhagyása), a függő toastjai is menjenek vele: a sonner tárolója
  // modul-szintű, és egy ÚJ fának visszajátszaná őket, kontextus nélkül.
  useEffect(
    () => () => {
      toast.dismiss()
    },
    [],
  )

  return (
    <div data-testid="toaster">
      <Toaster
        richColors
        closeButton
        position="top-right"
        theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
        toastOptions={{ style: { fontFamily: 'var(--font-sans)' } }}
      />
    </div>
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
 * A FELHASZNÁLÓ MEGJELENÉSE a <html>-en (0013). Nem renderel semmit.
 *
 * MIÉRT KÜLÖN KOMPONENS: az `AuthProvider` ALATT kell lennie (`useAuth`), a
 * DOM-ot pedig effektben írjuk, nem renderelés közben.
 *
 * A KÉT TENGELY FÜGGETLEN, és ezért nincs egy providerbe gyúrva:
 *   - világos/sötét → `next-themes`, `class` attribútum, ESZKÖZÖNKÉNT
 *     (localStorage), tehát ugyanaz a felhasználó más tableten mást láthat;
 *   - megjelenés (v3/v4) → `data-appearance`, a FELHASZNÁLÓ sorából
 *     (`users.appearance`), tehát bárhol bejelentkezve ugyanazt kapja.
 *
 * A 'v4' esetén az attribútumot TÖRÖLJÜK, nem kiírjuk: a v4 a `:root`
 * alapértelmezése, és egy `data-appearance="v4"`-hez nincs is CSS-blokk — egy
 * kiírt, de semmit nem jelentő attribútum csak félrevezetne.
 *
 * KILÉPÉSKOR is törlődik (a `user` null lesz): a belépőképernyő ne a távozó
 * kolléga kinézetét viselje, és a következő belépő se lássa egy pillanatra.
 */
function MegjelenesAlkalmazo(): null {
  const { user } = useAuth()
  const megjelenes = user?.appearance ?? null
  useEffect(() => {
    applyMegjelenes(megjelenes)
    // A gyorsítótár CSAK a következő betöltés villanás-mentességét szolgálja —
    // az igazság a szerveren van. Kilépéskor törlődik, hogy a következő belépő
    // ne a távozó kolléga kinézetével kezdjen.
    if (megjelenes === null) clearCachedMegjelenes()
    else cacheMegjelenes(megjelenes)
  }, [megjelenes])
  return null
}

export function AppRoot({ children }: { children: ReactNode }): ReactElement {
  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <AuthProvider>
              <MegjelenesAlkalmazo />
              <AuthGate>{children}</AuthGate>
            </AuthProvider>
          </BrowserRouter>
          {/* Az ütközés-tár (409) látható formája — enélkül a `setUtkozes`
              sosem érne képernyőt, ami pont a v3 néma reloadja lenne újra. */}
          <UtkozesDialog />
        </QueryClientProvider>
        <RendszerSavok />
        <AppToaster />
      </ThemeProvider>
    </ErrorBoundary>
  )
}
