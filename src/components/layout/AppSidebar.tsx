import { CaretDown, Factory, SignOut } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import { useDensity } from '@/lib/density'
import { FRISSITES_PATH, useVanUjVerzio } from '@/lib/frissites'
import { type NavGroup, visibleNav } from '@/lib/navigation'
import { SEMMI_SZINT, useLevels } from '@/lib/permissions'
import { APP_VERSION } from '@/version'

/** Magyar szerepkör-felirat a felhasználó-blokkhoz. */
function roleLabel(role: string | undefined): string {
  if (role === 'admin') return 'Admin'
  if (role === 'operator') return 'Operátor'
  if (role === 'viewer') return 'Megfigyelő'
  return 'Vendég'
}

/** Monogram az avatarhoz — legfeljebb két betű. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
}

const ITEM_BASE =
  'flex w-full items-center gap-[10px] rounded-[8px] px-[10px] h-[var(--nav-h)] text-left transition-colors'
const SUB_BASE =
  'flex w-full items-center rounded-[8px] pl-[38px] pr-[10px] h-[calc(var(--nav-h)-2px)] text-left text-[length:var(--fs-sm)] transition-colors'

/**
 * A jelző-pötty: „itt van valami, amit érdemes megnézni". Márkaszín, nem piros —
 * egy elérhető frissítés hír, nem hiba. A képernyőolvasó a szöveget kapja.
 */
function Jelzes({ szoveg }: { szoveg: string }) {
  return (
    <span role="status" title={szoveg} className="ml-auto flex flex-none items-center">
      <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-brand" />
      <span className="sr-only">{szoveg}</span>
    </span>
  )
}

function TopLevelLink({ path, label, icon: IconCmp }: { path: string; label: string; icon: NavGroup['icon'] }) {
  return (
    <NavLink
      to={path}
      end={path === '/'}
      className={({ isActive }) =>
        `${ITEM_BASE} ${isActive ? 'bg-brand-soft font-semibold text-brand-ink' : 'text-fg-2 hover:bg-panel-2'}`
      }
    >
      <IconCmp size={18} />
      <span className="truncate">{label}</span>
    </NavLink>
  )
}

function Group({
  group,
  activeInside,
  jelzettPath,
}: {
  group: NavGroup & { items: NonNullable<NavGroup['items']> }
  activeInside: boolean
  /** A menüpont, amelyik jelzést kap — vagy `null`, ha nincs mit jelezni. */
  jelzettPath: string | null
}) {
  const [open, setOpen] = useState(activeInside)
  // A pötty ott van, ahol LÁTSZIK: csukott csoportnál a fejlécen (különben a
  // jelzés egy becsukott menü mögött maradna), nyitottnál magán a menüponton.
  const jelzesBenne = jelzettPath !== null && group.items.some((i) => i.path === jelzettPath)

  // Programozott navigáció (pl. link-kattintás egy másik csoportból) is
  // nyissa ki a célcsoportot — a kézi becsukás közben marad, mert ez csak
  // az `activeInside: true` irányban avatkozik be.
  useEffect(() => {
    if (activeInside) setOpen(true)
  }, [activeInside])

  return (
    <div className="flex flex-col gap-px">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`${ITEM_BASE} font-medium text-fg hover:bg-panel-2`}
      >
        <group.icon size={18} />
        <span className="truncate">{group.label}</span>
        {jelzesBenne && !open && <Jelzes szoveg="Új verzió érhető el" />}
        <CaretDown
          size={14}
          className={`${jelzesBenne && !open ? 'ml-[8px]' : 'ml-auto'} opacity-50 transition-transform ${open ? '' : '-rotate-90'}`}
        />
      </button>

      {open && (
        <div className="flex flex-col gap-px">
          {group.items.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              end
              className={({ isActive }) =>
                `${SUB_BASE} ${isActive ? 'bg-brand-soft font-semibold text-brand-ink' : 'text-fg-2 hover:bg-panel-2'}`
              }
            >
              <span className="truncate">{item.label}</span>
              {item.path === jelzettPath && <Jelzes szoveg="Új verzió érhető el" />}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * Oldalsáv — 248 px, a canvas szerint: brand-blokk verzióval, szerepkör
 * szerint szűrt navigáció, alul a felhasználó és a kijelentkezés.
 *
 * A menü tartalmát KIZÁRÓLAG a `visibleNav(role, levels)` adja — nincs második
 * jogosultsági lista (spec 5.5, kétrétegű védés). A `levels` a SZERVERTŐL jön
 * (`/permissions/me`), tehát a menü nem mutathat olyat, amit a szerver tilt.
 * Amíg a válasz nincs meg (`null`), a menü ZÁRVA BUKIK: az erőforráshoz
 * kötött pontok rejtve maradnak, nem villannak fel és pattannak vissza (F9).
 */
export function AppSidebar() {
  const { pathname } = useLocation()
  const auth = useAuth()
  const { density } = useDensity()
  const levels = useLevels()
  const groups = visibleNav(auth.user?.role ?? null, levels ?? SEMMI_SZINT)
  // Csak adminnak kérdez és csak admin menüjében van ilyen pont (ld. a hookot).
  const jelzettPath = useVanUjVerzio() ? FRISSITES_PATH : null

  return (
    <aside className="flex h-full w-[var(--sidebar-w)] flex-none flex-col border-r border-border bg-panel">
      <div className="flex items-center gap-[10px] border-b border-border px-[14px] py-[15px]">
        <div className="flex h-8 w-8 flex-none items-center justify-center rounded-[9px] bg-brand">
          <Factory size={18} weight="bold" color="var(--accent-fg)" />
        </div>
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-serif text-[17px] font-semibold tracking-[-0.012em] text-fg">
            ProduktívPro
          </span>
          <span className="num text-[10px] text-fg-2">{APP_VERSION}</span>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-px overflow-y-auto px-2 py-[10px]">
        {groups.map((g) =>
          g.items ? (
            <Group
              key={g.key}
              group={g as NavGroup & { items: NonNullable<NavGroup['items']> }}
              activeInside={g.items.some((i) => i.path === pathname)}
              jelzettPath={jelzettPath}
            />
          ) : (
            <TopLevelLink key={g.key} path={g.path!} label={g.label} icon={g.icon} />
          ),
        )}
      </nav>

      <div className="flex items-center gap-[10px] border-t border-border px-[14px] py-[11px]">
        <div className="num flex h-[30px] w-[30px] flex-none items-center justify-center rounded-full border border-border-2 bg-panel-2 text-[11px] text-fg-2">
          {initials(auth.user?.name ?? '?')}
        </div>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-[13px] font-medium text-fg">
            {auth.user?.name ?? 'Nincs bejelentkezve'}
          </span>
          <span className="truncate text-[11px] text-fg-2">
            {roleLabel(auth.user?.role)} · {density === 'uzem' ? 'Üzem' : 'Iroda'}
          </span>
        </div>
        {auth.user && auth.status !== 'bypass' && (
          <button
            type="button"
            onClick={() => void auth.logout()}
            title="Kijelentkezés"
            aria-label="Kijelentkezés"
            className="ml-auto flex h-8 w-8 flex-none items-center justify-center rounded-[8px] text-fg-2 transition-colors hover:bg-panel-2 hover:text-fg"
          >
            <SignOut size={16} weight="bold" />
          </button>
        )}
      </div>
    </aside>
  )
}
