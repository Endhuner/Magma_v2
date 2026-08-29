/**
 * Állandó piros sáv, ha a frontend auth-megkerülés be van kapcsolva.
 *
 * A szerver 30 másodpercenként WARN sort logol ugyanerről; ez a kliens párja.
 * Kettő kell belőle, mert a két kapcsoló FÜGGETLEN: a `VITE_DEV_AUTH_BYPASS`
 * a böngészőben ég be, a `DEV_AUTH_BYPASS` a Node-folyamatban él. A v3-ban a
 * megfelelőjüket egy komment tiltotta, és így is maradt bekapcsolva.
 *
 * A sáv szándékosan NEM eltüntethető: pont az a dolga, hogy zavarjon.
 */
import { DEV_AUTH_BYPASS } from '@/lib/config'

export function DevBypassBanner() {
  if (!DEV_AUTH_BYPASS) return null

  return (
    <div
      data-testid="dev-bypass-banner"
      role="alert"
      className="bg-bad px-4 py-1 text-center text-[13px] font-semibold tracking-[0.02em] text-white"
    >
      AUTH KIKAPCSOLVA — VITE_DEV_AUTH_BYPASS=true. Élesben ez a build nem indulna el.
    </div>
  )
}
