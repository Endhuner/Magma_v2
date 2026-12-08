/**
 * Belépési pont — a frontend-api végleges változata (11. döntés).
 *
 * A vázlat `./App`-ot importált; App.tsx-et egyik feladat sem hoz még létre
 * (az oldalankénti tartalmat egy későbbi feladat adja). Helyette a NAV minden
 * útvonalára egy közös, üres oldal megy — az `AppShell` + `RequireRole`
 * route-fa így már most ellenőrizhető.
 *
 * SZABÁLY (bundle, minőségi kör): a `KioszkPage` az egyetlen statikus
 * oldal-import — ez a tablet első képernyője, azonnal kell. Minden MÁS
 * `OLDAL_PATH`-bejegyzés `lazy()`-vel jön: kb. 17 további oldal van tervben,
 * és eager-importtal a fő chunk 600 kB fölé nőne. A lazy import ~50–60 kB-ot
 * hoz vissza MOST (l. build-kimenet), de a lényeg strukturális, nem ez a
 * pár tíz kB: minden új oldal a saját chunkjába kerül, nem a közösbe.
 */
import { lazy, Suspense, type ComponentType, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Route, Routes } from 'react-router-dom'
import { AppRoot } from './AppRoot'
import { AppShell } from './components/layout/AppShell'
import { RequireRole } from './components/layout/RequireRole'
import { applyStoredDensity } from './lib/density'
import { applyCachedMegjelenes } from '@/lib/megjelenes'
import { installErrorReporting } from './lib/errorReporting'
import { installSessionWatch } from './lib/sessionWatch'
import { ALL, flatNav } from './lib/navigation'
import { KioszkPage } from './pages/jelenlet/KioszkPage'
import { MegjelenesPage } from './pages/beallitasok/MegjelenesPage'
import { SablonSzerkesztoPage } from './pages/beallitasok/SablonSzerkesztoPage'
import './main.css'

const FelhasznalokPage = lazy(() =>
  import('./pages/beallitasok/FelhasznalokPage').then((m) => ({ default: m.FelhasznalokPage })),
)
const JogosultsagokPage = lazy(() =>
  import('./pages/beallitasok/JogosultsagokPage').then((m) => ({ default: m.JogosultsagokPage })),
)
const LomtarPage = lazy(() =>
  import('./pages/beallitasok/LomtarPage').then((m) => ({ default: m.LomtarPage })),
)
const MentettPage = lazy(() =>
  import('./pages/beallitasok/MentettPage').then((m) => ({ default: m.MentettPage })),
)
const FrissitesPage = lazy(() =>
  import('./pages/beallitasok/FrissitesPage').then((m) => ({ default: m.FrissitesPage })),
)
const MunkanaptarPage = lazy(() =>
  import('./pages/beallitasok/MunkanaptarPage').then((m) => ({ default: m.MunkanaptarPage })),
)
const CegadatokPage = lazy(() =>
  import('./pages/beallitasok/CegadatokPage').then((m) => ({ default: m.CegadatokPage })),
)
const SablonokPage = lazy(() =>
  import('./pages/beallitasok/SablonokPage').then((m) => ({ default: m.SablonokPage })),
)
const ValtozasnaploPage = lazy(() =>
  import('./pages/beallitasok/ValtozasnaploPage').then((m) => ({ default: m.ValtozasnaploPage })),
)
const KezdolapPage = lazy(() =>
  import('./pages/KezdolapPage').then((m) => ({ default: m.KezdolapPage })),
)
const VevokPage = lazy(() => import('./pages/VevokPage').then((m) => ({ default: m.VevokPage })))
const TermekekPage = lazy(() =>
  import('./pages/TermekekPage').then((m) => ({ default: m.TermekekPage })),
)
const RendelesekPage = lazy(() =>
  import('./pages/RendelesekPage').then((m) => ({ default: m.RendelesekPage })),
)
const HaviIvPage = lazy(() =>
  import('./pages/jelenlet/HaviIvPage').then((m) => ({ default: m.HaviIvPage })),
)
const NapiListaPage = lazy(() =>
  import('./pages/jelenlet/NapiListaPage').then((m) => ({ default: m.NapiListaPage })),
)
const SzabadsagokPage = lazy(() =>
  import('./pages/jelenlet/SzabadsagokPage').then((m) => ({ default: m.SzabadsagokPage })),
)
const GyartasPage = lazy(() =>
  import('./pages/gyartas/GyartasPage').then((m) => ({ default: m.GyartasPage })),
)
const ElozmenyekPage = lazy(() =>
  import('./pages/gyartas/ElozmenyekPage').then((m) => ({ default: m.ElozmenyekPage })),
)
const TervezesPage = lazy(() =>
  import('./pages/gyartas/TervezesPage').then((m) => ({ default: m.TervezesPage })),
)
const GepekPage = lazy(() =>
  import('./pages/gyartas/GepekPage').then((m) => ({ default: m.GepekPage })),
)
const KarbantartasPage = lazy(() =>
  import('./pages/gyartas/KarbantartasPage').then((m) => ({ default: m.KarbantartasPage })),
)
const KeszletPage = lazy(() =>
  import('./pages/keszlet/KeszletPage').then((m) => ({ default: m.KeszletPage })),
)
const AnyaglistaPage = lazy(() =>
  import('./pages/keszlet/AnyaglistaPage').then((m) => ({ default: m.AnyaglistaPage })),
)
const SzallitasPage = lazy(() =>
  import('./pages/szallitas/SzallitasPage').then((m) => ({ default: m.SzallitasPage })),
)
const EtikettPage = lazy(() =>
  import('./pages/dokumentumok/EtikettPage').then((m) => ({ default: m.EtikettPage })),
)
const UrlapokPage = lazy(() =>
  import('./pages/dokumentumok/UrlapokPage').then((m) => ({ default: m.UrlapokPage })),
)
const ArakPage = lazy(() => import('./pages/arak/ArakPage').then((m) => ({ default: m.ArakPage })))
const KalkulatorPage = lazy(() =>
  import('./pages/arajanlat/KalkulatorPage').then((m) => ({ default: m.KalkulatorPage })),
)
const AjanlatokPage = lazy(() =>
  import('./pages/arajanlat/AjanlatokPage').then((m) => ({ default: m.AjanlatokPage })),
)
const AjanlatiLapPage = lazy(() =>
  import('./pages/arajanlat/AjanlatiLapPage').then((m) => ({ default: m.AjanlatiLapPage })),
)

/**
 * Ideiglenes üres oldal — a valódi tartalmat egy későbbi feladat adja
 * modulonként. Csak a címet mutatja, hogy a fejléc-cím (`titleForPath`) és a
 * route-fa már most ellenőrizhető legyen.
 */
function UresOldal({ title }: { title: string }): ReactElement {
  return <p className="text-fg-2">{title} — hamarosan.</p>
}

/**
 * Útvonal → valódi oldal, a kész backendekhez (3. terv 5. feladata). Amíg
 * egy útvonalhoz nincs itt bejegyzés, az `UresOldal` marad — ez a lista NEM
 * a `NAV` duplikátuma, csak a már megvalósult lapok kivétele alóla.
 */
const OLDAL_PATH: Partial<Record<string, ComponentType>> = {
  '/': KezdolapPage,
  '/beallitasok/cegadatok': CegadatokPage,
  '/beallitasok/felhasznalok': FelhasznalokPage,
  '/beallitasok/jogosultsagok': JogosultsagokPage,
  '/beallitasok/lomtar': LomtarPage,
  '/beallitasok/mentett': MentettPage,
  '/beallitasok/frissites': FrissitesPage,
  '/beallitasok/munkanaptar': MunkanaptarPage,
  '/beallitasok/riportok': ValtozasnaploPage,
  '/beallitasok/sablonok': SablonokPage,
  '/rendelesek': RendelesekPage,
  '/beallitasok/vevok': VevokPage,
  '/beallitasok/termekek': TermekekPage,
  '/gyartas': GyartasPage,
  '/gyartas/tervezes': TervezesPage,
  '/gyartas/elozmenyek': ElozmenyekPage,
  '/gyartas/gepek': GepekPage,
  '/gyartas/karbantartas': KarbantartasPage,
  // Az eszközlista SZÁNDÉKOSAN nincs itt — UresOldal marad (64. döntés).
  '/keszlet': KeszletPage,
  '/keszlet/anyaglista': AnyaglistaPage,
  '/szallitas': SzallitasPage,
  '/dokumentumok/etikett': EtikettPage,
  '/dokumentumok/urlapok': UrlapokPage,
  // Az /arajanlat/anyagarak SZÁNDÉKOSAN nincs itt — UresOldal marad
  // (67. döntés): a zamak-jegyzés-nyilvántartó nem épül, az anyagár az Árak
  // képernyőn, árlistánként EGY mezőben él.
  '/arajanlat': AjanlatokPage,
  '/arajanlat/kalkulator': KalkulatorPage,
  '/aktualis-arak': ArakPage,
  '/jelenlet': KioszkPage,
  '/jelenlet/napi': NapiListaPage,
  '/beallitasok/megjelenes': MegjelenesPage,
  '/jelenlet/havi-iv': HaviIvPage,
  '/jelenlet/szabadsagok': SzabadsagokPage,
}

// A mentett sűrűség és a gyorsítótárazott megjelenés még az ELSŐ RENDER ELŐTT
// felkerül a <html>-re, hogy ne legyen méret- és szín-villanás az üzemi
// tableten. A sűrűség igazsága a localStorage (eszközönként); a megjelenésé a
// SZERVER — ott a localStorage csak gyorsítótár, és az `/auth/me` felülírja.
applyStoredDensity()
applyCachedMegjelenes()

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
        {flatNav().map((item) => {
          const Oldal = OLDAL_PATH[item.path]
          return (
            <Route
              key={item.path}
              path={item.path}
              element={
                <RequireRole allowed={item.roles} resource={item.resource} need={item.need}>
                  <Suspense fallback={<p className="text-fg-2">Betöltés…</p>}>
                    {Oldal ? <Oldal /> : <UresOldal title={item.label} />}
                  </Suspense>
                </RequireRole>
              }
            />
          )
        })}
        {/* Mélylinkelhető al-útvonal, menüpont nélkül — a jogosultsága az
            „Ajánlatok" menüponté (`price-lists`). A `resource` KÖTELEZŐ: az
            árazás pénzügyi adat, a `roles: ALL` önmagában semmit nem zárna. */}
        <Route
          path="/arajanlat/:id"
          element={
            <RequireRole allowed={ALL} resource="price-lists">
              <Suspense fallback={<p className="text-fg-2">Betöltés…</p>}>
                <AjanlatiLapPage />
              </Suspense>
            </RequireRole>
          }
        />
        {/* A sablon-szerkesztő mélylinkelhető al-útvonal — nincs menüpontja,
            ezért nem a NAV-ból épül; a jogosultsága a Sablonok menüponté. */}
        <Route
          path="/beallitasok/sablonok/:id"
          element={
            <RequireRole allowed={['admin']}>
              <SablonSzerkesztoPage />
            </RequireRole>
          }
        />
      </Route>
    </Routes>
  </AppRoot>,
)
