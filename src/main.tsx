/**
 * Belépési pont — a frontend-api végleges változata (11. döntés).
 *
 * A vázlat `./App`-ot importált; App.tsx-et egyik feladat sem hoz még létre
 * (az oldalankénti tartalmat egy későbbi feladat adja). Helyette a NAV minden
 * útvonalára egy közös, üres oldal megy — az `AppShell` + `RequireRole`
 * route-fa így már most ellenőrizhető.
 */
import type { ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Route, Routes } from 'react-router-dom'
import { AppRoot } from './AppRoot'
import { AppShell } from './components/layout/AppShell'
import { RequireRole } from './components/layout/RequireRole'
import { applyStoredDensity } from './lib/density'
import { installErrorReporting } from './lib/errorReporting'
import { installSessionWatch } from './lib/sessionWatch'
import { flatNav } from './lib/navigation'
import './main.css'

/**
 * Ideiglenes üres oldal — a valódi tartalmat egy későbbi feladat adja
 * modulonként. Csak a címet mutatja, hogy a fejléc-cím (`titleForPath`) és a
 * route-fa már most ellenőrizhető legyen.
 */
function UresOldal({ title }: { title: string }): ReactElement {
  return <p className="text-fg-2">{title} — hamarosan.</p>
}

// A mentett sűrűség még az ELSŐ RENDER ELŐTT felkerül a <html>-re, hogy ne
// legyen méret-villanás az üzemi tableten.
applyStoredDensity()

// A két globális figyelő a React felcsatolása ELŐTT áll fel, hogy a betöltés
// közbeni hiba és a legelső API-hívás 401-e se maradjon ki.
installErrorReporting()
installSessionWatch()

const host = document.getElementById('root')
if (!host) {
  throw new Error('Hiányzik a #root elem az index.html-ből — a felület nem tud elindulni.')
}

createRoot(host).render(
  <AppRoot>
    <Routes>
      <Route element={<AppShell />}>
        {flatNav().map((item) => (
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
