import type { ReactElement, ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { type UserRole, useAuth } from '@/lib/auth'
import { defaultPathFor } from '@/lib/navigation'

/**
 * Útvonal-őr.
 *
 * SZABÁLY (spec 5.5, kétrétegű védés): ez CSAK a felület fele. A backend
 * `permissions` ellenőrzése attól függetlenül kötelező — a route-őr
 * kikerülhető kézzel írt URL-lel és kikapcsolt JavaScripttel is.
 *
 * Az `allowed` halmaznak egyeznie kell a `NAV` megfelelő elemének `roles`
 * halmazával.
 *
 * Bypass módban (nincs backend, fejlesztői folytatás) minden oldal elérhető.
 */
export function RequireRole({
  allowed,
  children,
}: {
  allowed: UserRole[]
  children: ReactNode
}): ReactElement {
  const auth = useAuth()

  if (auth.status !== 'bypass' && auth.user && !allowed.includes(auth.user.role)) {
    return <Navigate to={defaultPathFor(auth.user.role)} replace />
  }

  return <>{children}</>
}
