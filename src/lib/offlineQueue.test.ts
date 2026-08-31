/**
 * Az offline sor KÖTELEZŐ tesztjei (spec 5.4 + hiba-taxonómia „Hálózati /
 * offline hiba"):
 *
 *  1. A sor SEHOL nem tartalmaz PIN-t — sem a memóriában, sem a tárolt
 *     JSON-ban, akkor sem, ha valaki erőszakkal beírja.
 *  2. A visszajátszáskor véglegesen elutasított (4xx) művelet a „Sikertelen
 *     műveletek" panelbe kerül, nem vész el és nem megy a konzolba.
 *
 * A modul állapota modul-szintű, ezért minden teszt előtt tiszta lappal
 * indulunk (`resetModules` + a tárhely ürítése).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SOR_KULCS = 'pp-kioszk-sor'
const SIKERTELEN_KULCS = 'pp-kioszk-sikertelen'

/** Minimális localStorage a Node-futáshoz (jsdom nélkül is fut a teszt). */
function tarhelyet_ad(): Map<string, string> {
  const map = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
    },
  })
  return map
}

let tarhely: Map<string, string>

async function betoltModul() {
  return await import('./offlineQueue.js')
}

beforeEach(() => {
  vi.resetModules()
  tarhely = tarhelyet_ad()
})

describe('offline sor — a PIN sosem kerül tárolásra', () => {
  it('a sorba tett művelet nem tartalmaz PIN-mezőt', async () => {
    const { enqueue, listaSor } = await betoltModul()

    enqueue({ employeeId: 'u-1', employeeName: 'Kovács Ádám', tipus: 'in' })

    const [muvelet] = listaSor()
    expect(muvelet.employeeId).toBe('u-1')
    expect(Object.keys(muvelet).sort()).toEqual([
      'at',
      'employeeId',
      'employeeName',
      'id',
      'probalkozas',
      'tipus',
    ])
    expect('pin' in muvelet).toBe(false)
  })

  it('a tárolt JSON-ban sincs PIN, még erőszakkal átadott mezővel sem', async () => {
    const { enqueue } = await betoltModul()

    // Típusszinten ez hiba; futásidőben kikényszerítjük, hogy a mezőnkénti
    // újraépítés bizonyítottan kiszűrje.
    const beszurt = { employeeId: 'u-1', employeeName: 'Kovács Ádám', tipus: 'in', pin: '4821' }
    enqueue(beszurt as Parameters<typeof enqueue>[0])

    const tarolt = tarhely.get(SOR_KULCS) ?? ''
    expect(tarolt).not.toContain('4821')
    expect(tarolt).not.toContain('pin')
  })

  it('a betöltés is kiszűri a kézzel a tárhelyre írt PIN-t', async () => {
    tarhely.set(
      SOR_KULCS,
      JSON.stringify([
        {
          id: 'o-1',
          employeeId: 'u-1',
          employeeName: 'Kovács Ádám',
          tipus: 'in',
          at: '2026-08-29T05:00:00.000Z',
          probalkozas: 0,
          pin: '4821',
        },
      ]),
    )

    const { listaSor } = await betoltModul()
    const [muvelet] = listaSor()

    expect(muvelet.id).toBe('o-1')
    expect('pin' in muvelet).toBe(false)
    expect(JSON.stringify(listaSor())).not.toContain('4821')
  })
})

describe('visszajátszás — a 4xx a Sikertelen műveletek panelbe kerül', () => {
  it('a véglegesen elutasított művelet nem vész el', async () => {
    const { enqueue, replayAll, listaSor, listaSikertelen } = await betoltModul()

    enqueue({ employeeId: 'u-1', employeeName: 'Kovács Ádám', tipus: 'in' })

    const eredmeny = await replayAll(async () => {
      throw Object.assign(new Error('Ennek a dolgozónak már van nyitott munkaidő-sávja'), {
        status: 409,
      })
    })

    expect(eredmeny).toEqual({ sikeres: 0, sikertelen: 1, maradt: 0 })
    expect(listaSor()).toHaveLength(0)

    const [hibas] = listaSikertelen()
    expect(hibas.status).toBe(409)
    expect(hibas.message).toBe('Ennek a dolgozónak már van nyitott munkaidő-sávja')
    expect(hibas.employeeName).toBe('Kovács Ádám')

    // A panel tartalma túléli az újratöltést is.
    expect(tarhely.get(SIKERTELEN_KULCS) ?? '').toContain('409')
  })

  it('az átmeneti hiba a sorban tartja a műveletet, és megőrzi a sorrendet', async () => {
    const { enqueue, replayAll, listaSor, listaSikertelen } = await betoltModul()

    enqueue({ employeeId: 'u-1', employeeName: 'Kovács Ádám', tipus: 'in' })
    enqueue({ employeeId: 'u-1', employeeName: 'Kovács Ádám', tipus: 'out' })

    const eredmeny = await replayAll(async () => {
      throw Object.assign(new Error('Nem érhető el a szerver'), { status: 503 })
    })

    expect(eredmeny).toEqual({ sikeres: 0, sikertelen: 0, maradt: 2 })
    expect(listaSikertelen()).toHaveLength(0)
    // A „távozás" nem előzheti meg a saját „érkezését".
    expect(listaSor().map((m) => m.tipus)).toEqual(['in', 'out'])
    expect(listaSor()[0].probalkozas).toBe(1)
  })

  it('a végleges elutasítás nem állítja meg a menetet', async () => {
    const { enqueue, replayAll, listaSor, listaSikertelen } = await betoltModul()

    enqueue({ employeeId: 'u-1', employeeName: 'Kovács Ádám', tipus: 'in' })
    enqueue({ employeeId: 'u-2', employeeName: 'Tóth Bence', tipus: 'in' })

    const eredmeny = await replayAll(async (muvelet) => {
      if (muvelet.employeeId === 'u-1') {
        throw Object.assign(new Error('Érvénytelen kérés'), { status: 400 })
      }
    })

    expect(eredmeny).toEqual({ sikeres: 1, sikertelen: 1, maradt: 0 })
    expect(listaSor()).toHaveLength(0)
    expect(listaSikertelen().map((m) => m.employeeId)).toEqual(['u-1'])
  })

  it('a panelből visszatett művelet újra a sorba kerül', async () => {
    const { enqueue, replayAll, ujraprobal, eldob, listaSor, listaSikertelen } =
      await betoltModul()

    enqueue({ employeeId: 'u-1', employeeName: 'Kovács Ádám', tipus: 'in' })
    await replayAll(async () => {
      throw Object.assign(new Error('Hibás kérés'), { status: 422 })
    })

    const [hibas] = listaSikertelen()
    ujraprobal(hibas.id)

    expect(listaSikertelen()).toHaveLength(0)
    expect(listaSor()).toHaveLength(1)
    expect(listaSor()[0].probalkozas).toBe(0)
    expect(JSON.stringify(listaSor())).not.toContain('status')

    // A második körben eldobjuk — ez az egyetlen út, amin adat eltűnhet, és
    // az is emberi döntés.
    await replayAll(async () => {
      throw Object.assign(new Error('Hibás kérés'), { status: 422 })
    })
    eldob(listaSikertelen()[0].id)
    expect(listaSikertelen()).toHaveLength(0)
  })
})

describe('veglegesElutasitas — a besorolás', () => {
  it('a 4xx végleges, a 401/408/425/429, az 5xx és a hálózati hiba nem', async () => {
    const { veglegesElutasitas } = await betoltModul()

    expect(veglegesElutasitas(400)).toBe(true)
    // A 403 marad végleges: rossz szerep — azon a bejelentkezés sem segít.
    expect(veglegesElutasitas(403)).toBe(true)
    expect(veglegesElutasitas(409)).toBe(true)
    expect(veglegesElutasitas(422)).toBe(true)
    expect(veglegesElutasitas(428)).toBe(true)

    // A 401-nél a MUNKAMENET a hibás, nem a művelet: újrabejelentkezés után
    // magától felmegy, ezért nem dobjuk a panelbe (minőségi kör).
    expect(veglegesElutasitas(401)).toBe(false)
    expect(veglegesElutasitas(408)).toBe(false)
    expect(veglegesElutasitas(425)).toBe(false)
    expect(veglegesElutasitas(429)).toBe(false)
    expect(veglegesElutasitas(500)).toBe(false)
    expect(veglegesElutasitas(503)).toBe(false)
    expect(veglegesElutasitas(0)).toBe(false)
  })
})

describe('a beragadt művelet nem blokkolja örökre a sort', () => {
  it('öt átmeneti hiba után a panelbe kerül, és a mögötte álló felmehet', async () => {
    const { enqueue, replayAll, listaSor, listaSikertelen } = await betoltModul()

    enqueue({ employeeId: 'u-1', employeeName: 'Kovács Ádám', tipus: 'in' })
    enqueue({ employeeId: 'u-2', employeeName: 'Tóth Bence', tipus: 'in' })

    // Négy menet: a sor eleje makacsul 401-et kap (halott munkamenet), de a
    // sorrend miatt senki nem előzheti meg.
    for (let i = 0; i < 4; i += 1) {
      const kozben = await replayAll(async () => {
        throw Object.assign(new Error('A munkamenet lejárt, jelentkezz be újra.'), { status: 401 })
      })
      expect(kozben).toEqual({ sikeres: 0, sikertelen: 0, maradt: 2 })
    }
    expect(listaSor()[0].probalkozas).toBe(4)

    // Az ötödik menetben félretesszük — enélkül a mögötte álló Tóth Bence
    // érkezése SOHA nem menne fel.
    const otodik = await replayAll(async () => {
      throw Object.assign(new Error('A munkamenet lejárt, jelentkezz be újra.'), { status: 401 })
    })
    expect(otodik).toEqual({ sikeres: 0, sikertelen: 1, maradt: 1 })
    expect(listaSikertelen()[0].message).toContain('Többszöri sikertelen kísérlet')
    expect(listaSor().map((m) => m.employeeId)).toEqual(['u-2'])

    // A torlódás feloldva: a következő menetben a második művelet felmegy.
    expect(await replayAll(async () => {})).toEqual({ sikeres: 1, sikertelen: 0, maradt: 0 })
  })
})

describe('tárhely — írási hiba (privát mód, tele kvóta)', () => {
  /** A `getItem` MŰKÖDIK (elavult értéket ad), a `setItem` DOB. */
  function iroKepetlenTarhely(kezdet: Record<string, string>): Map<string, string> {
    const map = new Map(Object.entries(kezdet))
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: () => {
          throw new Error('QuotaExceededError')
        },
        removeItem: (k: string) => void map.delete(k),
        clear: () => map.clear(),
      },
    })
    return map
  }

  it('a sikertelen írás nem üríti ki a Sikertelen panelt', async () => {
    // A sor tárolt értéke SÉRÜLT: a `betolt` kiírná az üres tömböt, de az
    // írás dob → innentől a memória preferált. A panel kulcsát viszont a
    // memória még nem ismeri, ezért ott TOVÁBBRA IS a tárhely az igazság —
    // különben a véglegesen elutasított rögzítések némán eltűnnének.
    iroKepetlenTarhely({
      [SOR_KULCS]: '{ ez nem JSON',
      [SIKERTELEN_KULCS]: JSON.stringify([
        {
          id: 'o-1',
          employeeId: 'u-1',
          employeeName: 'Kovács Ádám',
          tipus: 'in',
          at: '2026-08-29T05:00:00.000Z',
          probalkozas: 1,
          failedAt: '2026-08-29T05:01:00.000Z',
          status: 409,
          message: 'Ennek a dolgozónak már van nyitott munkaidő-sávja',
        },
      ]),
    })

    const { listaSor, listaSikertelen } = await betoltModul()

    expect(listaSor()).toHaveLength(0)
    expect(listaSikertelen()).toHaveLength(1)
    expect(listaSikertelen()[0].status).toBe(409)
  })

  it('a rögzítés az írás bukása után is megmarad a munkamenetre', async () => {
    const map = iroKepetlenTarhely({})
    const { enqueue, listaSor } = await betoltModul()

    enqueue({ employeeId: 'u-1', employeeName: 'Kovács Ádám', tipus: 'in' })

    expect(listaSor()).toHaveLength(1)
    // A tárhelyre semmi nem jutott ki — a sor mégis él.
    expect(map.size).toBe(0)
  })
})

describe('kioszk-eszközkód (F4) — a tablet saját azonossága', () => {
  const ESZKOZKOD_KULCS = 'pp-kioszk-eszkozkod'

  it('a kód NEM a sorban él — a sor tartalma tőle változatlan', async () => {
    const { setEszkozkod, enqueue, listaSor } = await betoltModul()
    setEszkozkod('titkos-eszkozkod')
    enqueue({ employeeId: 'u-1', employeeName: 'Kovács Ádám', tipus: 'in' })

    // Külön kulcson van, és a sor JSON-jában nyoma sincs.
    expect(tarhely.get(ESZKOZKOD_KULCS)).toBe('titkos-eszkozkod')
    expect(tarhely.get(SOR_KULCS)).not.toContain('titkos-eszkozkod')
    expect(Object.keys(listaSor()[0]).sort()).toEqual([
      'at',
      'employeeId',
      'employeeName',
      'id',
      'probalkozas',
      'tipus',
    ])
  })

  it('üres érték = törlés erről a gépről', async () => {
    const { setEszkozkod, getEszkozkod } = await betoltModul()
    setEszkozkod('valami')
    expect(getEszkozkod()).toBe('valami')
    setEszkozkod('')
    expect(getEszkozkod()).toBeNull()
  })

  it('a kód a `x-kiosk-token` FEJLÉCBE megy, nem a törzsbe — kód nélkül fejléc sincs', async () => {
    // A `visszajatszasHaLehet` a valódi küldőt hívja, az pedig az `apiFetch`-et.
    const hivasok: Array<{ path: string; opts: { headers?: Record<string, string>; body?: unknown } }> = []
    vi.doMock('@/lib/apiFetch', () => ({
      ApiError: class extends Error {},
      apiFetch: (path: string, opts: { headers?: Record<string, string>; body?: unknown }) => {
        hivasok.push({ path, opts })
        return Promise.resolve(undefined)
      },
    }))
    vi.doMock('@/components/ConnectionBanner', () => ({
      getKapcsolat: () => ({ online: true }),
      subscribeKapcsolat: () => () => {},
    }))
    vi.doMock('@/lib/queryClient', () => ({
      queryClient: { invalidateQueries: () => Promise.resolve() },
    }))

    const { enqueue, setEszkozkod, visszajatszasHaLehet } = await betoltModul()

    enqueue({ employeeId: 'u-1', employeeName: 'Kovács Ádám', tipus: 'in' })
    await visszajatszasHaLehet()
    expect(hivasok[0].path).toBe('/attendance/offline-punch')
    expect(hivasok[0].opts.headers).toBeUndefined()
    expect(JSON.stringify(hivasok[0].opts.body)).not.toContain('kiosk')

    setEszkozkod('titkos-eszkozkod')
    enqueue({ employeeId: 'u-2', employeeName: 'Nagy Béla', tipus: 'in' })
    await visszajatszasHaLehet()
    expect(hivasok[1].opts.headers).toEqual({ 'x-kiosk-token': 'titkos-eszkozkod' })
  })
})
