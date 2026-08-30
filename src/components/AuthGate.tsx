/**
 * Az auth-kapu: munkamenet nélkül a belépőképernyő látszik, semmi más.
 *
 * Külön fájlban a `lib/auth.tsx`-től, mert a kapu egy KOMPONENS, és mert így
 * nincs körkörös import (az `auth.tsx` nem ismeri a belépőképernyőt).
 *
 * A `<Toaster />` az `AppRoot`-ban a kapun KÍVÜL van, ezért a belépés hibái is
 * látszanak — ez a v3.5.1 egyik néma pontja volt.
 */
import { useEffect, type ReactElement, type ReactNode } from 'react'
import { PinLoginScreen } from '@/components/PinLoginScreen'
import { useAuth } from '@/lib/auth'
import { startSse } from '@/lib/sse'

export function AuthGate({ children }: { children: ReactNode }): ReactElement {
  const { status } = useAuth()

  // A 38. rés: az SSE csak hitelesítés UTÁN indulhat — a `/api/v1/events`
  // `requireAuth` mögött van, session nélkül csak hibázna. A `startSse()`
  // számlálós/idempotens (l. `sse.ts`), a visszaadott függvény zár
  // kijelentkezéskor vagy leváláskor.
  useEffect(() => {
    if (status !== 'auth' && status !== 'bypass') return
    return startSse()
  }, [status])

  if (status === 'loading') {
    return (
      <div
        className="flex h-[100dvh] w-full items-center justify-center bg-bg text-fg-2"
        role="status"
        aria-live="polite"
      >
        Betöltés…
      </div>
    )
  }

  if (status === 'anon') return <PinLoginScreen />

  return <>{children}</>
}
