/**
 * Szerepenként állítható, SZERVER ÁLTAL KIKÉNYSZERÍTETT hozzáférés
 * (8. terv 3. feladata).
 *
 * A közös szótár (erőforrás-lista, szintek, alapértékek, feloldás) a
 * `@produktivpro/contracts` `permissions.ts`-ében él — a kliens UGYANAZT
 * olvassa, tehát a menü és a szerver nem tud elcsúszni. Ez a modul a
 * szerver-oldali fele: a tárolt beállítás validálása és a route-őr.
 *
 * A KÉT RÉTEG ÉS-KAPCSOLATBAN áll:
 *
 *   preHandler: [requireRole('admin'), requirePermission('users')]
 *               └── kézzel írt, kódolt szabály      └── állítható mátrix
 *
 * MIT TESZ A MÁTRIX PONTOSAN (javítva, 4.1.1). Itt korábban az állt, hogy „a
 * mátrix SOHA nem ad jogot, csak elvesz". Ez HAMIS volt: az `orders`, a
 * `customers` és a `products` route-ja NEM ad `permissions` blokkot a
 * `crudFactory`-nak, ezért ott a `guardFor` `requireAuth`-ra esik vissza, és a
 * mátrix az EGYETLEN kapu — tehát ad. A valóság kétféle:
 *
 *   - AHOL VAN kézzel írt szerep-őr (`requireRole(...)` vagy a `crudFactory`
 *     `permissions` blokkja), ott a kettő ÉS-kapcsolat, és a mátrix csak
 *     szűkít: „a Napi lista HR-adat, tehát adminjog" egy félreállított
 *     mátrixtól sem nyílik meg. Ezeket a korlátokat a contracts `CODED_CAPS`
 *     táblája mondja ki, és a `permissions.test.ts` végpontonként megméri.
 *   - AHOL NINCS (`orders`, `customers`, `products`, `pdf-label`,
 *     `pdf-document`), ott a mátrix AD jogot. Ez szándékos: így tudja az admin
 *     bekapcsolni az operátornak a rendeléseket. Az alapérték ezért mindenhol
 *     zárva van, a menü (`visibleNav`) pedig ugyanebből a mátrixból számol —
 *     nem lehet olyan kapcsoló, ami az API-t megnyitja, de a felületen néma.
 *
 * KEMÉNY SZABÁLY: az `admin` nem konfigurálható — mindig `write` mindenre.
 * A séma `.strict()`-je 400-zal utasítja el az `admin` kulcsot tartalmazó
 * mentést, tehát senki nem tudja kizárni magát a saját rendszeréből.
 *
 * KEMÉNY SZABÁLY (ZÁRVA BUKÁS): ha a tárolt beállítás SÉRÜLT (nem JSON, nem
 * illik a sémára), akkor az állítható szerepek MINDENRE `none`-t kapnak —
 * nem az alapértéket. Az alapérték csak akkor él, ha a sor még LÉTRE SEM
 * JÖTT. Indoklás: ha az admin egyszer bezárt egy erőforrást, egy sérült blob
 * nem nyithatja vissza némán; a zárás viszont adminnal fél perc alatt
 * visszavonható a Jogosultságok képernyőn („Vissza az alapértelmezettre").
 */
import { eq } from 'drizzle-orm'
import type { FastifyBaseLogger, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify'
import { z } from 'zod'
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_LEVELS,
  PERMISSION_RESOURCES,
  ROLE_PERMISSIONS_KEY,
  fullLevels,
  levelAllows,
  levelsFor,
  migrateLegacyPdfKey,
  type PermissionLevel,
  type PermissionResource,
  type RoleLevels,
  type RolePermissions,
} from '@produktivpro/contracts'
import { getDb } from '../db/connection.js'
import { appSettings } from '../db/schema.js'
import { writeSetting } from './appSettings.js'
import type { AuditActor } from './auditService.js'
import type { UserRole } from './authPlugin.js'
import { sendError } from './errors.js'

const levelSchema = z.enum(PERMISSION_LEVELS)

/**
 * Egy szerep sora. `.strict()`: ismeretlen erőforrás-kulcs 400 (a terv
 * kikötése). Minden mező OPCIONÁLIS — a hiányzó erőforrás `none`-t jelent
 * (`levelsFor`), nem alapértéket; így egy későbbi verzióban felvett erőforrás
 * sem lesz némán engedélyezett.
 */
const roleLevelsSchema = z
  .object(
    Object.fromEntries(
      PERMISSION_RESOURCES.map((resource) => [resource, levelSchema.optional()]),
    ) as Record<PermissionResource, z.ZodOptional<typeof levelSchema>>,
  )
  .strict()

/**
 * A teljes beállítás. `.strict()` a felső szinten is: az `admin` kulcs
 * (vagy bármi más) ismeretlen mezőként 400-at ad — ez az a szabály, ami
 * megakadályozza az admin korlátozását.
 */
export const rolePermissionsSchema: z.ZodType<RolePermissions> = z
  .object({
    operator: roleLevelsSchema,
    viewer: roleLevelsSchema,
  })
  .strict()

/** Minden állítható szerep mindenre `none` — a sérült blob válasza. */
const DENY_ALL: RolePermissions = { operator: {}, viewer: {} }

/**
 * A TÁROLT beállítás. Hiányzó sor → alapérték; sérült sor → `DENY_ALL`
 * (ld. a fájl fejlécének zárva-bukás szabályát).
 *
 * ponytail: nincs gyorsítótár. Elsődleges-kulcsos SQLite pont-olvasás kérésenként
 * (mikroszekundum), az érvénytelenítés viszont a beállítás-mentés és a
 * több-folyamatos futás miatt valódi kockázat volna. Ha profilban látszik, a
 * felső korlát az `app_settings.updatedAt`-ra épülő verzió-cache.
 */
export function getRolePermissions(log?: FastifyBaseLogger): RolePermissions {
  let row: { value: string } | undefined
  try {
    row = getDb().select().from(appSettings).where(eq(appSettings.key, ROLE_PERMISSIONS_KEY)).get()
  } catch (err) {
    // Ha a szabálytár maga nem olvasható (zárt/hibás adatbázis), akkor NEM
    // tudjuk, ki mit szabad — tehát senki semmit. Ugyanaz a zárva-bukás elv,
    // mint a sérült blobnál; a `/health` és a `/ready` őrizetlen, tehát egy
    // valódi adatbázis-kiesés a monitorozásban továbbra is látszik.
    log?.error({ err }, '[jogosultságok] a beállítás nem olvasható — MINDEN korlátozva (zárva bukás)')
    return DENY_ALL
  }
  if (!row) return DEFAULT_ROLE_PERMISSIONS

  let parsed: unknown
  try {
    parsed = JSON.parse(row.value)
  } catch {
    log?.error(
      { key: ROLE_PERMISSIONS_KEY },
      '[jogosultságok] a tárolt beállítás nem érvényes JSON — MINDEN korlátozva (zárva bukás)',
    )
    return DENY_ALL
  }

  // ÖRÖKÖLT KULCS: a régi, egyetlen `pdf` erőforrás átvezetése az új párra
  // (`migrateLegacyPdfKey`, contracts). Enélkül a `.strict()` séma egy
  // frissítés előtt mentett mátrixot ismeretlen kulcs miatt elutasítana, és a
  // zárva bukás némán elvenné a műhelytől a címke-nyomtatást is. A leképzés
  // csak a `pdf` kulcsot ismeri: minden MÁS ismeretlen kulcs a séma-ágon
  // marad, tehát továbbra is zárva bukik — nem dob, nem száll el.
  const result = rolePermissionsSchema.safeParse(migrateLegacyPdfKey(parsed))
  if (!result.success) {
    log?.error(
      { key: ROLE_PERMISSIONS_KEY },
      '[jogosultságok] a tárolt beállítás nem felel meg a sémának — MINDEN korlátozva (zárva bukás)',
    )
    return DENY_ALL
  }
  return result.data
}

/** A beállítás mentése — Zod-validálás (400), audit és tranzakció a közös úton. */
export function saveRolePermissions(value: unknown, actor?: AuditActor): RolePermissions {
  return writeSetting(ROLE_PERMISSIONS_KEY, rolePermissionsSchema, value, actor)
}

/**
 * Egy szerep FELOLDOTT szintlistája. Az admin sosem a tárolt beállításból
 * dolgozik — mindig teljes jogú.
 */
export function levelsForRole(role: UserRole | undefined, log?: FastifyBaseLogger): RoleLevels {
  if (role === 'admin') return fullLevels()
  if (role === 'operator' || role === 'viewer') {
    return levelsFor(getRolePermissions(log), role)
  }
  // Hiányzó vagy a mátrixban ismeretlen (később felvett) szerep → semmi.
  return levelsFor(DENY_ALL, 'operator')
}

/** Egyetlen erőforrás hatályos szintje az adott szerepre. */
export function levelFor(
  role: UserRole | undefined,
  resource: PermissionResource,
  log?: FastifyBaseLogger,
): PermissionLevel {
  return levelsForRole(role, log)[resource]
}

/**
 * SSE-esemény-típus → jogosultsági erőforrás (biztonsági vizsgálat, F3).
 *
 * A kiadott típus a RESOURCE neve (`sseBroadcaster.ts`), az viszont nem
 * mindig azonos a jogosultsági erőforrással: a sablonok két resource-ban
 * élnek, a szállítójegy pedig a rendelésekhez tartozik.
 *
 * ZÁRVA BUKÁS: ami nincs a táblában, azt csak az admin kapja meg. Egy
 * később felvett resource így nem szivárog ki addig, amíg valaki ide be nem
 * írja — a hiányt a napló mondja meg (`canSeeSseType`).
 */
const SSE_TYPE_RESOURCE: Record<string, PermissionResource> = {
  customers: 'customers',
  products: 'products',
  orders: 'orders',
  // SSE-ÁTÍRÁS (10. terv 3. feladat): a szállítójegy SAJÁT erőforrást kapott —
  // korábban az `orders` alá tartozott. Aki eddig `orders: read`-del kapta a
  // jegy-eseményeket (pecsét-broadcast), annak mostantól `delivery-notes` jog
  // kell; a megtekintő az alapértékkel tovább látja, az operátor eddig sem.
  'delivery-notes': 'delivery-notes',
  users: 'users',
  'document-templates': 'templates',
  'template-bindings': 'templates',
  attendance: 'attendance',
  leave: 'leave',
  settings: 'settings',
  // Gyártás-modul (9. terv 1. feladata): a hét gyártás-tábla eseményei a
  // három mátrix-sor alá tartoznak.
  shifts: 'production',
  defects: 'production',
  'production-logs': 'production',
  // Az élő gyártás áttekintőjének saját jelzése: a gyártás-mutációk adják ki,
  // hogy a `production: read` szerep (operátor!) is értesüljön a rendelés-
  // haladás változásáról — az `orders` típust az operátor NEM kapja meg
  // (orders: none), a képesség-jog viszont pont ezt az adatot engedi neki.
  'production-overview': 'production',
  'machine-planning': 'production-planning',
  'machine-planning-log': 'production-planning',
  machines: 'machines',
  maintenance: 'machines',
  // Készlet-modul (10. terv 1. feladata): a tétel-mozgások és az anyag-törzs
  // a két új mátrix-sor alá tartoznak.
  inventory: 'inventory',
  materials: 'materials',
  // Árazás-modul (11. terv 1. feladata): az árlista-mutációk saját sor alatt —
  // az ár-oszlopok és az Árak képernyő ebből frissülnek.
  'price-lists': 'price-lists',
  // Ajánlati lap (12. terv 1. feladata): az ajánlat ugyanaz a kereskedelmi
  // know-how, mint az árlista — a `price-lists` sor védi mindkettőt
  // (73. döntés). E nélkül a `broadcast('quotes')` az ISMERETLEN ágra esne, és
  // csak az adminhoz jutna el: egy `price-lists: read` megtekintő némán nem
  // frissülne.
  quotes: 'price-lists',
  // Kitöltött űrlapok (10. terv 8. feladata): nem önálló erőforrás — az űrlap
  // a dokumentum-ág része, a `pdf-document` sor dönt róla.
  'filled-forms': 'pdf-document',
}

/**
 * Láthatja-e a feliratkozó ezt az esemény-típust.
 *
 * A keret csak `{type, action, id}`-t hordoz, de az `id` az a kulcs, amivel a
 * többi végpont megszólítható: egy `orders/update/<uuid>` keret pont azt adja
 * a hívó kezébe, amit a rendelés-listától megtagadtunk.
 *
 * ponytail: KERETENKÉNT olvassa újra a szinteket. Ez elsődleges-kulcsos
 * SQLite pont-olvasás (mikroszekundum), cserébe a menet közben állított
 * mátrix AZONNAL hat — nem kell a folyamot lezárni és a klienst
 * újracsatlakoztatni, és nincs olyan ablak, amiben egy már elvett jog még
 * kiszolgálna. Ha valaha másodpercenként több ezer keret menne ki, a felső
 * korlát egy kapcsolatonkénti, `settings`-eseményre ürített gyorsítótár.
 */
export function canSeeSseType(
  role: UserRole | undefined,
  type: string,
  log?: FastifyBaseLogger,
): boolean {
  const resource = SSE_TYPE_RESOURCE[type]
  if (resource === undefined) {
    // Nem dobunk: egy ismeretlen típus nem buktathat el egy már sikeres
    // mutációt. Az admin megkapja, mindenki más nem — és a napló szól.
    log?.warn({ type }, 'sse: ismeretlen esemény-típus — csak az admin kapja meg (zárva bukás)')
    return role === 'admin'
  }
  return levelAllows(levelFor(role, resource, log), 'read')
}

/**
 * Route-őr: a szerephez tartozó szint dönt. `none` → 403 mindenre, `read` →
 * csak GET/HEAD, `write` → minden.
 *
 * MINDIG egy auth-őr (`requireAuth` / `requireRole`) UTÁN fut, tömbben:
 * `{ preHandler: [requireAuth, requirePermission('orders')] }`. Ha az első őr
 * választ küldött, a Fastify a másodikat már nem futtatja.
 *
 * A `need` alapból a HTTP-metódusból jön. Kivételt csak ott adunk meg, ahol a
 * POST valójában nem ír üzleti adatot (a PDF-generálás olvasás + nyomtatás).
 */
export function requirePermission(
  resource: PermissionResource,
  need?: 'read' | 'write',
): preHandlerAsyncHookHandler {
  return async (req, reply) => {
    const role = req.user?.role
    const method = req.method.toUpperCase()
    const required = need ?? (method === 'GET' || method === 'HEAD' ? 'read' : 'write')
    const level = levelFor(role, resource, req.log)
    if (!levelAllows(level, required)) {
      req.log.warn(
        { url: req.url, userId: req.user?.id, role, resource, level, required },
        'jogosultság: a szerep-mátrix megtagadta',
      )
      return sendError(reply, 'FORBIDDEN', 'Ehhez nincs jogosultságod')
    }
  }
}

/**
 * A dolgozó NEVE a gyártási soron — csak annak, aki maga is a műhely része.
 *
 * ILLESZTÉSI JAVÍTÁS (JOG-1). A műszak-előzmény és a tervezési napló
 * nevesítette, KI dolgozott mikor, melyik gépen — a megtekintőnek is, akinek a
 * `users` ÉS az `attendance` sora is `none`, és akinek a Napi lista
 * (`/attendance`) éppen ezért ad 403-at. A név önmagában a
 * `/auth/users-public` miatt amúgy is ismert; a rés a NÉV és a MUNKAIDŐ
 * összekötése volt. Az 58. döntés a gyártás-képességjogot a rendelés/termék
 * belső olvasására mondja ki — a `users.name`-ről egy szó sincs benne.
 *
 * Aki maga is műszakot rögzít (`production: write` — az operátor napi
 * munkája), a kolléga műszak-aláírását továbbra is látja; a `users: read`
 * (alapból admin) szintén. A csak-olvasó irodai megfigyelő üres nevet kap, a
 * gyártási tény (nap, műszak, gép, darab) változatlanul megvan.
 */
export function dolgozoNev(req: FastifyRequest, nev: string): string {
  const role = req.user?.role
  const lathat =
    levelAllows(levelFor(role, 'users', req.log), 'read') ||
    levelAllows(levelFor(role, 'production', req.log), 'write')
  return lathat ? nev : ''
}
