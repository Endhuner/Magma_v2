import type { ReactElement, ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { levelAllows, type PermissionResource } from '@produktivpro/contracts'
import { type UserRole, useAuth } from '@/lib/auth'
import { defaultPathFor } from '@/lib/navigation'
import { useLevels } from '@/lib/permissions'

/**
 * Útvonal-őr.
 *
 * SZABÁLY (spec 5.5, kétrétegű védés): ez CSAK a felület fele. A backend
 * `permissions` ellenőrzése attól függetlenül kötelező — a route-őr
 * kikerülhető kézzel írt URL-lel és kikapcsolt JavaScripttel is.
 *
 * Az `allowed` halmaznak egyeznie kell a `NAV` megfelelő elemének `roles`
 * halmazával, a `resource`/`need` párosnak pedig a `NAV` ugyanazon mezőivel —
 * a `main.tsx` mindhármat onnan adja át. Ha a szint nem éri el a `need`-et, az
 * oldal kézzel írt URL-lel sem nyílik meg (a szerver úgyis 403-at adna — ez
 * csak azért van, hogy ne egy üres, hibaüzenetes lap fogadja).
 *
 * Bypass módban (nincs backend, fejlesztői folytatás) minden oldal elérhető.
 *
 * SZABÁLY (F9): amíg a szintek meg nem jöttek (`useLevels() === null`), az őr
 * VÁR, nem irányít át. Az „inkább zárva" itt átirányítás lenne, ami elvenné a
 * mély linket egy olyan felhasználótól is, akinek van joga hozzá — a tartalom
 * viszont addig sem jelenik meg.
 */
export function RequireRole({
  allowed,
  resource,
  need = 'read',
  children,
}: {
  allowed: readonly UserRole[]
  resource?: PermissionResource
  /** A `NAV` elem kért szintje — a törzsadat-képernyők `write`-ot kérnek. */
  need?: 'read' | 'write'
  children: ReactNode
}): ReactElement {
  const auth = useAuth()
  const levels = useLevels()

  if (auth.status !== 'bypass' && auth.user) {
    if (!allowed.includes(auth.user.role)) {
      return <Navigate to={defaultPathFor(auth.user.role)} replace />
    }
    if (resource !== undefined) {
      if (levels === null) return <p className="text-fg-2">Betöltés…</p>
      if (!levelAllows(levels[resource], need)) {
        return <Navigate to={defaultPathFor(auth.user.role)} replace />
      }
    }
  }

  return <>{children}</>
}
