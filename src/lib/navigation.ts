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
 *
 * SZABÁLY (8. terv 3. feladata): a `roles` mellé az elemek megkapják, MELYIK
 * szerver-erőforrást használják (`resource`). A menü ebből és a szervertől
 * kapott szintekből számol (`visibleNav`), tehát nem lehet olyan menüpont,
 * amit a szerver úgyis 403-cal utasítana el. Aminek nincs `resource`-a, az
 * vagy még üres oldal, vagy csak kódolt adminjoggal védett végpontot hív.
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
import { levelAllows, type PermissionResource, type RoleLevels } from '@produktivpro/contracts'
import type { UserRole } from '@/lib/auth'

export interface NavItem {
  path: string
  label: string
  roles: UserRole[]
  /** Az oldal fő szerver-erőforrása (a jogosultság-mátrix sora). */
  resource?: PermissionResource
}

export interface NavGroup {
  key: string
  label: string
  icon: Icon
  roles: UserRole[]
  /** Almenü nélküli fő elemnél. */
  path?: string
  /** Almenü nélküli fő elem erőforrása. */
  resource?: PermissionResource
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
      { path: '/jelenlet/napi', label: 'Napi lista', roles: A, resource: 'attendance' },
      // Admin bárkiét, operátor CSAK a sajátját — a backend az employeeId-t a
      // JWT-ből veszi, nem a kérésből (spec 5.5).
      { path: '/jelenlet/havi-iv', label: 'Havi ív', roles: AO, resource: 'attendance' },
      { path: '/jelenlet/szabadsagok', label: 'Szabadságok', roles: AO, resource: 'leave' },
    ],
  },
  {
    key: 'rendelesek',
    label: 'Rendelések',
    icon: ClipboardText,
    roles: AV,
    items: [
      { path: '/rendelesek', label: 'Rendelések', roles: AV, resource: 'orders' },
      { path: '/rendelesek/vevok', label: 'Vevők', roles: A, resource: 'customers' },
      { path: '/rendelesek/termekek', label: 'Termékek', roles: A, resource: 'products' },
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
      { path: '/dokumentumok/szallitolevel', label: 'Szállítólevél / CMR', roles: A, resource: 'pdf-document' },
      // Az etikett a MŰHELYÉ — saját erőforrás, ami nem nyitja meg a listákat.
      { path: '/dokumentumok/etikett', label: 'Etikett', roles: AO, resource: 'pdf-label' },
      { path: '/dokumentumok/urlapok', label: 'Kitöltendő űrlapok', roles: A, resource: 'pdf-document' },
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
      { path: '/beallitasok/felhasznalok', label: 'Felhasználók', roles: A, resource: 'users' },
      { path: '/beallitasok/sablonok', label: 'Sablonok', roles: A, resource: 'templates' },
      { path: '/beallitasok/munkanaptar', label: 'Munkanaptár', roles: A, resource: 'settings' },
      { path: '/beallitasok/jogosultsagok', label: 'Jogosultságok', roles: A, resource: 'settings' },
      { path: '/beallitasok/riportok', label: 'Riportok', roles: A },
      { path: '/beallitasok/mentett', label: 'Mentett fájlok', roles: A },
      { path: '/beallitasok/lomtar', label: 'Lomtár', roles: A },
    ],
  },
]

/**
 * Minden menüpont laposan — a csoport nélküli elemek is elemként. Ez az
 * EGYETLEN hely, ahol a NAV lapítása történik — a `main.tsx` route-építése
 * és a fejléc-cím/morzsa is ezt hívja, nem másolja.
 */
export function flatNav(): NavItem[] {
  return NAV.flatMap(
    (g) => g.items ?? [{ path: g.path!, label: g.label, roles: g.roles, resource: g.resource }],
  )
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

/**
 * A szerepkör számára látható menü. KÉT feltétel ÉS-kapcsolata: a kódolt
 * `roles` halmaz ÉS a szervertől kapott szint (`levels`) — utóbbi csak
 * elvehet. Az üresre szűkült csoport eltűnik, nem marad üres nyíl.
 */
export function visibleNav(role: UserRole | null, levels: RoleLevels): NavGroup[] {
  const lathato = (item: { roles: UserRole[]; resource?: PermissionResource }): boolean =>
    (role === null || item.roles.includes(role)) &&
    (item.resource === undefined || levelAllows(levels[item.resource], 'read'))

  return NAV.filter((g) => role === null || g.roles.includes(role))
    .map((g) => (g.items ? { ...g, items: g.items.filter(lathato) } : g))
    .filter((g) => (g.items ? g.items.length > 0 : lathato(g)))
}

/** A fejléc oldalcíme. */
export function titleForPath(pathname: string): string {
  return flatNav().find((i) => i.path === pathname)?.label ?? ''
}

/** A fejléc morzsája: melyik csoportban vagyunk (almenü nélküli elemnél üres). */
export function groupLabelForPath(pathname: string): string {
  const group = NAV.find((g) => g.items?.some((i) => i.path === pathname))
  return group?.label ?? ''
}
