/**
 * Navigációs konfiguráció — az EGYETLEN igazságforrás a menüről, az
 * útvonalakról és a szerepkör-jogosultságokról. Az oldalsáv, a fejléc-cím és
 * a route-őrök is innen dolgoznak.
 *
 * Ami a v3.5.1-hez képest KIKERÜLT:
 *   - a `TAB_TO_PATH` legacy fül→útvonal híd és a `pathForTab` / `tabForPath`
 *     párja (spec 3.5). A `?tab=` query-s Sablonok-fülek valódi útvonalak.
 *
 * Ami BEKERÜLT:
 *   - a Jelenlét csoport NÉGY eleme (Kioszk, Napi lista, Havi ív,
 *     Szabadságok) a spec 5.5 hozzáférési mátrixával.
 *
 * SZABÁLY (kétrétegű védés): a NAV `roles` halmaza és a route-guard `allowed`
 * halmaza egyeznie kell, és a backend `permissions` külön is véd. Ez a fájl
 * csak a felület felét adja — jogosultságot NEM ad.
 */
import type { Icon } from '@phosphor-icons/react'
import {
  ClipboardText,
  Clock,
  CurrencyEur,
  Factory,
  Files,
  Gear,
  Package,
  SquaresFour,
  Tag,
  Truck,
} from '@phosphor-icons/react'
import type { UserRole } from '@/lib/auth'

export interface NavItem {
  path: string
  label: string
  roles: UserRole[]
}

export interface NavGroup {
  key: string
  label: string
  icon: Icon
  roles: UserRole[]
  /** Almenü nélküli fő elemnél. */
  path?: string
  /** Almenüs fő elemnél. */
  items?: NavItem[]
}

const ALL: UserRole[] = ['admin', 'operator', 'viewer']
const AO: UserRole[] = ['admin', 'operator']
const AV: UserRole[] = ['admin', 'viewer']
const A: UserRole[] = ['admin']

export const NAV: NavGroup[] = [
  { key: 'attekintes', label: 'Áttekintés', icon: SquaresFour, roles: AV, path: '/' },
  {
    key: 'gyartas',
    label: 'Gyártás',
    icon: Factory,
    roles: ALL,
    items: [
      { path: '/gyartas', label: 'Élő gyártás', roles: ALL },
      { path: '/gyartas/tervezes', label: 'Gyártástervezés', roles: ALL },
      { path: '/gyartas/elozmenyek', label: 'Gyártás előzmények', roles: AO },
      { path: '/gyartas/gepek', label: 'Gépek', roles: AO },
      { path: '/gyartas/karbantartas', label: 'Karbantartás', roles: AO },
    ],
  },
  {
    key: 'jelenlet',
    label: 'Jelenlét',
    icon: Clock,
    roles: AO,
    items: [
      { path: '/jelenlet', label: 'Kioszk', roles: AO },
      // Mások munkaideje HR-adat — a Napi lista csak adminnak (spec 5.5).
      { path: '/jelenlet/napi', label: 'Napi lista', roles: A },
      // Admin bárkiét, operátor CSAK a sajátját — a backend az employeeId-t a
      // JWT-ből veszi, nem a kérésből (spec 5.5).
      { path: '/jelenlet/havi-iv', label: 'Havi ív', roles: AO },
      { path: '/jelenlet/szabadsagok', label: 'Szabadságok', roles: AO },
    ],
  },
  {
    key: 'rendelesek',
    label: 'Rendelések',
    icon: ClipboardText,
    roles: AV,
    items: [
      { path: '/rendelesek', label: 'Rendelések', roles: AV },
      { path: '/rendelesek/vevok', label: 'Vevők', roles: A },
      { path: '/rendelesek/termekek', label: 'Termékek', roles: A },
    ],
  },
  {
    key: 'keszlet',
    label: 'Készlet',
    icon: Package,
    roles: ALL,
    items: [
      { path: '/keszlet', label: 'Készlet', roles: ALL },
      { path: '/keszlet/anyaglista', label: 'Anyaglista', roles: AO },
      { path: '/keszlet/eszkozlista', label: 'Eszközlista', roles: AO },
    ],
  },
  { key: 'szallitas', label: 'Szállítás', icon: Truck, roles: ALL, path: '/szallitas' },
  {
    key: 'dokumentumok',
    label: 'Dokumentumok',
    icon: Files,
    roles: AO,
    items: [
      { path: '/dokumentumok/szallitolevel', label: 'Szállítólevél / CMR', roles: A },
      { path: '/dokumentumok/etikett', label: 'Etikett', roles: AO },
      { path: '/dokumentumok/urlapok', label: 'Kitöltendő űrlapok', roles: A },
    ],
  },
  {
    key: 'arajanlat',
    label: 'Árajánlat',
    icon: CurrencyEur,
    roles: A,
    items: [
      { path: '/arajanlat', label: 'Ajánlatok', roles: A },
      { path: '/arajanlat/kalkulator', label: 'Kalkulátor', roles: A },
      { path: '/arajanlat/anyagarak', label: 'Anyagárak', roles: A },
    ],
  },
  { key: 'aktualis-arak', label: 'Aktuális árak', icon: Tag, roles: A, path: '/aktualis-arak' },
  {
    key: 'beallitasok',
    label: 'Beállítások',
    icon: Gear,
    roles: A,
    items: [
      { path: '/beallitasok/felhasznalok', label: 'Felhasználók', roles: A },
      { path: '/beallitasok/sablonok', label: 'Sablonok', roles: A },
      { path: '/beallitasok/munkanaptar', label: 'Munkanaptár', roles: A },
      { path: '/beallitasok/riportok', label: 'Riportok', roles: A },
      { path: '/beallitasok/mentett', label: 'Mentett fájlok', roles: A },
      { path: '/beallitasok/lomtar', label: 'Lomtár', roles: A },
    ],
  },
]

/** Minden menüpont laposan — a csoport nélküli elemek is elemként. */
function flatItems(): NavItem[] {
  return NAV.flatMap((g) => g.items ?? [{ path: g.path!, label: g.label, roles: g.roles }])
}

/**
 * Szabad-e a szerepkörnek ez az útvonal.
 * `null` szerep = bypass mód (nincs backend) → mindent szabad.
 * Nem-nav útvonalra `true`, azt a `*` route kezeli.
 */
export function canAccess(role: UserRole | null, pathname: string): boolean {
  if (role === null) return true
  const item = flatItems().find((i) => i.path === pathname)
  if (!item) return true
  return item.roles.includes(role)
}

/** Létezik-e ez az útvonal a NAV-ban (menüből elérhető oldal). */
export function isKnownPath(pathname: string): boolean {
  return flatItems().some((i) => i.path === pathname)
}

/**
 * A szerepkör kezdőoldala.
 *
 * ponytail: az operátor most a Kioszkra érkezik, mert ebben a szeletben a
 * Jelenlét az egyetlen kész modul. Amikor a Gyártás UI-ja elkészül, ez
 * `/gyartas`-ra vált vissza (a v3.5.1 viselkedése).
 */
export function defaultPathFor(role: UserRole | null): string {
  return role === 'operator' ? '/jelenlet' : '/'
}

/** A szerepkör számára látható menü — a csoportok elemei is szűrve. */
export function visibleNav(role: UserRole | null): NavGroup[] {
  if (role === null) return NAV
  return NAV.filter((g) => g.roles.includes(role)).map((g) =>
    g.items ? { ...g, items: g.items.filter((i) => i.roles.includes(role)) } : g,
  )
}

/** A fejléc oldalcíme. */
export function titleForPath(pathname: string): string {
  return flatItems().find((i) => i.path === pathname)?.label ?? ''
}

/** A fejléc morzsája: melyik csoportban vagyunk (almenü nélküli elemnél üres). */
export function groupLabelForPath(pathname: string): string {
  const group = NAV.find((g) => g.items?.some((i) => i.path === pathname))
  return group?.label ?? ''
}
