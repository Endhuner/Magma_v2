import { MagnifyingGlass, Moon, Sun } from '@phosphor-icons/react'
import { useTheme } from 'next-themes'
import { useLocation } from 'react-router-dom'
import { type Density, useDensity } from '@/lib/density'
import { groupLabelForPath, titleForPath } from '@/lib/navigation'
import { useSseStatus } from '@/lib/sse'

interface TopBarProps {
  onOpenSearch?: () => void
}

const CHIP_BASE = 'rounded-full px-[10px] py-[3px] text-[12px] transition-colors'

function DensityToggle() {
  const { density, setDensity } = useDensity()

  const chip = (value: Density, label: string) => (
    <button
      key={value}
      type="button"
      onClick={() => setDensity(value)}
      aria-pressed={density === value}
      className={`${CHIP_BASE} ${
        density === value ? 'bg-brand-soft font-semibold text-brand-ink' : 'text-fg-2 hover:text-fg'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div
      role="group"
      aria-label="Sűrűség"
      className="flex items-center gap-[2px] rounded-[9px] border border-border p-[3px]"
    >
      {chip('iroda', 'Iroda')}
      {chip('uzem', 'Üzem')}
    </div>
  )
}

/**
 * Az élő-frissítés (SSE) jelzője. Csak akkor renderel, ha NEM kapcsolódik —
 * egészséges kapcsolatnál semmi nem takar. A `ConnectionBanner` a teljes
 * szerver-kiesést jelzi (állandó sáv); ez itt a finomabb eset, amikor a REST
 * hívások mennek, de az SSE-folyam szakad (pl. proxy csak azt blokkolja).
 */
function SseJelzo() {
  const status = useSseStatus()
  if (status === 'connected') return null

  return (
    <span role="status" aria-live="polite" className="flex items-center gap-[6px] text-[12px] text-warn">
      <span className="h-[6px] w-[6px] flex-none rounded-full bg-warn" aria-hidden="true" />
      Élő frissítés szünetel — újracsatlakozás…
    </span>
  )
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme === 'dark'

  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      title={dark ? 'Világos téma' : 'Sötét téma'}
      aria-label={dark ? 'Váltás világos témára' : 'Váltás sötét témára'}
      className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-[9px] border border-border text-fg-2 transition-colors hover:bg-panel hover:text-fg"
    >
      {dark ? <Moon size={16} /> : <Sun size={16} />}
    </button>
  )
}

/**
 * Fejléc — 58 px, a canvas szerint: serif oldalcím, elválasztó, morzsa
 * (a menücsoport neve), majd jobbra a kereső, a sűrűség- és a téma-kapcsoló.
 */
export function TopBar({ onOpenSearch }: TopBarProps) {
  const { pathname } = useLocation()
  const title = titleForPath(pathname) || 'ProduktívPro'
  const group = groupLabelForPath(pathname)

  return (
    <header className="flex h-[var(--topbar-h)] flex-none items-center gap-[14px] border-b border-border bg-surface px-[22px]">
      <h1 className="truncate font-serif text-[19px] font-semibold tracking-[-0.01em] text-fg">{title}</h1>

      {group && (
        <>
          <div className="h-5 w-px flex-none bg-border" aria-hidden="true" />
          <span className="truncate text-[13px] text-fg-2">{group}</span>
        </>
      )}

      <div className="flex-1" />

      {onOpenSearch && (
        <button
          type="button"
          onClick={onOpenSearch}
          className="hidden h-[34px] w-[230px] items-center gap-2 rounded-[9px] border border-border bg-bg px-3 text-[13px] text-fg-2 transition-colors hover:text-fg md:flex"
        >
          <MagnifyingGlass size={15} />
          <span>Keresés…</span>
          <kbd className="num ml-auto rounded-[5px] border border-border px-[5px] py-px text-[10px]">⌘K</kbd>
        </button>
      )}

      <SseJelzo />
      <DensityToggle />
      <ThemeToggle />
    </header>
  )
}
