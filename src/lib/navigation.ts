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
 * szerver-erőforrást használják (`resource`) és milyen szinten (`need`). A menü
 * ebből és a szervertől kapott szintekből számol (`visibleNav`), tehát nem
 * lehet olyan menüpont, amit a szerver úgyis 403-cal utasítana el. Aminek nincs
 * `resource`-a, az vagy még üres oldal, vagy csak kódolt adminjoggal védett
 * végpontot hív.
 *
 * SZABÁLY (4.1.1 — a kapcsolók VALÓDIAK): a `roles` lista CSAK ott szűkít, ahol
 * a szerveren is áll kézzel írt szerep-őr. Korábban ide be volt drótozva, hogy
 * a Rendelések `['admin','viewer']` — emiatt az admin hiába adott az operátornak
 * `orders: read`-et (a szerveren 403-ról 200-ra váltott), a menüpont nem jelent
 * meg: a kapcsoló NÉMÁN nyitotta meg az API-t. Most a matrix-vezérelt
 * erőforrásoknál a `roles` `ALL`, és a szint dönt. Ahol marad `A` vagy `AO`, ott
 * a szerver oldalán is van kódolt korlát:
 *
 *   /jelenlet/napi          → requireRole('admin')  (mások munkaideje HR-adat)
 *   /jelenlet               → a kioszk a műhelyé, nincs mátrix-sora
 *   /beallitasok/*          → adminjogú képernyők (users/settings írás)
 *   /keszlet/eszkozlista    → „hamarosan"-oldal, még nincs szerver-erőforrása
 *
 * A GYÁRTÁS öt eleme (9. terv 1. feladata): a v3-as AO-szűkítés (előzmények/
 * gépek/karbantartás) a mátrixba költözött — az alapértékekkel az EFFEKTÍV
 * láthatóság közel a v3-as (a megtekintő a gépeket nem látja), de az admin
 * állíthatja. A `need` mindenhol `read`: a Gépek törzsadat-képernyő ugyan, de
 * a v3-ban az operátor is látta (fotó, terhelés — üzemi közismeret), az
 * írás-vezérlőket a `useCanWrite('machines')` kapuzza.
 *
 * SZABÁLY (`need`): a TÖRZSADAT-KÉPERNYŐK `write` szintet kérnek. A megtekintő
 * alapból `customers: read`-et kap, mert a rendelés-űrlap vevőválasztójához
 * kell — ettől még nem szabad megkapnia a Vevők szerkesztő-képernyőt. A két
 * dolog két szint, nem két hardveres szereplista.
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
  /** KÓDOLT alsó korlát — csak ott szűkít, ahol a szerveren is szerep-őr áll. */
  roles: readonly UserRole[]
  /** Az oldal fő szerver-erőforrása (a jogosultság-mátrix sora). */
  resource?: PermissionResource
  /** Milyen szint kell a menüponthoz. Alapértelmezés: `read`. */
  need?: 'read' | 'write'
}

export interface NavGroup {
  key: string
  label: string
  icon: Icon
  roles: readonly UserRole[]
  /** Almenü nélküli fő elemnél. */
  path?: string
  /** Almenü nélküli fő elem erőforrása. */
  resource?: PermissionResource
  /** Almenü nélküli fő elem kért szintje. Alapértelmezés: `read`. */
  need?: 'read' | 'write'
  /** Almenüs fő elemnél. */
  items?: NavItem[]
}

/** Exportált, mert a `main.tsx` menüpont NÉLKÜLI al-útvonalai is ezt kérik. */
export const ALL: readonly UserRole[] = ['admin', 'operator', 'viewer']
const AO: readonly UserRole[] = ['admin', 'operator']
const AV: readonly UserRole[] = ['admin', 'viewer']
const A: readonly UserRole[] = ['admin']

export const NAV: NavGroup[] = [
  { key: 'attekintes', label: 'Áttekintés', icon: SquaresFour, roles: AV, path: '/' },
  {
    key: 'gyartas',
    label: 'Gyártás',
    icon: Factory,
    roles: ALL,
    items: [
      { path: '/gyartas', label: 'Élő gyártás', roles: ALL, resource: 'production' },
      { path: '/gyartas/tervezes', label: 'Gyártástervezés', roles: ALL, resource: 'production-planning' },
      { path: '/gyartas/elozmenyek', label: 'Gyártás előzmények', roles: ALL, resource: 'production' },
      { path: '/gyartas/gepek', label: 'Gépek', roles: ALL, resource: 'machines' },
      { path: '/gyartas/karbantartas', label: 'Karbantartás', roles: ALL, resource: 'machines' },
    ],
  },
  {
    key: 'jelenlet',
    label: 'Jelenlét',
    icon: Clock,
    roles: ALL,
    items: [
      // A kioszk a MŰHELYÉ — nincs mátrix-sora, marad kódolt szereplista.
      { path: '/jelenlet', label: 'Kioszk', roles: AO },
      // Mások munkaideje HR-adat — a Napi lista csak adminnak (spec 5.5).
      { path: '/jelenlet/napi', label: 'Napi lista', roles: A, resource: 'attendance' },
      // Admin bárkiét, operátor CSAK a sajátját — a backend az employeeId-t a
      // JWT-ből veszi, nem a kérésből (spec 5.5).
      { path: '/jelenlet/havi-iv', label: 'Havi ív', roles: ALL, resource: 'attendance' },
      { path: '/jelenlet/szabadsagok', label: 'Szabadságok', roles: ALL, resource: 'leave' },
    ],
  },
  {
    key: 'rendelesek',
    label: 'Rendelések',
    icon: ClipboardText,
    roles: ALL,
    items: [
      { path: '/rendelesek', label: 'Rendelések', roles: ALL, resource: 'orders' },
      // A Vevők és a Termékek a BEÁLLÍTÁSOK alá költözött (a tulajdonos kérése).
      // A jogosultságuk VÁLTOZATLAN: ugyanaz a `resource` + `need: 'write'`
      // kíséri őket ott is, tehát pontosan ugyanaz a kör látja, mint eddig.
      // Az ÚTVONALUK is átköltözött (`/beallitasok/...`), hogy a címsor ne
      // mondjon mást, mint a menü.
    ],
  },
  {
    key: 'keszlet',
    label: 'Készlet',
    icon: Package,
    roles: ALL,
    items: [
      { path: '/keszlet', label: 'Készlet', roles: ALL, resource: 'inventory' },
      { path: '/keszlet/anyaglista', label: 'Anyaglista', roles: ALL, resource: 'materials' },
      // Marad „hamarosan" (64. döntés) — resource-ot majd a saját terve ad.
      { path: '/keszlet/eszkozlista', label: 'Eszközlista', roles: AO },
    ],
  },
  // A jegy-lista láthatóságát a mátrix `delivery-notes` sora dönti (10. terv
  // 3. feladat) — eddig resource nélkül mindenki látta.
  { key: 'szallitas', label: 'Szállítás', icon: Truck, roles: ALL, path: '/szallitas', resource: 'delivery-notes' },
  {
    key: 'dokumentumok',
    label: 'Dokumentumok',
    icon: Files,
    roles: ALL,
    items: [
      // A Szállítólevél / CMR menüpont TÖRÖLVE (10. terv 3. feladat): a v3-ban
      // ez ugyanannak a listának admin-példánya volt (DocumentsPanel) — a
      // v4-ben EGY lista van a /szallitas alatt, a mátrix dönt a láthatóságról.
      // Az etikett a MŰHELYÉ — saját erőforrás, ami nem nyitja meg a listákat.
      { path: '/dokumentumok/etikett', label: 'Etikett', roles: ALL, resource: 'pdf-label' },
      { path: '/dokumentumok/urlapok', label: 'Kitöltendő űrlapok', roles: ALL, resource: 'pdf-document' },
    ],
  },
  {
    key: 'arajanlat',
    label: 'Árajánlat',
    icon: CurrencyEur,
    // A 4.1.1 szabály szerint `ALL`, és a MÁTRIX dönt (`price-lists`) — a
    // csoport-szűrő `A`-val elzárná azt, amit a mátrix megnyitna. Az árazás
    // pénzügyi adat: az alapérték mindkét állítható szerepnél `none`
    // (68. döntés), tehát ez a csere nem old fel semmit magától.
    roles: ALL,
    items: [
      // 12. terv: az Ajánlatok lista MEGÉPÜLT (fej + tételsorok), és mélylinkelhető
      // al-útvonala van (`/arajanlat/:id`, menüpont nélkül, ugyanezzel a joggal).
      // A 66. döntés maradéka áll: ajánlat-PDF és `QuoteDialog` NINCS.
      { path: '/arajanlat', label: 'Ajánlatok', roles: ALL, resource: 'price-lists' },
      { path: '/arajanlat/kalkulator', label: 'Kalkulátor', roles: ALL, resource: 'price-lists' },
      // A 67. döntés: az Anyagárak oldal NEM épül meg — az anyagár az Árak
      // képernyőn, árlistánként EGY mezőben szerkeszthető.
      { path: '/arajanlat/anyagarak', label: 'Anyagárak', roles: ALL, resource: 'price-lists' },
    ],
  },
  {
    key: 'aktualis-arak',
    label: 'Árak',
    icon: Tag,
    roles: ALL,
    path: '/aktualis-arak',
    resource: 'price-lists',
  },
  {
    key: 'beallitasok',
    label: 'Beállítások',
    icon: Gear,
    // A CSOPORT mindenkinek látszik — de CSAK a Megjelenés miatt (0013).
    //
    // A `visibleNav` ELŐSZÖR a csoport `roles`-át nézi, és csak utána az
    // elemekét: `A`-val a nem-admin a Beállítások menüt egyáltalán nem látná,
    // tehát a saját kinézetét sem tudná állítani. `ALL`-lal a csoport
    // megjelenik, az elemszűrő viszont változatlan — a lenti nyolc elem MIND
    // `roles: A`, tehát a nem-admin pontosan EGY elemet lát benne: a
    // Megjelenést. (És ha az is eltűnne, az üresre szűkült csoport magától
    // kiesik — a `visibleNav` utolsó `.filter`-e.)
    //
    // A valódi védelem nem itt van, hanem a `RequireRole`-ban (main.tsx) és a
    // szerveren; ez a sor a MENÜ láthatóságáról szól.
    roles: ALL,
    items: [
      // A Beállítások EGYETLEN nem-admin lapja. Nincs `resource`: a lap a
      // bejelentkezett felhasználó SAJÁT kinézetét írja, a szerver végpontja
      // pedig a tokenből vett azonosítóval a saját sort és egyetlen oszlopot
      // (`PATCH /auth/me/appearance`) — nincs mit mátrixszal szabályozni.
      { path: '/beallitasok/megjelenes', label: 'Megjelenés', roles: ALL },
      // TÖRZSADAT-SZERKESZTŐK. Ezek a Rendelések alól kerültek ide, és a
      // `need: 'write'` a fejléc szabálya szerint KELL: a megtekintő alapból
      // `customers: read`-et kap a rendelés-űrlap vevőválasztójához, de a
      // szerkesztő-képernyőt attól még nem szabad megkapnia.
      { path: '/beallitasok/vevok', label: 'Vevők', roles: ALL, resource: 'customers', need: 'write' },
      { path: '/beallitasok/termekek', label: 'Termékek', roles: ALL, resource: 'products', need: 'write' },
      { path: '/beallitasok/felhasznalok', label: 'Felhasználók', roles: A, resource: 'users' },
      { path: '/beallitasok/sablonok', label: 'Sablonok', roles: A, resource: 'templates' },
      // Írás-képernyő, a PUT /settings/:key adminjogú (CODED_CAPS.settings).
      { path: '/beallitasok/cegadatok', label: 'Cégadatok', roles: A, resource: 'settings', need: 'write' },
      { path: '/beallitasok/munkanaptar', label: 'Munkanaptár', roles: A, resource: 'settings', need: 'write' },
      { path: '/beallitasok/jogosultsagok', label: 'Jogosultságok', roles: A, resource: 'settings', need: 'write' },
      { path: '/beallitasok/riportok', label: 'Riportok', roles: A },
      { path: '/beallitasok/mentett', label: 'Mentett fájlok', roles: A },
      // Nincs `resource`: a végpontok kézzel írt `requireRole('admin')`-ok, és
      // az admin joga nem konfigurálható — nincs mit mátrixszal szabályozni.
      { path: '/beallitasok/frissites', label: 'Frissítés', roles: A },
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
    (g) =>
      g.items ?? [
        { path: g.path!, label: g.label, roles: g.roles, resource: g.resource, need: g.need },
      ],
  )
}

/**
 * A szerepkör kezdőoldala. Az operátoré az Élő gyártás (a v3.5.1
 * viselkedése — a Gyártás UI a 9. terv 2. feladatával él). Ha az admin
 * elvette a `production`-t, az oldal a szokásos üres/403 állapotot mutatja —
 * a kezdőoldal szerep-alapú marad, nem mátrix-alapú.
 */
export function defaultPathFor(role: UserRole | null): string {
  return role === 'operator' ? '/gyartas' : '/'
}

/**
 * A szerepkör számára látható menü. KÉT feltétel ÉS-kapcsolata: a kódolt
 * `roles` halmaz ÉS a szervertől kapott szint (`levels`, a kért `need`-en).
 * A `roles` a kódolt alsó korlát (ahol a szerveren is van szerep-őr), a szint
 * pedig az admin által állítható mátrix — ez utóbbi ELVEHET és ADHAT is, mert
 * a mátrix-vezérelt erőforrásoknál a szerveren ő az egyetlen kapu. Az üresre
 * szűkült csoport eltűnik, az EGYELEMŰ pedig közvetlen menüponttá lapul
 * (`egyelemuLapitas`) — nem marad se üres, se egyelemű nyíl.
 */
/**
 * Az EGY elemre szűkült csoport KÖZVETLEN menüpont lesz — a lenyíló nyíl mögött
 * egyetlen aloldal nem ér semmit. A tulajdonos szava (2026-11-10): „A
 * rendelésnél ha nincsen aloldal akkor felesleges a lenyíló."
 *
 * A Rendelések csoport KÓDOLTAN egyelemű (a Vevők és a Termékek a Beállítások
 * alá költözött, ld. a NAV-beli megjegyzést), de ugyanez áll elő SZŰRÉSBŐL is:
 * akinek a Készletből csak az Anyaglista jár, eddig szintén egyelemű nyilat
 * kapott. Ezért itt lapítunk, nem a NAV-ban: egy helyen, mindkét esetre.
 *
 * A felirat az ELEMÉ, nem a csoporté — így a menü ugyanazt mondja, amit a
 * `titleForPath` ír a fejlécbe. Az `icon` a csoporté marad (az elemnek nincs).
 * Az erőforrás és a kért szint ÁTJÖN: nélkülük a lapított pont a mátrixtól
 * függetlenül látszana a következő számoláskor.
 */
function egyelemuLapitas(g: NavGroup): NavGroup {
  if (g.items === undefined || g.items.length !== 1) return g
  const [elem] = g.items
  return {
    key: g.key,
    label: elem.label,
    icon: g.icon,
    roles: g.roles,
    path: elem.path,
    resource: elem.resource,
    need: elem.need,
  }
}

export function visibleNav(role: UserRole | null, levels: RoleLevels): NavGroup[] {
  const lathato = (item: {
    roles: readonly UserRole[]
    resource?: PermissionResource
    need?: 'read' | 'write'
  }): boolean =>
    (role === null || item.roles.includes(role)) &&
    (item.resource === undefined || levelAllows(levels[item.resource], item.need ?? 'read'))

  return NAV.filter((g) => role === null || g.roles.includes(role))
    .map((g) => (g.items ? { ...g, items: g.items.filter(lathato) } : g))
    .filter((g) => (g.items ? g.items.length > 0 : lathato(g)))
    .map(egyelemuLapitas)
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
