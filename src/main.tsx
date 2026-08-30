/**
 * IDEIGLENES belépési pont — a 3. feladat (11. döntés) lecseréli a
 * `frontend-api` végleges változatára.
 *
 * A `blocks/dizajn-shell/src/main.tsx` vázlatától egy pontban tér el: nincs
 * `./App` import, mert az App.tsx-et egyik feladat sem hozza még létre (a
 * navigációt a 2., az API-réteget a 3. feladat adja). Helyette egy helyben
 * definiált token-füstteszt fut — csak arra való, hogy a `npm run dev:web`
 * most is rendereljen valamit, és látszódjon a paletta, a betűk és a
 * sűrűség-váltás.
 */
import { Gauge, Moon, Sun } from '@phosphor-icons/react'
import { useTheme } from 'next-themes'
import type { ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { AppRoot } from './AppRoot'
import { applyStoredDensity, useDensity } from './lib/density'
import { APP_VERSION } from './version'
import './main.css'

/** Token-füstteszt: serif címsor, mono szám, agyag gomb, téma- és sűrűség-kapcsoló. */
function TokenFustteszt(): ReactElement {
  const { resolvedTheme, setTheme } = useTheme()
  const { density, setDensity } = useDensity()
  const sotet = resolvedTheme === 'dark'

  return (
    <div className="flex h-[100dvh] w-full flex-col items-center justify-center gap-5 bg-bg p-6 text-fg">
      <h1 className="font-serif text-[28px] font-semibold">ProduktívPro — dizájn-rendszer</h1>
      <p className="num text-[14px] text-fg-2">v{APP_VERSION}</p>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="h-[var(--btn)] rounded-[10px] border border-brand bg-brand px-5 font-medium text-brand-fg"
        >
          Agyag gomb
        </button>
        <button
          type="button"
          onClick={() => setTheme(sotet ? 'light' : 'dark')}
          className="flex h-[var(--btn)] items-center gap-2 rounded-[10px] border border-border-2 bg-surface px-4 font-medium text-fg"
        >
          {sotet ? <Sun size={18} /> : <Moon size={18} />}
          {sotet ? 'Világos' : 'Sötét'}
        </button>
        <button
          type="button"
          onClick={() => setDensity(density === 'iroda' ? 'uzem' : 'iroda')}
          className="flex h-[var(--btn)] items-center gap-2 rounded-[10px] border border-border-2 bg-surface px-4 font-medium text-fg"
        >
          <Gauge size={18} />
          {density === 'iroda' ? 'Iroda' : 'Üzem'}
        </button>
      </div>
    </div>
  )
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
    <TokenFustteszt />
  </AppRoot>,
)
