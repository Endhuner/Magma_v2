/**
 * `visibleNav` — a menü a MÁTRIXBÓL vezetve (8. visszajelzési pont).
 *
 * Miért ez a teszt létezik: a záró átnézés mérése szerint a Jogosultságok
 * képernyő kapcsolóinak több mint fele NÉMA volt. Az operátornak adott
 * `orders: read` a szerveren 403-ról 200-ra váltott, a menüpont viszont nem
 * jelent meg, mert a `NAV` KEMÉNYEN bedrótozta a `roles: ['admin','viewer']`
 * listát. A felület tehát azt hazudta, hogy nem történt semmi — közben az
 * API nyitva volt.
 *
 * A teszt HÁROM dolgot köt le egyszerre, és ez a három együtt a szerződés:
 *
 *  1. AZ ALAPÉRTELMEZÉS NEM VÁLTOZIK. A műhely (operátor) és a megtekintő
 *     alapból PONTOSAN ugyanazt látja, mint a javítás előtt — a felhasználó
 *     kemény szabálya („Műhely/Iroda ne lásson jogosulatlan adatot") nem
 *     lazulhat egy menü-átszervezéstől. Ezért teljes, tételes útvonal-lista
 *     van benne, nem `toContain` — egy véletlen új menüpont is elbukik.
 *  2. A BEKAPCSOLT JOG LÁTSZIK. Amit az admin bekapcsol, az megjelenik.
 *  3. A KÓDOLT ALSÓ KORLÁT MEGMARAD. Amit a szerveren kézzel írt szerep-őr
 *     véd (Napi lista, Dolgozók), azt a mátrix nem nyitja meg.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ROLE_PERMISSIONS,
  fullLevels,
  levelsFor,
  type ConfigurableRole,
  type PermissionResource,
  type RoleLevels,
} from '@produktivpro/contracts'
import type { UserRole } from './auth'
import { visibleNav } from './navigation'

/** A ténylegesen látható útvonalak, a menü sorrendjében. */
function utak(role: UserRole | null, levels: RoleLevels): string[] {
  return visibleNav(role, levels).flatMap((g) =>
    g.items ? g.items.map((i) => i.path) : [g.path as string],
  )
}

/** Egy szerep alapértelmezett szintjei, opcionális felülírásokkal. */
function szintek(
  szerep: ConfigurableRole,
  felulir: Partial<Record<PermissionResource, 'none' | 'read' | 'write'>> = {},
): RoleLevels {
  return { ...levelsFor(DEFAULT_ROLE_PERMISSIONS, szerep), ...felulir }
}

describe('visibleNav — az alapértelmezett látókör NEM változik', () => {
  it('az operátor 13 menüpontot lát — +1 a Megjelenés (0013), a Szállítás mátrix mögött', () => {
    // A /szallitas eddig resource nélkül mindenkinek látszott; a
    // `delivery-notes` sor felvételével az operátor alapból (none) nem látja —
    // a jegy kereskedelmi papír. A mátrixban megnyitható (ld. lenti teszt).
    //
    // A /beallitasok/megjelenes 0013-ban KERÜLT IDE, és ez a lista SZÁNDÉKOSAN
    // nőtt eggyel. A Beállítások CSOPORT `roles`-a `A`-ról `ALL`-ra változott,
    // különben a nem-admin a menüt sem látná, tehát a saját kinézetét sem
    // tudná állítani. A csoport többi NYOLC eleme változatlanul `roles: A`,
    // ezért az operátor pontosan EZT az egyet látja belőle — ezt a lenti
    // „csak a Megjelenés" teszt külön is méri.
    expect(utak('operator', szintek('operator'))).toEqual([
      '/gyartas',
      '/gyartas/tervezes',
      '/gyartas/elozmenyek',
      '/gyartas/gepek',
      '/gyartas/karbantartas',
      '/jelenlet',
      '/jelenlet/havi-iv',
      '/jelenlet/szabadsagok',
      '/keszlet',
      '/keszlet/anyaglista',
      '/keszlet/eszkozlista',
      '/dokumentumok/etikett',
      '/beallitasok/megjelenes',
    ])
  })

  it('a Beállítások csoportból a nem-admin CSAK a Megjelenést látja', () => {
    // Ez a megnyitás ára és egyben a bizonyítéka: a csoport mindenkinek
    // látszik, de a nyolc admin-elem egyike SEM szivárog ki. Ha valaki egy új
    // Beállítások-elemet `roles: ALL`-lal vesz fel, ez a teszt bukik.
    for (const szerep of ['operator', 'viewer'] as const) {
      const beallitasok = utak(szerep, szintek(szerep)).filter((u) => u.startsWith('/beallitasok/'))
      expect(beallitasok).toEqual(['/beallitasok/megjelenes'])
    }
  })

  it("a Szállítás az operátornak a mátrixból nyitható: `delivery-notes: read` előhozza", () => {
    expect(utak('operator', szintek('operator', { 'delivery-notes': 'read' }))).toContain('/szallitas')
  })

  it('a megtekintő 8 menüpontot lát — +1 a Megjelenés (0013), az Előzmények a 9. terv bővítése', () => {
    // A v3-as AO-szűkítés a mátrixba költözött (58. döntés): a megtekintő
    // alapból `production: read`-et kap, ezért az Előzmények (csak-olvasó
    // műszaktábla) megjelenik neki — a Gépek/Karbantartás viszont nem
    // (`machines: none`). Ez az egyetlen szándékos eltérés a javítás előtti
    // listától; a szerver ugyanígy 200-at ad neki a GET /shifts-re.
    expect(utak('viewer', szintek('viewer'))).toEqual([
      '/',
      '/gyartas',
      '/gyartas/tervezes',
      '/gyartas/elozmenyek',
      '/rendelesek',
      '/keszlet',
      '/szallitas',
      '/beallitasok/megjelenes',
    ])
  })

  it('a megtekintő a Gépeket és a Karbantartást NEM látja (machines: none)', () => {
    const lathato = utak('viewer', szintek('viewer'))
    expect(lathato).not.toContain('/gyartas/gepek')
    expect(lathato).not.toContain('/gyartas/karbantartas')
    // …de az admin megnyithatja neki a mátrixban.
    expect(utak('viewer', szintek('viewer', { machines: 'read' }))).toContain('/gyartas/gepek')
  })

  it('az alapértelmezett operátor NEM lát rendelést, vevőt és terméket', () => {
    const lathato = utak('operator', szintek('operator'))
    expect(lathato).not.toContain('/rendelesek')
    expect(lathato).not.toContain('/beallitasok/vevok')
    expect(lathato).not.toContain('/beallitasok/termekek')
  })
})

describe('visibleNav — a bekapcsolt jog MEGJELENIK a menüben', () => {
  it('az operátornak adott `orders: read` előhozza a Rendelések menüpontot', () => {
    expect(utak('operator', szintek('operator', { orders: 'read' }))).toContain('/rendelesek')
  })

  it('a megtekintőnek adott `attendance: read` előhozza a Havi ívet', () => {
    expect(utak('viewer', szintek('viewer', { attendance: 'read' }))).toContain(
      '/jelenlet/havi-iv',
    )
  })

  it('a megtekintőnek adott `pdf-label: read` előhozza az Etikettet', () => {
    expect(utak('viewer', szintek('viewer', { 'pdf-label': 'read' }))).toContain(
      '/dokumentumok/etikett',
    )
  })

  it('a törzsadat-képernyő ÍRÁS szintet kér — az olvasás csak a választókat nyitja', () => {
    // A megtekintőnek alapból `customers: read` van (a rendelés-űrlap
    // vevőválasztójához) — ettől MÉG NEM kapja meg a Vevők képernyőt.
    expect(utak('viewer', szintek('viewer', { customers: 'read' }))).not.toContain(
      '/beallitasok/vevok',
    )
    expect(utak('viewer', szintek('viewer', { customers: 'write' }))).toContain(
      '/beallitasok/vevok',
    )
    expect(utak('viewer', szintek('viewer', { products: 'write' }))).toContain(
      '/beallitasok/termekek',
    )
  })
})

describe('visibleNav — a kódolt alsó korlát megmarad (ÉS-kapcsolat)', () => {
  it('a Napi lista HR-adat: az operátor `attendance: write` szintje sem hozza elő', () => {
    expect(utak('operator', szintek('operator', { attendance: 'write' }))).not.toContain(
      '/jelenlet/napi',
    )
  })

  it('a Dolgozók képernyő adminjog: az operátor `users: write` szintje sem hozza elő', () => {
    expect(utak('operator', szintek('operator', { users: 'write' }))).not.toContain(
      '/beallitasok/felhasznalok',
    )
  })

  it('a Munkanaptár és a Jogosultságok adminjog: a `settings: write` sem hozza elő', () => {
    const lathato = utak('operator', szintek('operator', { settings: 'write' }))
    expect(lathato).not.toContain('/beallitasok/munkanaptar')
    expect(lathato).not.toContain('/beallitasok/jogosultsagok')
  })

  it('az admin mindent lát — a teljes jogú szintlistával', () => {
    const lathato = utak('admin', fullLevels())
    expect(lathato).toContain('/jelenlet/napi')
    expect(lathato).toContain('/beallitasok/felhasznalok')
    expect(lathato).toContain('/beallitasok/vevok')
    // A /dokumentumok/szallitolevel menüpont TÖRÖLVE (10. terv 3. feladat):
    // a v3-ban ugyanannak a listának admin-példánya volt — a v4-ben EGY lista
    // van a /szallitas alatt, a láthatóságról a mátrix dönt.
    expect(lathato).not.toContain('/dokumentumok/szallitolevel')
    expect(lathato).toContain('/szallitas')
  })
})

describe('visibleNav — üres csoport nem marad a menüben', () => {
  it('a mindenre `none` szintlistával a megtekintőnek nincs erőforrás-kötött pontja', () => {
    const semmi = szintek('viewer', {
      customers: 'none',
      products: 'none',
      orders: 'none',
      settings: 'none',
    })
    expect(utak('viewer', semmi)).not.toContain('/rendelesek')
  })
})

describe('visibleNav — egyelemű csoportból közvetlen menüpont lesz', () => {
  // A tulajdonos szava (2026-11-10): „A rendelésnél ha nincsen aloldal akkor
  // felesleges a lenyíló." A Rendelések csoport KÓDOLTAN egyelemű (a Vevők és
  // a Termékek a Beállítások alá költözött), tehát a nyíl mögött egyetlen,
  // ugyanúgy hívott aloldal nyílt ki.
  it('a Rendelések nyíl nélküli menüpont, a saját útvonalával', () => {
    const csoport = visibleNav('admin', fullLevels()).find((g) => g.key === 'rendelesek')
    expect(csoport?.items).toBeUndefined()
    expect(csoport?.path).toBe('/rendelesek')
    expect(csoport?.label).toBe('Rendelések')
    // Az erőforrás ÁTJÖN: nélküle a menüpont a mátrixtól függetlenül látszana.
    expect(csoport?.resource).toBe('orders')
  })

  it('a SZŰRÉSTŐL egyelemű csoport is lapul — nem csak a kódolt eset', () => {
    // Akinek a Készletből csak az Anyaglista jár, eddig szintén egyelemű
    // nyilat kapott. Ezért a `visibleNav`-ban lapítunk, nem a NAV-ban.
    const szint = szintek('viewer', { inventory: 'none', materials: 'read' })
    const csoport = visibleNav('viewer', szint).find((g) => g.key === 'keszlet')
    expect(csoport?.items).toBeUndefined()
    expect(csoport?.path).toBe('/keszlet/anyaglista')
    // A felirat az ELEMÉ: a menü ugyanazt mondja, amit a fejléc címe.
    expect(csoport?.label).toBe('Anyaglista')
  })

  it('a többelemű csoport marad lenyíló', () => {
    const csoport = visibleNav('admin', fullLevels()).find((g) => g.key === 'gyartas')
    expect(csoport?.items).toHaveLength(5)
  })
})
