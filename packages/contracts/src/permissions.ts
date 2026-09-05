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
 *
 * MIT TESZ A MÁTRIX PONTOSAN (javítva, 4.1.1). Itt korábban az állt, hogy „a
 * mátrix SOHA nem ad jogot, csak elvesz". Ez HAMIS volt, és semmi nem őrizte.
 * A valóság kétféle:
 *
 *   - Ahol a szerveren KÉZZEL ÍRT szerep-őr is áll (`requireRole(...)`, illetve
 *     a `crudFactory` `permissions` blokkja), ott a kettő ÉS-kapcsolat, és a
 *     mátrix tényleg csak SZŰKÍT. Ezek a korlátok a `CODED_CAPS` táblában
 *     vannak kimondva, és a `permissions.test.ts` végpontonként MÉRI őket.
 *   - Ahol NINCS ilyen őr — `orders`, `customers`, `products`, `pdf-label`,
 *     `pdf-document` —, ott a mátrix az EGYETLEN kapu, tehát valóban AD jogot.
 *     Ez SZÁNDÉKOS: a felhasználó kérése az, hogy az admin be tudja kapcsolni
 *     az operátornak a rendeléseket. Ezért van ezeknél az alapérték zárva, és
 *     ezért kell minden ilyen kapcsolónak a felületen is látszania — menüben
 *     (`visibleNav`) és az írás-vezérlőkön (`useCanWrite`).
 */

/** Az egy-egy végpont-családot fedő erőforrások. Bővítés: ld. a fájl végét. */
export const PERMISSION_RESOURCES = [
  'customers',
  'products',
  'orders',
  // A gyártás-modul három sora (9. terv, 58. döntés): élő gyártás + műszak,
  // géptervezés, gép-törzs + karbantartás.
  'production',
  'production-planning',
  'machines',
  // A készlet-modul két sora (10. terv, 60.+63. döntés): késztermék-készlet
  // (polc, bevét, alapanyag-tároló) és az anyag-törzslista.
  'inventory',
  'materials',
  // A szállítás-modul sora (10. terv 3. feladat): szállítólevél és CMR —
  // lista, kiállítás, törlés. A kiállítás = write ezen a soron.
  'delivery-notes',
  // Az árazás-modul sora (11. terv, 68. döntés): vevői árlisták, az Árak
  // képernyő, a rendelés ár-oszlopai és a darabár-kalkulátor.
  'price-lists',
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
 * FONTOS: ahol van kézzel írt szerep-őr, ott a kettő ÉS-kapcsolat — az
 * operátor `attendance: 'write'` beállítással sem látja a Napi listát, mert az
 * adminjogot kér (`CODED_CAPS` és a fájl fejléce). Ahol nincs, ott ez a
 * táblázat az egyetlen kapu — ezért van itt minden kereskedelmi erőforrás
 * ZÁRVA az operátornál.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<ConfigurableRole, RoleLevels> = {
  operator: {
    customers: 'none',
    products: 'none',
    orders: 'none',
    // FIGYELEM (rögzített hozzáférés-szabály): a `production: write` SZÁNDÉKOS
    // eltérés a kereskedelmi erőforrások zárva-indul elvétől — a műszakrögzítés
    // az operátor napi munkája, zárva indítani azt jelentené, hogy az élesítés
    // napján senki nem tud műszakot rögzíteni. A felhasználó 2026-09-02-én
    // kifejezetten jóváhagyta (58. döntés). A műszak-törlés és a
    // selejt-módosítás így is kódolt adminjog (CODED_CAPS.production).
    production: 'write',
    'production-planning': 'read',
    machines: 'read',
    // FIGYELEM (rögzített hozzáférés-szabály, 10. terv): a `read` alapérték
    // ELTÉRÉS a kereskedelmi „zárva indul" elvtől — a v3 /keszlet minden
    // szerepnek látszott, a műhely a polcot nézi; az Anyaglista a v3-ban
    // admin+operátor volt. Írás (bevét/leltár/anyag-művelet/hely) alapból
    // csak admin, a mátrixban megnyitható. A felhasználó a terv-review-ban
    // hagyta jóvá (60.+63. döntés).
    inventory: 'read',
    materials: 'read',
    // A jegy kereskedelmi papír (vevő-cím, adószám) → az operátornak zárva
    // indul; a mátrixban megnyitható.
    'delivery-notes': 'none',
    // PÉNZÜGYI ADAT: a vevői szerződéses darabár és munkadíj. Ez a sor a
    // szigorú „zárva indul" elvet KÖVETI — nincs v3-örökség, ami eltérést
    // indokolna: a v3 menüje is admin-only volt (68. döntés).
    'price-lists': 'none',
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
    // Megfigyelő mód: az élő gyártást és a tervezőt nézheti, a gép-törzs
    // (fotókkal, karbantartási naplóval) viszont nem az irodáé (58. döntés).
    production: 'read',
    'production-planning': 'read',
    machines: 'none',
    // A megtekintő a v3-ban látta a /keszlet listát (read — eltérés a
    // zárva-indul elvtől, mint fent); az Anyaglista viszont nem az irodáé.
    inventory: 'read',
    materials: 'none',
    // FIGYELEM (rögzített hozzáférés-szabály, 10. terv 3. feladat): a `read`
    // alapérték ELTÉRÉS a szigorú zárva-indul elvtől — a megtekintő a v3-ban
    // látta a /szallitas listát, és a vevő-adatokat ma is olvassa
    // (`customers: read`); a read csak a saját adatai új vetülete. Ha
    // szigorúbb kell, itt `none`-ra állítandó.
    'delivery-notes': 'read',
    // PÉNZÜGYI ADAT — ld. az operátor sorát: mindkét szerepnél zárva indul.
    'price-lists': 'none',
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

/**
 * KÓDOLT KORLÁT — ahol a szerveren kézzel írt szerep-őr (`requireRole`) is áll,
 * és a mátrix ezért nem nyithat meg mindent, akárhogy állítják.
 *
 * A `max` a legmagasabb szint, amelyen a mátrix-kapcsoló még AD valamit; a
 * fölötte lévő szint az állítható szerepeknek semmit nem nyit. A `max: 'write'`
 * sor (attendance, leave) NEM szint-zár, hanem FELÜLET-korlát: a write is
 * valódi jogot ad (bélyegzés, kérelem-beadás), de az erőforrás admin-felülete
 * — a `reason`-ben nevesítve — a mátrix bármely állásában zárva marad.
 *
 * Ez a tábla váltja fel a korábbi (hamis) doksi-mondatot. Két dolgot ad:
 *
 *   1. a Jogosultságok képernyő LETILTOTTAN mutatja a korlát fölötti szinteket,
 *      és minden cap-soron kiírja az indoklást — így nem marad néma kapcsoló,
 *      ami látszólag nem csinál semmit (8. visszajelzési pont),
 *   2. az `apps/api/src/lib/permissions.test.ts` `KAPU_PROBA` blokkja MINDEN
 *      sorát megméri a valódi végpontokon, és teljességet is állít — új sor
 *      teszt nélkül nem kerülhet be, tehát a szabály nem tud némán elrohadni.
 *
 * Ami NINCS a táblában, ott a mátrix az EGYETLEN kapu (`orders`, `customers`,
 * `products`, `inventory`, `materials`, `delivery-notes`, `price-lists`,
 * `pdf-label`, `pdf-document`) — ott a kapcsoló valódi jogot ad, és ezt a menü
 * is követi.
 */
export const CODED_CAPS: Partial<
  Record<PermissionResource, { max: PermissionLevel; reason: string }>
> = {
  users: {
    max: 'none',
    reason:
      'A dolgozói törzs minden végpontja adminjogot kér (routes/users.ts) — ez a sor az állítható szerepeknél nem nyit meg semmit.',
  },
  templates: {
    max: 'read',
    reason:
      'Sablont létrehozni, módosítani és törölni csak admin tud (routes/templates.ts). Az olvasás viszont valódi: a szállítólevél-nyomtatás előfeltétele.',
  },
  settings: {
    max: 'read',
    reason: 'A beállítások írása mindig adminjog (PUT /settings/:key).',
  },
  // 4.3.1 (P4): korábban ez a két sor HIÁNYZOTT, és a fenti záró mondat
  // hamisan állította, hogy náluk a mátrix az egyetlen kapu — miközben az
  // operátor `attendance: write` mellett is 403-at kapott a Napi listára.
  attendance: {
    max: 'write',
    reason:
      'Az írás a bélyegzésre és a SAJÁT havi ívre szól (a lekérés dolgozónként önmagára szűkül). A Napi lista, a sávok szerkesztése/törlése és az export mindig adminjog (routes/attendance.ts, attendanceExport.ts) — mások munkaideje HR-adat.',
  },
  leave: {
    max: 'write',
    reason:
      'Az írás a kérelem beadására és a lista olvasására szól. A döntés (jóváhagyás/elutasítás, PATCH /leave/:id) mindig adminjog (routes/leave.ts).',
  },
  production: {
    max: 'write',
    reason:
      'Az írás a műszak- és selejtrögzítésre szól. Műszak törlése, selejt módosítása és törlése mindig adminjog (routes/production.ts) — a rögzített termelési tény utólagos átírása ellenőrzött művelet.',
  },
}

/** Engedi-e a kódolt felső korlát ezt a szintet az állítható szerepeknek. */
export function capAllows(resource: PermissionResource, level: PermissionLevel): boolean {
  const cap = CODED_CAPS[resource]
  return cap === undefined || PERMISSION_LEVELS.indexOf(level) <= PERMISSION_LEVELS.indexOf(cap.max)
}

/** Magyar feliratok a beállító képernyőnek — egy helyen, a listával együtt. */
export const PERMISSION_RESOURCE_LABELS: Record<
  PermissionResource,
  { label: string; hint: string }
> = {
  customers: {
    label: 'Vevők',
    hint: 'Olvasás: a rendelés-űrlap vevőválasztója. Írás: a Vevők képernyő (vevőtörzs szerkesztése) — a menüpont ettől jelenik meg.',
  },
  products: {
    label: 'Termékek',
    hint: 'Olvasás: a rendelés-űrlap termékválasztója. Írás: a Termékek képernyő (terméktörzs szerkesztése) — a menüpont ettől jelenik meg.',
  },
  orders: {
    label: 'Rendelések',
    hint: 'Olvasás: a Rendelések menüpont és a lista. Írás: az Új rendelés, a Mentés és a Törlés.',
  },
  production: {
    label: 'Gyártás',
    hint: 'Élő gyártás, műszak- és selejtrögzítés, előzmények. Írás: a műszakrögzítés — az operátor napi munkája (58. döntés). Műszak törlése és selejt módosítása/törlése mindig adminjog.',
  },
  'production-planning': {
    label: 'Gyártástervezés',
    hint: 'Gépkártyák és sorrend. Olvasás: megfigyelő mód. Írás: a drag&drop hozzárendelés — alapból csak admin, itt megnyitható.',
  },
  machines: {
    label: 'Gépek',
    hint: 'Gép-törzsadat és karbantartási napló. Írás alapból csak admin, itt megnyitható.',
  },
  inventory: {
    label: 'Készlet',
    hint: 'Késztermék-készlet, polc-nézet, raktári bevét, alapanyag-tároló. Olvasás: a lista és a polc. Írás: bevét, leltár, anyag-műveletek, hely és tétel szerkesztése — alapból csak admin, itt megnyitható.',
  },
  materials: {
    label: 'Anyaglista',
    hint: 'Alapanyagok és granulátumok törzslistája (név, típus, beszállító, egységár). Írás alapból csak admin, itt megnyitható.',
  },
  'delivery-notes': {
    label: 'Szállítólevelek',
    hint: 'Szállítólevél és CMR: lista, kiállítás, törlés. Írás: a kiállítás — a teljes folyamathoz emellett rendelés-írás (sorszám-pecsét), vevő-, sablon- és pdf-document-olvasás is kell. Alapból csak az admin állít ki.',
  },
  'price-lists': {
    label: 'Árazás',
    hint: 'Vevői árlisták (mozgó anyagáras darabár és munkadíj), az Árak képernyő, a rendelés-lista ár-oszlopai, a darabár-kalkulátor és az ajánlati lapok (fej + tételsorok). Írás: az aktuális anyagár átírása, a duplikátum-jelölt törlése és az ajánlat mentése. PÉNZÜGYI ADAT — alapból mindkét szerepnél zárva.',
  },
  users: { label: 'Dolgozók', hint: 'Dolgozói törzsadat (a PIN-kezelés mindig adminjog)' },
  templates: {
    label: 'Sablonok',
    hint: 'A sablonok lekérése — a szállítólevél-nyomtatás előfeltétele. A Sablonok képernyő és a szerkesztés adminjog.',
  },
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
