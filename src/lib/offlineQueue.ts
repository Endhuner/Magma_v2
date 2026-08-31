/**
 * A kioszk offline sora — a rendszer EGYETLEN offline útja (spec 2.2.2, 5.4).
 *
 * A v3.5.1-ben négy offline/adatréteg élt egymás mellett (`useOfflineSync`,
 * Dexie-repók, `kvStore`, a globális enqueue). Mind törölve: az üzemi tablet
 * megbízhatatlan wifije MIATT egyedül a be/ki rögzítés maradhat offline, mert
 * egy műszakkezdet nem veszhet el. Minden más nézet online.
 *
 * KIEMELT SZABÁLY — a sor a beírt PIN-t NEM tárolja.
 * Offline nem tudjuk ellenőrizni a PIN-t, tárolni pedig végképp nem szabad
 * (a localStorage olvasható a tableten). A PIN-panel ilyenkor is megjelenik —
 * hogy a mozdulat ugyanaz legyen, és senki ne szokjon rá a PIN-telen
 * rögzítésre —, de a beírt érték a panel bezárásakor eldobódik. A művelet a
 * szerveren `source: 'kiosk-offline'` jelölést kap, és a Napi listán utólag
 * ellenőrizhető.
 *
 * A tilalmat HÁROM, egymástól független réteg tartja:
 *   1. az `OfflineMuvelet` típusban nincs PIN-mező (fordítási hiba),
 *   2. az `enqueue()` NEM az átadott objektumot teszi el, hanem mezőnként
 *      újraépíti — a nem ismert mező már a sorba se jut be,
 *   3. a `tisztitMuvelet()` ugyanezt az újraépítést végzi el MENTÉSKOR és
 *      BETÖLTÉSKOR is, tehát kézzel a tárhelyre írt PIN sem jön vissza.
 * A negyedik réteg az `offlineQueue.test.ts`, ami mindhármat kipróbálja.
 *
 * SZABÁLY — a véglegesen elutasított művelet nem tűnik el.
 * Visszajátszáskor a 4xx (a 408/425/429 kivételével) végleges elutasítás: a
 * művelet átkerül a „Sikertelen műveletek" panelbe (`FailedOperationsPanel`),
 * ahonnan megnézhető, újrapróbálható vagy eldobható. Konzolba semmi nem megy.
 *
 * 35. DÖNTÉS — nincs saját kapcsolat-figyelő. A rendszerben EGY
 * kapcsolat-állapotgép van, a `ConnectionBanner`-é; ez a modul annak
 * `getKapcsolat`/`subscribeKapcsolat` API-jára iratkozik fel. A referencia-
 * vázlat saját `startConnectionMonitor`-a és dev-kapcsolója szándékosan
 * nincs átemelve.
 *
 * ponytail: SZÁNDÉKOS KIVÉTEL a 2.2.1 „üzleti adat sosem megy localStorage-ba"
 * szabály alól. Ez az egyetlen hely, ahol a rendszer a szerveren kívül tárol
 * adatot — enélkül egy tablet-újratöltés eldobná a sorban álló érkezést,
 * vagyis pont azt veszítenénk el, amiért a sor létezik. A tárolt adat pár
 * tucat bájt (id, dolgozó, irány, időpont) és a visszajátszás után törlődik.
 */

import { useSyncExternalStore } from 'react'
import { getKapcsolat, subscribeKapcsolat } from '@/components/ConnectionBanner'
import { apiFetch } from '@/lib/apiFetch'
import { keys } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'

/** A rögzítés iránya. A szerver az offline végponton NEM találja ki magától. */
export type OfflineMuveletTipus = 'in' | 'out'

/**
 * Egy sorban álló művelet.
 *
 * FIGYELEM: ebben a típusban NINCS és nem is lehet PIN-mező. Ha valaki
 * felvenne egyet, a `tisztitMuvelet()` akkor is kidobná mentéskor és
 * betöltéskor is, a teszt pedig elbukna.
 */
export interface OfflineMuvelet {
  /** Helyi azonosító — csak a soron belül él, a szerver nem látja. */
  id: string
  employeeId: string
  /** Csak megjelenítéshez: a panel nevet mutat, nem UUID-t. */
  employeeName: string
  tipus: OfflineMuveletTipus
  /** A rögzítés VALÓDI ideje (ISO) — nem a visszajátszásé. */
  at: string
  /** Hány visszajátszási kísérlet futott le rajta. */
  probalkozas: number
}

/** Véglegesen elutasított művelet — a „Sikertelen műveletek" panel sora. */
export interface SikertelenMuvelet extends OfflineMuvelet {
  /** Mikor utasította el a szerver (ISO). */
  failedAt: string
  /** A HTTP státusz (0 = nem érkezett válasz). */
  status: number
  /** A szerver magyar hibaüzenete. */
  message: string
}

export interface OfflineAllapot {
  /** Visszajátszásra váró műveletek, beérkezési sorrendben. */
  sor: OfflineMuvelet[]
  /** Véglegesen elutasított műveletek. */
  sikertelen: SikertelenMuvelet[]
  /** Épp fut-e visszajátszás. */
  visszajatszasFut: boolean
}

/** A visszajátszás eredménye — a hívó ebből ad visszajelzést. */
export interface VisszajatszasEredmeny {
  /** Sikeresen felküldött műveletek száma. */
  sikeres: number
  /** Véglegesen elutasított (a panelbe került) műveletek száma. */
  sikertelen: number
  /** A sorban maradt (átmeneti hiba miatt újrapróbálandó) műveletek száma. */
  maradt: number
}

/**
 * A feltöltő függvény. Kívülről kapjuk, hogy a `replayAll` ne függjön az
 * API-klienstől — így teszthez elég egy néhány soros hamis küldő.
 * Hiba esetén `status` mezős kivételt kell dobnia; az `ApiError` ilyen.
 */
export type Kuldo = (muvelet: OfflineMuvelet) => Promise<void>

/** Amit a küldő hibájából használunk. Az `ApiError` ilyen alakú. */
interface ApiHibaSzeru {
  status?: number
  message?: string
}

const SOR_KULCS = 'pp-kioszk-sor'
const SIKERTELEN_KULCS = 'pp-kioszk-sikertelen'

/**
 * A KIOSZK-ESZKÖZKÓD tárkulcsa (F4).
 *
 * KÜLÖN kulcs, szándékosan: a kód az ESZKÖZÉ, nem egy emberé, és NEM a sor
 * eleme. A sor PIN-tilalma ettől érintetlen marad — a `tisztitMuvelet`
 * továbbra is mezőnként épít, tehát ez az érték se tud beszivárogni egy
 * műveletbe, se onnan kiszivárogni. Egy ellopott tablet kockázata ugyanaz,
 * mint egy ellopott, bejelentkezett tableté: az admin visszavonja a kódot.
 */
const ESZKOZKOD_KULCS = 'pp-kioszk-eszkozkod'

// ---------------------------------------------------------------------------
// Tárolás
// ---------------------------------------------------------------------------

/** Ha nincs localStorage (privát mód, teszt Node alatt), memóriában dolgozunk. */
const memoria = new Map<string, string>()

/**
 * Igaz, ha a tárhelyre írás egyszer már elbukott.
 *
 * Ez NEM ugyanaz, mint a „nincs localStorage" eset. Privát módban és tele
 * kvótánál a `getItem` MŰKÖDIK — csak elavult értéket ad, mert a `setItem`
 * dobott. Enélkül a modul a saját, elavult tárolt értékét olvasná vissza,
 * és a visszajátszás utáni ürítés helyett a MÁR FELMENT sávokat látná
 * sorban állóként. Az írás hibája után tehát a memória az igazság.
 */
let csakMemoria = false

function olvas(kulcs: string): string | null {
  // A memória CSAK ott nyer, ahol tud is valamit. „Van flag → mindig memória"
  // az induláskor kiürítené a Sikertelen panelt: a `betolt` a sor sérült
  // értékére `ir()`-t hív (ami beállítja a flaget), és a MÁSODIK kulcs
  // olvasásakor a memória még üres — a tárolt panel-tartalom elveszne.
  if (csakMemoria && memoria.has(kulcs)) return memoria.get(kulcs) ?? null
  try {
    return globalThis.localStorage.getItem(kulcs)
  } catch {
    // ponytail: szándékos — nincs elérhető tárhely, a munkamenetre a memória is jó.
    return memoria.get(kulcs) ?? null
  }
}

function ir(kulcs: string, ertek: string): void {
  // A memória MINDIG megkapja: így az írás első bukása után is a teljes,
  // friss kép van kéznél, nem csak a bukás óta írt fele.
  memoria.set(kulcs, ertek)
  if (csakMemoria) return
  try {
    globalThis.localStorage.setItem(kulcs, ertek)
  } catch {
    // ponytail: szándékos — a kivétel MAGA az információ (tele kvóta, privát
    // mód). Nem toastolunk: a rögzítés a munkamenetre így is megmarad, és a
    // kioszk-kártya „N sorban" jelzője mutatja, hogy van felküldeni való.
    csakMemoria = true
  }
}

/**
 * Egy művelet újraépítése MEZŐNKÉNT.
 *
 * Ez a PIN-tilalom kikényszerítése: ami nem a hat ismert mező egyike, az sem
 * mentéskor, sem betöltéskor nem jut át. Kézzel szerkesztett vagy régebbi
 * formátumú tárolt érték sem hozhat be idegen mezőt.
 */
function tisztitMuvelet(nyers: unknown): OfflineMuvelet | null {
  if (typeof nyers !== 'object' || nyers === null) return null
  const o = nyers as Record<string, unknown>
  const tipus = o.tipus === 'in' || o.tipus === 'out' ? o.tipus : null
  if (typeof o.id !== 'string' || typeof o.employeeId !== 'string' || tipus === null) return null
  if (typeof o.at !== 'string' || Number.isNaN(new Date(o.at).getTime())) return null
  return {
    id: o.id,
    employeeId: o.employeeId,
    employeeName: typeof o.employeeName === 'string' ? o.employeeName : '',
    tipus,
    at: o.at,
    probalkozas: typeof o.probalkozas === 'number' && o.probalkozas >= 0 ? o.probalkozas : 0,
  }
}

function tisztitSikertelen(nyers: unknown): SikertelenMuvelet | null {
  const alap = tisztitMuvelet(nyers)
  if (!alap) return null
  const o = nyers as Record<string, unknown>
  return {
    ...alap,
    failedAt: typeof o.failedAt === 'string' ? o.failedAt : new Date().toISOString(),
    status: typeof o.status === 'number' ? o.status : 0,
    message: typeof o.message === 'string' ? o.message : 'Ismeretlen hiba',
  }
}

function betolt<T>(kulcs: string, tisztito: (nyers: unknown) => T | null): T[] {
  const nyers = olvas(kulcs)
  if (!nyers) return []
  try {
    const tomb: unknown = JSON.parse(nyers)
    if (!Array.isArray(tomb)) return []
    return tomb.map(tisztito).filter((x): x is T => x !== null)
  } catch {
    // Sérült tárolt érték: eldobjuk, de nem némán — a hívó a kioszk-jelzőn
    // látja, hogy a sor kiürült, és a szerver adata marad az igazság.
    ir(kulcs, '[]')
    return []
  }
}

// ---------------------------------------------------------------------------
// Állapot és feliratkozás
// ---------------------------------------------------------------------------

/**
 * ponytail: az állapot modul-szintű, a feltevés „egy tablet, egy fül".
 * Két megnyitott fül saját modul-példányt kap, közös localStorage-dzsal: a
 * sor divergálhat, és ugyanaz a rögzítés kétszer mehetne fel (a második 409-et
 * kap, tehát a panelben látszik — nem néma). Ha valaha kell a kétfüles
 * működés, a felfelé vezető út a `storage`-esemény (a böngésző a MÁSIK fülnek
 * szól, kulccsal és új értékkel) — nem `BroadcastChannel`: az csak az üzenetet
 * vinné át, a két fül állapotát nem szinkronizálná az `enqueue`-n.
 */
let allapot: OfflineAllapot = {
  sor: betolt(SOR_KULCS, tisztitMuvelet),
  sikertelen: betolt(SIKERTELEN_KULCS, tisztitSikertelen),
  visszajatszasFut: false,
}

const figyelok = new Set<() => void>()

/**
 * Új állapot közzététele. A `sor` és a `sikertelen` mindig MEZŐNKÉNT
 * tisztítva íródik ki — a PIN-tilalom így a mentési úton is érvényes.
 */
function kozzetesz(kovetkezo: OfflineAllapot): void {
  allapot = kovetkezo
  ir(SOR_KULCS, JSON.stringify(kovetkezo.sor.map(tisztitMuvelet)))
  ir(SIKERTELEN_KULCS, JSON.stringify(kovetkezo.sikertelen.map(tisztitSikertelen)))
  for (const f of figyelok) f()
}

/** Feliratkozás az állapotváltozásra. Leiratkozó függvényt ad vissza. */
export function subscribe(figyelo: () => void): () => void {
  figyelok.add(figyelo)
  return () => {
    figyelok.delete(figyelo)
  }
}

/** A pillanatnyi állapot. A referencia csak változáskor cserélődik. */
export function getSnapshot(): OfflineAllapot {
  return allapot
}

/** Új azonosító. A `crypto.randomUUID` régi böngészőkön hiányozhat. */
function ujId(): string {
  const c = globalThis.crypto as Crypto | undefined
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `o-${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`
}

// ---------------------------------------------------------------------------
// Sorba tétel
// ---------------------------------------------------------------------------

/**
 * Egy be- vagy kilépés sorba tétele.
 *
 * A paraméter alakja szándékosan szűk: PIN-t átadni TÍPUSHIBA. És mert a
 * művelet mezőnként épül fel (nem `{ ...input }`), a típust megkerülve
 * átadott PIN sem jut be a sorba — ezt a teszt is kipróbálja.
 */
export function enqueue(input: {
  employeeId: string
  employeeName: string
  tipus: OfflineMuveletTipus
  /** Alapértelmezésben a hívás pillanata. */
  at?: string
}): OfflineMuvelet {
  const muvelet: OfflineMuvelet = {
    id: ujId(),
    employeeId: input.employeeId,
    employeeName: input.employeeName,
    tipus: input.tipus,
    at: input.at ?? new Date().toISOString(),
    probalkozas: 0,
  }
  kozzetesz({ ...allapot, sor: [...allapot.sor, muvelet] })
  return muvelet
}

/** A sorban álló műveletek (a kioszk-kártya ebből egészíti ki az állapotát). */
export function listaSor(): OfflineMuvelet[] {
  return allapot.sor
}

/** A véglegesen elutasított műveletek. */
export function listaSikertelen(): SikertelenMuvelet[] {
  return allapot.sikertelen
}

/** Egy sikertelen művelet visszatétele a sorba (a panel „Újra" gombja). */
export function ujraprobal(id: string): void {
  const talalt = allapot.sikertelen.find((m) => m.id === id)
  if (!talalt) return
  const { failedAt: _f, status: _s, message: _m, ...alap } = talalt
  kozzetesz({
    ...allapot,
    sor: [...allapot.sor, { ...alap, probalkozas: 0 }],
    sikertelen: allapot.sikertelen.filter((m) => m.id !== id),
  })
}

/** Egy sikertelen művelet végleges eldobása (a panel „Eldob" gombja). */
export function eldob(id: string): void {
  kozzetesz({ ...allapot, sikertelen: allapot.sikertelen.filter((m) => m.id !== id) })
}

/** Minden sikertelen művelet eldobása. */
export function eldobMind(): void {
  kozzetesz({ ...allapot, sikertelen: [] })
}

// ---------------------------------------------------------------------------
// Visszajátszás
// ---------------------------------------------------------------------------

/**
 * Végleges-e az elutasítás.
 *
 * 4xx = a szerver megértette és elutasította → nincs értelme újrapróbálni,
 * megy a panelbe. Kivétel a három átmeneti státusz (408 időtúllépés,
 * 425 túl korai, 429 sebességkorlát) és minden 5xx / hálózati hiba (0),
 * mert azok később sikerülhetnek.
 *
 * A 401 SZÁNDÉKOSAN átmeneti: ott a MUNKAMENET a hibás, nem a művelet —
 * újrabejelentkezés után magától felmegy. A 403 viszont marad végleges: az
 * már valódi elutasítás (rossz szerep), azon a bejelentkezés sem segít.
 * Hurkot nem okoz, mert a visszajátszás él-alapú (mount + offline→online
 * átmenet), triggerenként egy kérés. A becsületes plafon: ha a munkamenet
 * tartósan halott, a műveletek a sorban várnak (a kioszk „N sorban" jelzője
 * mutatja őket), és `MAX_PROBALKOZAS` kísérlet után a panelbe kerülnek.
 */
export function veglegesElutasitas(status: number): boolean {
  if (status === 401 || status === 408 || status === 425 || status === 429) return false
  return status >= 400 && status < 500
}

/**
 * Ennyi ÁTMENETI hiba után a művelet a panelbe kerül.
 *
 * A `probalkozas` ezért van benne a rekordban. A számláló él-alapú: egy
 * visszajátszási menet egyet ad hozzá, tehát ez ~5 újracsatlakozás, nem 5
 * másodperc. Enélkül egy beragadt művelet (halott munkamenet, hiányzó nyitott
 * sáv) ÖRÖKRE blokkolná a sor elejét — a mögötte állók sem mennének fel soha.
 */
const MAX_PROBALKOZAS = 5

function hibaStatusz(err: unknown): number {
  const e = err as ApiHibaSzeru | null
  return typeof e?.status === 'number' ? e.status : 0
}

function hibaUzenet(err: unknown): string {
  const e = err as ApiHibaSzeru | null
  return typeof e?.message === 'string' && e.message !== '' ? e.message : 'Ismeretlen hiba'
}

/**
 * A sor visszajátszása.
 *
 * SORREND SZÁMÍT: egy „távozás" nem mehet fel a hozzá tartozó „érkezés" előtt
 * (a szerver a nyitott sávot zárja le, nem az `at` alapján párosít), ezért az
 * első ÁTMENETI hibánál megállunk, és a maradék a sorban vár. A VÉGLEGES
 * elutasítás viszont nem állítja meg a menetet: az a művelet átkerül a
 * panelbe, és a többi megy tovább.
 *
 * Párhuzamos hívás ellen egy egyszerű zászló véd — egy tablet, egy sor.
 */
export async function replayAll(kuldo: Kuldo): Promise<VisszajatszasEredmeny> {
  if (allapot.visszajatszasFut || allapot.sor.length === 0) {
    return { sikeres: 0, sikertelen: 0, maradt: allapot.sor.length }
  }
  kozzetesz({ ...allapot, visszajatszasFut: true })

  const maradek = [...allapot.sor]
  // A menet közben (offline gombnyomásból) érkező ÚJ műveletek nem veszhetnek
  // el: a végén csak az ITT ismert azonosítókat cseréljük le.
  const ismertIdk = new Set(maradek.map((m) => m.id))
  const ujSikertelen: SikertelenMuvelet[] = []
  let sikeres = 0

  try {
    while (maradek.length > 0) {
      const muvelet = { ...maradek[0], probalkozas: maradek[0].probalkozas + 1 }
      try {
        await kuldo(muvelet)
        maradek.shift()
        sikeres += 1
      } catch (err) {
        const status = hibaStatusz(err)
        const beragadt = muvelet.probalkozas >= MAX_PROBALKOZAS
        if (!veglegesElutasitas(status) && !beragadt) {
          // Átmeneti hiba: a művelet a sor elején marad, a sorrend sértetlen.
          maradek[0] = muvelet
          break
        }
        maradek.shift()
        ujSikertelen.push({
          ...muvelet,
          failedAt: new Date().toISOString(),
          status,
          message: beragadt
            ? `Többszöri sikertelen kísérlet (${muvelet.probalkozas}): ${hibaUzenet(err)}`
            : hibaUzenet(err),
        })
        // A beragadt művelet félretétele UTÁN megállunk: a sorrendet a
        // következő menet őrzi tovább, most csak a torlódást oldottuk fel.
        if (beragadt) break
      }
    }
  } finally {
    const kozbenErkezett = allapot.sor.filter((m) => !ismertIdk.has(m.id))
    kozzetesz({
      ...allapot,
      sor: [...maradek, ...kozbenErkezett],
      sikertelen: [...allapot.sikertelen, ...ujSikertelen],
      visszajatszasFut: false,
    })
  }

  return { sikeres, sikertelen: ujSikertelen.length, maradt: maradek.length }
}

// ---------------------------------------------------------------------------
// A valódi visszajátszás (kapcsolat + végpont)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Eszközkód (a tablet saját azonossága)
// ---------------------------------------------------------------------------

/** A tárolt eszközkód, vagy `null`. Nem hibázik, ha nincs tárhely. */
export function getEszkozkod(): string | null {
  const ertek = olvas(ESZKOZKOD_KULCS)
  return ertek === null || ertek === '' ? null : ertek
}

/**
 * Eszközkód beállítása (a Kioszk oldal beállító paneljéből). Üres szöveg =
 * törlés erről a gépről; a szerveren tárolt kód ettől él tovább.
 *
 * ponytail: NEM közli a `figyelok`-kal. A kód nem az `OfflineAllapot` része
 * (a sorral semmi dolga), a beállító panel pedig a saját `useState`-jéből
 * rajzol — egy értesítés itt úgysem indítana újrarajzolást, mert a
 * `getSnapshot` referenciája változatlan maradna.
 */
export function setEszkozkod(kod: string): void {
  ir(ESZKOZKOD_KULCS, kod.trim())
}

/**
 * A `POST /attendance/offline-punch` küldője.
 *
 * PIN nincs a törzsben — nem is lehet. Az AZONOSSÁG kétféle lehet (F4):
 *
 *   - a műhelyi tablet az `x-kiosk-token` fejlécben küldi az ESZKÖZKÓDOT, és
 *     ezzel bárkinek visszajátszhatja a bélyegzését (ez a kioszk létoka);
 *   - kód nélkül a bejelentkezett munkamenet marad, és a szerver kizárólag a
 *     SAJÁT bélyegzést fogadja el (adminnak bárkiét).
 *
 * Kód nélkül tehát a kioszk nem áll le: a bejelentkezett ember a saját
 * érkezését/távozását offline is rögzítheti. Ami idegen dolgozóra megy, azt a
 * szerver 403-mal utasítja el, és a `veglegesElutasitas` szerint a művelet a
 * LÁTHATÓ „Sikertelen műveletek" panelbe kerül a szerver magyar üzenetével —
 * ami megmondja, hogy a tabletet be kell állítani. Némán semmi nem vész el.
 */
const valodiKuldo: Kuldo = async (muvelet) => {
  const kod = getEszkozkod()
  await apiFetch('/attendance/offline-punch', {
    method: 'POST',
    ...(kod === null ? {} : { headers: { 'x-kiosk-token': kod } }),
    body: { employeeId: muvelet.employeeId, tipus: muvelet.tipus, at: muvelet.at },
  })
}

/**
 * Visszajátszás, ha van mit és van kapcsolat.
 *
 * Sikeres feltöltés után invalidálunk: az SSE is szólna (a szerver
 * `broadcast('attendance', …)`-t küld), de a hálózat visszatérése után az
 * SSE-kapcsolat maga is épp újraépül, és a közben kiment eseményt lekéshetné.
 */
export async function visszajatszasHaLehet(): Promise<VisszajatszasEredmeny> {
  if (!getKapcsolat().online || allapot.sor.length === 0) {
    return { sikeres: 0, sikertelen: 0, maradt: allapot.sor.length }
  }
  const eredmeny = await replayAll(valodiKuldo)
  if (eredmeny.sikeres > 0 || eredmeny.sikertelen > 0) {
    await queryClient.invalidateQueries({ queryKey: keys.resource('attendance') })
  }
  return eredmeny
}

/**
 * 35. döntés: NEM saját figyelő. A `ConnectionBanner` az egyetlen
 * kapcsolat-állapotgép; itt csak arra a pillanatra várunk, amikor a kapcsolat
 * VISSZAJÖN. Modul-szinten fut, nem komponensben: a sornak akkor is le kell
 * ürülnie, ha a tablet épp nem a kioszk-oldalon áll.
 */
let elozoOnline = getKapcsolat().online
subscribeKapcsolat(() => {
  const most = getKapcsolat().online
  const visszajott = most && !elozoOnline
  elozoOnline = most
  if (visszajott) void visszajatszasHaLehet()
})

// ---------------------------------------------------------------------------
// React-kötés
// ---------------------------------------------------------------------------

/**
 * Az offline sor állapota React-ben.
 *
 * ponytail: `useSyncExternalStore` egyetlen modul-szintű állapotra — nincs
 * context és nincs provider. A sor a kioszk-oldalon és a sikertelen-panelen
 * kell, ennyi fogyasztóhoz a store bőven elég.
 */
export function useOfflineQueue(): OfflineAllapot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
