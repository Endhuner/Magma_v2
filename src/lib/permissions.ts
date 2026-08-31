/**
 * A bejelentkezett felhasználó hatályos jogosultság-szintjei.
 *
 * SZABÁLY (nincs második lista): a szintek a SZERVERTŐL jönnek
 * (`GET /permissions/me`), nem egy kliens-oldali másolatból — így a menü és a
 * szerver nem tud elcsúszni egymástól. Ez a hook a felület KÉNYELME (mit
 * mutassunk), nem a védelem: a védelem a szerveren van (`lib/permissions.ts`).
 *
 * A query-kulcs szándékosan a `settings` erőforrás alá esik: a mátrix egy
 * beállítás-kulcs, tehát az admin mentése utáni `settings` SSE-esemény
 * (`routes/settings.ts`) minden nyitott felületen újratölti a szinteket —
 * külön értesítési út nélkül.
 */
import { useQuery } from '@tanstack/react-query'
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_RESOURCES,
  fullLevels,
  type PermissionLevel,
  type RoleLevels,
} from '@produktivpro/contracts'
import { apiFetch } from '@/lib/apiFetch'
import { useAuth, type UserRole } from '@/lib/auth'
import { keys } from '@/lib/queries'

/** Amíg a szerver válasza meg nem jön: a szerep alapértelmezése. */
function kiindulo(role: UserRole | null): RoleLevels {
  if (role === 'admin') return fullLevels()
  if (role === 'operator' || role === 'viewer') return DEFAULT_ROLE_PERMISSIONS[role]
  return Object.fromEntries(
    PERMISSION_RESOURCES.map((r) => [r, 'none' as PermissionLevel]),
  ) as RoleLevels
}

export function useLevels(): RoleLevels {
  const auth = useAuth()
  const role = auth.user?.role ?? null

  const { data } = useQuery({
    queryKey: keys.item('settings', 'permissions-me'),
    queryFn: () => apiFetch<{ role: UserRole | null; levels: RoleLevels }>('/permissions/me'),
    // Bypass módban nincs kihez fordulni — ott az ál-admin teljes jogú.
    enabled: auth.status === 'auth',
  })

  return data?.levels ?? kiindulo(role)
}
