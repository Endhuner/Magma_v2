/**
 * Az auth-kapu: munkamenet nélkül a belépőképernyő látszik, semmi más.
 *
 * Külön fájlban a `lib/auth.tsx`-től, mert a kapu egy KOMPONENS, és mert így
 * nincs körkörös import (az `auth.tsx` nem ismeri a belépőképernyőt).
 *
 * A `<Toaster />` az `AppRoot`-ban a kapun KÍVÜL van, ezért a belépés hibái is
 * látszanak — ez a v3.5.1 egyik néma pontja volt.
 */
import type { ReactElement, ReactNode } from 'react'
import { PinLoginScreen } from '@/components/PinLoginScreen'
import { useAuth } from '@/lib/auth'

export function AuthGate({ children }: { children: ReactNode }): ReactElement {
  const { status } = useAuth()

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
