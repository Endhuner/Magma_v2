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
  // A nyomtatás KÉT erőforrás, nem egy (2. kör, F1 utókövetése). Ld. a
  // `KIND_READS` táblát (`apps/api/src/lib/templateRender.ts`) a pontos
  // szabályért fajtánként.
  'pdf-label',
  'pdf-document',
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
    // Etikett-nyomtatás — a műhely MA IS ezt csinálja, a doboz- és
    // raklapcímkét ott nyomtatják, ahol a dobozt lezárják. Ez KÉPESSÉG-jog:
    // a címke-út belső olvasásait MAGA a művelet engedi meg, nem kell
    // mellé `orders`/`products`/`customers` lista-jog (ld. `KIND_READS`).
    'pdf-label': 'read',
    // Szállítólevél és CMR: a vevő TELJES CÍME és ADÓSZÁMA van rajtuk.
    // Marad a szigorú szabály — `pdf-document` ÉS `orders` ÉS `customers`
    // olvasás —, és alapból egyik sincs meg az operátornak.
    'pdf-document': 'none',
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
    'pdf-label': 'none',
    'pdf-document': 'none',
  },
}

/**
 * ÖRÖKÖLT KULCS-LEKÉPZÉS — a régi, egyetlen `pdf` erőforrás átvezetése.
 *
 * A `pdf` erőforrás kettévált (`pdf-label` + `pdf-document`). Egy korábban
 * elmentett mátrixban viszont még `pdf` áll, amit az új séma `.strict()`-je
 * ismeretlen kulcsként 400-zal dobna — a szerver oldalon ez ZÁRVA BUKÁST
 * (mindenre `none`) jelentene, vagyis egy verziófrissítés némán elvenné az
 * operátortól a címke-nyomtatást is.
 *
 * A LEKÉPZÉS a BIZTONSÁGOSABB olvasat, nem a kényelmesebb:
 *
 *     pdf: 'read' | 'write'  →  pdf-label: ugyanaz,  pdf-document: 'none'
 *     pdf: 'none'            →  pdf-label: 'none',   pdf-document: 'none'
 *
 * Indoklás: a régi `pdf: 'read'` a KÜLSŐ kapu volt, a tényleges kiadást a
 * mellé kért `orders`/`customers` olvasás döntötte el. Az új `pdf-document`
 * viszont már ÖNMAGÁBAN is jogot ad a szigorú páros mellett — ezért azt nem
 * osztjuk ki automatikusan, csak az admin kézzel. A címke ellenben pont az,
 * amiért a `pdf` be volt kapcsolva.
 *
 * A KIFEJEZETTEN megadott új kulcs mindig nyer: ha a tárolt sorban már van
 * `pdf-label`, a `pdf` értéke nem írja felül.
 *
 * Tiszta függvény (nincs I/O), hogy a leképzés önmagában is mérhető legyen.
 */
export function migrateLegacyPdfKey(stored: unknown): unknown {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return stored
  const out: Record<string, unknown> = {}
  for (const [role, raw] of Object.entries(stored as Record<string, unknown>)) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || !('pdf' in raw)) {
      out[role] = raw
      continue
    }
    const { pdf, ...tobbi } = raw as Record<string, unknown>
    out[role] = {
      ...tobbi,
      // Csak akkor lépünk, ha a régi érték értelmezhető szint — különben a
      // séma amúgy is elutasítja, és a zárva bukás a helyes válasz.
      'pdf-label': tobbi['pdf-label'] ?? (pdf === 'read' || pdf === 'write' ? pdf : 'none'),
      'pdf-document': tobbi['pdf-document'] ?? 'none',
    }
  }
  return out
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
  'pdf-label': {
    label: 'Etikett-nyomtatás',
    hint: 'Doboz- és raklapcímke. Önmagában elég hozzá — a lista-jogokat NEM nyitja meg.',
  },
  'pdf-document': {
    label: 'Szállítólevél / CMR',
    hint: 'A vevő teljes címével és adószámával. Mellé „Rendelések" és „Vevők" olvasás is kell.',
  },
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
