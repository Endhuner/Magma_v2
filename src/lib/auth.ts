/**
 * IDEIGLENES munkamenet-kezelés — a 3. feladat (11. döntés) lecseréli a
 * valódi `AuthProvider`-re (bejelentkezés, `/auth/me`, JWT-süti, 401-figyelő).
 *
 * A `dizajn-shell` komponensei (`AppSidebar`, `RequireRole`) és a
 * `navigation.ts` már erre a modulra hivatkoznak (`@/lib/auth`), ezért ennek
 * léteznie kell, mielőtt a váz lefordulna. Ez a fájl a lehető legkevesebbet
 * adja: egy statikus admin-felhasználót, `status: 'bypass'`-szal — a
 * `RequireRole` bypass-módban mindenkit átenged, tehát a szerep-védés
 * ténylegesen a 3. feladattól kezdve érvényesül.
 *
 * A szerep-típus a `@produktivpro/contracts` generált sémájából származik,
 * NEM kézzel írt union — így a DB enumja (`USER_ROLES`) és a felület nem tud
 * szétcsúszni (egyetlen igazságforrás szabály).
 *
 * FIGYELEM: nem a kézenfekvő `User['role']`-t vesszük, hanem a mező saját
 * Zod-enumjának `.options`-át (`userSelectSchema.shape.role.options`) — a
 * `moduleResolution: "Bundler"` alatt (`tsconfig.web.json`) a `User['role']`
 * (és a `z.infer<typeof userSelectSchema>` a TELJES sémán) minden mezőt
 * `unknown`-ra bont (feltehetően a drizzle-zod kettős `.d.ts`/`.d.mts`
 * kiadása + a mély generikus lánc ütközik ezzel a feloldási móddal — a
 * backend `tsc -b`/NodeNext alatt ez NEM jelentkezik). Az egyetlen mező
 * enumjának `.options` tuple-jén ez a probléma nem jön elő.
 * Ha a 3. feladat a `frontend-api` vázlatát másolja be (`User['role']`),
 * ellenőrizze újra ezt — lehet, hogy erre a köztes megoldásra ott is
 * szükség lesz.
 */
import { userSelectSchema } from '@produktivpro/contracts'

export type UserRole = (typeof userSelectSchema.shape.role.options)[number]

export interface AuthUser {
  name: string
  role: UserRole
}

export interface AuthContextValue {
  status: 'bypass'
  user: AuthUser
  logout: () => void
}

const BYPASS_USER: AuthUser = { name: 'Fejlesztő', role: 'admin' as UserRole }

export function useAuth(): AuthContextValue {
  return { status: 'bypass', user: BYPASS_USER, logout: () => {} }
}
