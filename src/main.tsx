/**
 * IDEIGLENES belépési pont — a 3. feladat (11. döntés) lecseréli a
 * `frontend-api` végleges változatára.
 *
 * A `blocks/dizajn-shell/src/main.tsx` vázlatától egy pontban tér el: nincs
 * `./App` import, mert az App.tsx-et egyik feladat sem hozza még létre (az
 * oldalankénti tartalmat egy későbbi feladat adja). Helyette a NAV minden
 * útvonalára egy közös, üres oldal megy — ez a 2. feladat route-fájának
 * (`AppShell` + `RequireRole`) bizonyítéka.
 *
 * Az 1. feladat token-füstteszt-je (`TokenFustteszt`) itt megszűnt: az
 * `AppShell` immár önmagában is mutatja a paletta, a betűk és a sűrűség
 * lényegét (serif oldalcím, `num` verziószám, sűrűség- és téma-kapcsoló a
 * fejlécben) — külön smoke-teszt-oldal fenntartása duplikáció lenne.
 */
import type { ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Route, Routes } from 'react-router-dom'
import { AppRoot } from './AppRoot'
import { AppShell } from './components/layout/AppShell'
import { RequireRole } from './components/layout/RequireRole'
import { applyStoredDensity } from './lib/density'
import { NAV, type NavItem } from './lib/navigation'
import './main.css'

/**
 * Ideiglenes üres oldal — a valódi tartalmat egy későbbi feladat adja
 * modulonként. Csak a címet mutatja, hogy a fejléc-cím (`titleForPath`) és a
 * route-fa már most ellenőrizhető legyen.
 */
function UresOldal({ title }: { title: string }): ReactElement {
  return <p className="text-fg-2">{title} — hamarosan.</p>
}

/** A NAV összes útvonala laposan — ugyanaz a lapítás, mint a `navigation.ts`-ben. */
function navRoutes(): NavItem[] {
  return NAV.flatMap((g) => g.items ?? [{ path: g.path!, label: g.label, roles: g.roles }])
}

// A mentett sűrűség még az ELSŐ RENDER ELŐTT felkerül a <html>-re, hogy ne
// legyen méret-villanás az üzemi tableten.
applyStoredDensity()

const host = document.getElementById('root')
if (!host) {
  throw new Error('Hiányzik a #root elem az index.html-ből — a felület nem tud elindulni.')
}

createRoot(host).render(
  <AppRoot>
    <Routes>
      <Route element={<AppShell />}>
        {navRoutes().map((item) => (
          <Route
            key={item.path}
            path={item.path}
            element={
              <RequireRole allowed={item.roles}>
                <UresOldal title={item.label} />
              </RequireRole>
            }
          />
        ))}
      </Route>
    </Routes>
  </AppRoot>,
)
