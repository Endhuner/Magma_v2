import { createRoot } from 'react-dom/client'
import App from './App'
import { AppRoot } from './AppRoot'
import { applyStoredDensity } from './lib/density'
import { installErrorReporting } from './lib/errorReporting'
import { installSessionWatch } from './lib/sessionWatch'
import './main.css'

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
    <App />
  </AppRoot>,
)
