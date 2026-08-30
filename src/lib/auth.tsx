/**
 * A bejelentkezett felhasználó állapota — a felület EGYETLEN auth-forrása.
 *
 * A `dizajn-shell` (AppSidebar, RequireRole) és a `navigation.ts` erre a
 * modulra hivatkozik (`@/lib/auth`). Ez a fájl a hiányzó kapocs, ami nélkül
 * a hiba-út (401 → belépőképernyő) nem tud a képernyőig érni.
 *
 * SZABÁLY (kétrétegű védés): ez a modul CSAK a felületet állítja. A tényleges
 * jogosultság a szerveren dől el; a `RequireRole` és a menü szűrése kényelem,
 * nem védelem.
 *
 * A szerep-típus a `@produktivpro/contracts` generált sémájából származik,
 * NEM kézzel írt union — így a DB enumja és a felület nem tud szétcsúszni.
 * FIGYELEM: nem a kézenfekvő `User['role']`-t vesszük, hanem a mező saját
 * Zod-enumjának `.options`-át — a `moduleResolution: "Bundler"` alatt
 * (`tsconfig.web.json`) a `User['role']` (és a `z.infer` a teljes sémán)
 * minden mezőt `unknown`-ra bont (a drizzle-zod kettős `.d.ts`/`.d.mts`
 * kiadása + a mély generikus lánc ütközik ezzel a feloldási móddal). Az
 * egyetlen mező enumjának `.options` tuple-jén ez a probléma nem jön elő.
 */
import type { userSelectSchema } from '@produktivpro/contracts'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/apiFetch'
import { DEV_AUTH_BYPASS } from '@/lib/config'
import { errorToToast } from '@/lib/errorToToast'
import { onSessionExpired } from '@/lib/sessionWatch'

export type UserRole = (typeof userSelectSchema.shape.role.options)[number]

/** Amit a kliens a felhasználóról tud. PIN és e-mail SOHA nem jön ki a szerverről. */
export interface AuthUser {
  id: string
  name: string
  role: UserRole
}

export type AuthStatus =
  /** Még fut az első `/auth/me`. */
  | 'loading'
  /** Nincs munkamenet — a belépőképernyő látszik. */
  | 'anon'
  /** Van munkamenet. */
  | 'auth'
  /** `VITE_DEV_AUTH_BYPASS=true` — fejlesztői ál-admin, piros sávval. */
  | 'bypass'

export interface AuthContextValue {
  status: AuthStatus
  user: AuthUser | null
  /** Hibás belépésnél `ApiError`-t DOB (a belépőképernyő ebből számol vissza). */
  login: (userId: string, pin: string) => Promise<void>
  logout: () => Promise<void>
}

/** A bypass-mód ál-felhasználója. A szerveroldali bypass ugyanilyen admint ad. */
const BYPASS_USER: AuthUser = { id: 'dev-bypass', name: 'Fejlesztői admin', role: 'admin' }

const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth az AuthProvider fáján kívülről lett hívva.')
  return ctx
}

export function AuthProvider({ children }: { children: ReactNode }): ReactElement {
  const [status, setStatus] = useState<AuthStatus>(DEV_AUTH_BYPASS ? 'bypass' : 'loading')
  const [user, setUser] = useState<AuthUser | null>(DEV_AUTH_BYPASS ? BYPASS_USER : null)

  // Az állapot pillanatképe a globális figyelőnek. A feliratkozás EGYSZER
  // történik (üres deps), ezért a callback nem láthatná a friss `status`-t.
  const statusRef = useRef<AuthStatus>(status)
  statusRef.current = status

  // Első betöltés: van-e élő munkamenet. Bypass módban nincs mit kérdezni.
  useEffect(() => {
    if (DEV_AUTH_BYPASS) return
    let ervenyes = true
    void apiFetch<AuthUser>('/auth/me')
      .then((me) => {
        if (!ervenyes) return
        setUser(me)
        setStatus('auth')
      })
      .catch(() => {
        // Nincs (vagy lejárt) munkamenet — ez normál állapot, nem hiba: a
        // belépőképernyő maga a visszajelzés, toast nem kell hozzá.
        if (!ervenyes) return
        setUser(null)
        setStatus('anon')
      })
    return () => {
      ervenyes = false
    }
  }, [])

  // Globális 401: azonnal vissza a belépőre, hogy ne kattintgasson tovább
  // valaki egy halott munkamenettel.
  useEffect(
    () =>
      onSessionExpired(() => {
        if (DEV_AUTH_BYPASS) {
          // A kliensen be van kapcsolva a bypass, a szerveren nyilván nem —
          // enélkül ez csak „minden hívás hibázik" formában látszana.
          toast.error('A szerveren nincs bekapcsolva a DEV_AUTH_BYPASS — a hívások 401-et adnak.')
          return
        }
        // Csak ÉLŐ munkamenet tud lejárni. Az első `/auth/me` 401-e a normál
        // „még nem léptem be" állapot: erre „a munkamenet lejárt" toastot adni
        // hazugság lenne, és minden oldalbetöltéskor felvillanna.
        if (statusRef.current !== 'auth') return
        setUser(null)
        setStatus('anon')
        toast.error('A munkamenet lejárt, jelentkezz be újra.')
      }),
    [],
  )

  const login = useCallback(async (userId: string, pin: string) => {
    const me = await apiFetch<AuthUser>('/auth/login', { method: 'POST', body: { userId, pin } })
    setUser(me)
    setStatus('auth')
  }, [])

  const logout = useCallback(async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' })
    } catch (err) {
      // A kilépés a kliensen akkor is megtörténik, ha a szerver nem érhető el —
      // de nem némán: a süti ilyenkor a szerveren maradhat.
      errorToToast(err, { fallback: 'A kilépés csak ezen a gépen történt meg.' })
    }
    setUser(DEV_AUTH_BYPASS ? BYPASS_USER : null)
    setStatus(DEV_AUTH_BYPASS ? 'bypass' : 'anon')
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, login, logout }),
    [status, user, login, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
