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
 * halmazával. A `resource` az admin által állítható mátrix sora: ha a szint
 * `none`, az oldal kézzel írt URL-lel sem nyílik meg (a szerver úgyis 403-at
 * adna — ez csak azért van, hogy ne egy üres, hibaüzenetes lap fogadja).
 *
 * Bypass módban (nincs backend, fejlesztői folytatás) minden oldal elérhető.
 */
export function RequireRole({
  allowed,
  resource,
  children,
}: {
  allowed: UserRole[]
  resource?: PermissionResource
  children: ReactNode
}): ReactElement {
  const auth = useAuth()
  const levels = useLevels()

  if (auth.status !== 'bypass' && auth.user) {
    const tiltott =
      !allowed.includes(auth.user.role) ||
      (resource !== undefined && !levelAllows(levels[resource], 'read'))
    if (tiltott) return <Navigate to={defaultPathFor(auth.user.role)} replace />
  }

  return <>{children}</>
}
