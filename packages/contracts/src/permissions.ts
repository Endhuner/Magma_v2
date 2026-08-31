/**
 * Szerepenként állítható, ERŐFORRÁS-szintű hozzáférés — a szerver és a
 * felület KÖZÖS szótára (8. terv 3. feladata).
 *
 * Miért erőforrás- és nem képernyő-szintű? Mert a szerver erőforrásokat véd,
 * egy képernyő pedig többet is használ: a Rendelések oldal a `orders` mellett
 * a `customers` és a `products` listáját is lekéri. Képernyő-szintű
 * jogosultságból nem lehet visszafejteni, mit adhat ki egy végpont — a menü
 * elrejtése önmagában csak látszat lenne.
 *
 * KEMÉNY SZABÁLY: az `admin` NEM konfigurálható — mindig teljes jogú. Enélkül
 * egy elmentett beállítással ki lehetne zárni magunkat a saját rendszerünkből.
 * Ezt a séma (`apps/api/src/lib/permissions.ts`, `.strict()`) és a beállító
 * képernyő is kikényszeríti, nem csak ez a megjegyzés.
 *
 * KEMÉNY SZABÁLY (zárva bukás): ami nincs KIFEJEZETTEN megadva a tárolt
 * beállításban, az `none`. A hiányzó/ismeretlen érték SOHA nem jelent
 * hozzáférést. Az alapértelmezés csak akkor él, ha a beállítás-sor még nem
 * született meg (`DEFAULT_ROLE_PERMISSIONS`).
 */

/** Az egy-egy végpont-családot fedő erőforrások. Bővítés: ld. a fájl végét. */
export const PERMISSION_RESOURCES = [
  'customers',
  'products',
  'orders',
  'users',
  'templates',
  'attendance',
  'leave',
  'settings',
  'pdf',
] as const

export type PermissionResource = (typeof PERMISSION_RESOURCES)[number]

/** `none` → semmi, `read` → csak GET, `write` → minden. */
export const PERMISSION_LEVELS = ['none', 'read', 'write'] as const

export type PermissionLevel = (typeof PERMISSION_LEVELS)[number]

/** Az `admin` szándékosan hiányzik: nem állítható (ld. a fájl fejlécét). */
export const CONFIGURABLE_ROLES = ['operator', 'viewer'] as const

export type ConfigurableRole = (typeof CONFIGURABLE_ROLES)[number]

/** Egy szerep TELJES, feloldott szintlistája — minden erőforrásra van érték. */
export type RoleLevels = Record<PermissionResource, PermissionLevel>

/** A tárolt beállítás alakja (`app_settings` / `role-permissions`). */
export type RolePermissions = Record<ConfigurableRole, Partial<RoleLevels>>

/** A beállítás kulcsa az `app_settings` táblában. */
export const ROLE_PERMISSIONS_KEY = 'role-permissions'

/**
 * ALAPLÁTHATÓSÁG — a felhasználó kérése („legyen egy alapláthatóság a két
 * felhasználó típusra"). A mai szerep-mátrixot tükrözi: az operátor a
 * jelenlét-modulban dolgozik, a megtekintő a rendeléseket nézi.
 *
 * FONTOS: ez csak a FELSŐ korlát felének a fele — a mátrix mellett a kézzel
 * írt szerep-őrök (`requireRole('admin')`) is állnak, és a kettő ÉS-kapcsolat.
 * A mátrix soha nem AD jogot, csak elvesz: az operátor `attendance: 'write'`
 * beállítással sem látja a Napi listát, mert az adminjogot kér.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<ConfigurableRole, RoleLevels> = {
  operator: {
    customers: 'none',
    products: 'none',
    orders: 'none',
    users: 'none',
    templates: 'none',
    // Bélyegzés és a saját havi ív — az offline bélyegzés POST, ezért `write`.
    attendance: 'write',
    // Szabadságkérelmet beadni POST, tehát `write`; dönteni továbbra is admin.
    leave: 'write',
    // A naptár és a pótlék-szorzók üzemi közismeret (ld. routes/settings.ts).
    settings: 'read',
    // Etikett-nyomtatás (a NAV Dokumentumok csoportja operátornak is látszik).
    //
    // FIGYELEM (biztonsági vizsgálat, F1): ez CSAK a nyomtatás-képesség — a
    // `pdf` szint önmagában semmit nem ad ki. A dokumentum tartalmát az
    // adja, amit a hívó amúgy is olvashat: a szerver a fajta által olvasott
    // erőforrásokra is kér `read`-et (`apps/api/src/routes/pdf.ts`), ezért az
    // alapértelmezett operátor MA egyetlen fajtát sem tud legenerálni. Ha
    // kell neki az etikett, az admin adja meg hozzá az `orders`, `products`,
    // `customers` és `templates` olvasást — tudva, hogy azzal a listákat is
    // megnyitja. Ez szándékos: a papír kiadja azok tartalmát.
    pdf: 'read',
  },
  viewer: {
    // A Rendelések képernyő a vevő- és termékválasztóhoz mindkét listát kéri.
    customers: 'read',
    products: 'read',
    orders: 'read',
    users: 'none',
    templates: 'none',
    attendance: 'none',
    leave: 'none',
    settings: 'read',
    pdf: 'none',
  },
}

/** Magyar feliratok a beállító képernyőnek — egy helyen, a listával együtt. */
export const PERMISSION_RESOURCE_LABELS: Record<
  PermissionResource,
  { label: string; hint: string }
> = {
  customers: { label: 'Vevők', hint: 'Vevőtörzs és a rendelés-űrlap vevőválasztója' },
  products: { label: 'Termékek', hint: 'Terméktörzs és a rendelés-űrlap termékválasztója' },
  orders: { label: 'Rendelések', hint: 'Rendelés-lista és -szerkesztés' },
  users: { label: 'Dolgozók', hint: 'Dolgozói törzsadat (a PIN-kezelés mindig adminjog)' },
  templates: { label: 'Sablonok', hint: 'Dokumentum-sablonok és verzióik' },
  attendance: { label: 'Jelenlét', hint: 'Havi ív, offline bélyegzés, export (a Napi lista adminjog)' },
  leave: { label: 'Szabadságok', hint: 'Kérelmek listája és beadása (a döntés adminjog)' },
  settings: { label: 'Beállítások', hint: 'Munkanaptár és pótlék-szorzók (írás mindig adminjog)' },
  pdf: { label: 'Dokumentum-nyomtatás', hint: 'Szállítólevél, CMR, etikett PDF-generálása' },
}

/**
 * Egy szerep FELOLDOTT szintlistája a tárolt (már validált) beállításból.
 *
 * Zárva bukás: amit a tárolt beállítás nem mond ki, az `none`. Így egy
 * későbbi verzióban felvett erőforrás sem lesz némán engedélyezett, amíg az
 * admin ki nem mondja.
 */
export function levelsFor(stored: RolePermissions, role: ConfigurableRole): RoleLevels {
  const configured = stored[role]
  return Object.fromEntries(
    PERMISSION_RESOURCES.map((resource) => [resource, configured[resource] ?? 'none']),
  ) as RoleLevels
}

/** `write` mindenre — az admin feloldott listája (sosem a tárolt beállításból). */
export function fullLevels(): RoleLevels {
  return Object.fromEntries(
    PERMISSION_RESOURCES.map((resource) => [resource, 'write' as PermissionLevel]),
  ) as RoleLevels
}

/** Elég-e a `level` a kért művelethez. `write` mindent fed, `read` csak olvasást. */
export function levelAllows(level: PermissionLevel, need: 'read' | 'write'): boolean {
  return need === 'read' ? level !== 'none' : level === 'write'
}
