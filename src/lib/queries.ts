/**
 * A TanStack Query réteg — a rendszer EGYETLEN adatrétege a kliensen.
 *
 * A v3.5.1-ben négy réteg élt egymás mellett (`useServerCrud`, Dexie-repók,
 * `kvStore`, `useLiveQuery`), plusz a `makeSyncSetter` JSON-diffelő adapter.
 * Itt egy minta van: query-kulcs = `[resource, ...]`, és ugyanaz a
 * `resource` az URL-szegmens és az SSE-esemény típusa is (`@/lib/sse`) —
 * 8. és 24. döntés.
 *
 * Két, a v3-ban megerősített hibát javít:
 *
 *  - **A nem-409 hibák némán reloadoltak**, a `removeMany` `catch`-e üres volt:
 *    a szerkesztés nyom nélkül visszaállt, üzenet nélkül. Itt MINDEN hibás
 *    mutáció visszagörget, ÉS a globális `mutationCache.onError`
 *    (`@/lib/queryClient`) láthatóvá teszi — a lokális `onError`-ok a 22. és
 *    34. döntés szerint NEM hívnak `errorToToast`-ot, csak rollbackelnek.
 *  - **A 409 néma reload volt.** Itt modális dialógus nyílik, ami mezőnként
 *    mutatja a saját és a szerver-verzió különbségét, és a felhasználó dönt
 *    (`@/components/UtkozesDialog`).
 */
import {
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { apiFetch, isApiError } from '@/lib/apiFetch'
import { queryClient } from '@/lib/queryClient'

/** Minden szerkeszthető rekord minimum ennyit tud. Az `updatedAt` a verzió. */
export interface Versioned {
  id: string
  updatedAt: string
  [key: string]: unknown
}

/** A `GET /api/v1/<resource>` szerver-oldali szűrő-paraméterei (terv 2.2.3). */
export interface ListParams {
  q?: string
  from?: string
  to?: string
  status?: string
  /** Vevőre szűkítés — a szerver szűr, nem a betöltött oldal. */
  customerId?: string
  /** `mezo` vagy `-mezo` (csökkenő). */
  sort?: string
  limit?: number
  offset?: number
}

export interface ListResult<T> {
  items: T[]
  total: number
}

/** A verzió-fejléc neve. A szerver `concurrency.ts`-e ugyanezt olvassa. */
const VERSION_HEADER = 'x-if-unmodified-since'

/* ------------------------------------------------------------------ *
 * Query-kulcsok
 * ------------------------------------------------------------------ */

/**
 * A kulcs ELSŐ eleme mindig a resource neve — az SSE-kliens ezt invalidálja
 * (`invalidateQueries({ queryKey: [type] })`), tehát minden lista és minden
 * egyedi rekord egyszerre frissül.
 */
export const keys = {
  resource: (resource: string) => [resource] as const,
  list: (resource: string, params: ListParams = {}) => [resource, 'list', params] as const,
  item: (resource: string, id: string) => [resource, 'item', id] as const,
}

function queryString(params: ListParams): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text === '' ? '' : `?${text}`
}

/* ------------------------------------------------------------------ *
 * Olvasás
 * ------------------------------------------------------------------ */

export function useList<T>(
  resource: string,
  params: ListParams = {},
): UseQueryResult<ListResult<T>> {
  return useQuery({
    queryKey: keys.list(resource, params),
    queryFn: () => apiFetch<ListResult<T>>(`/${resource}${queryString(params)}`),
  })
}

export function useItem<T>(resource: string, id: string | undefined): UseQueryResult<T> {
  return useQuery({
    queryKey: keys.item(resource, id ?? ''),
    queryFn: () => apiFetch<T>(`/${resource}/${id as string}`),
    enabled: typeof id === 'string' && id !== '',
  })
}

/* ------------------------------------------------------------------ *
 * Ütközés-tár (409)
 * ------------------------------------------------------------------ */

export interface Elteres {
  mezo: string
  sajat: unknown
  szerver: unknown
}

export interface Utkozes {
  resource: string
  id: string
  /** A rekord, amiből a szerkesztés indult. */
  alap: Versioned
  /** A szerveren MOST álló rekord (a 409-es boríték `current` mezője). */
  szerver: Versioned
  /** Amit a felhasználó menteni akart. */
  sajat: Record<string, unknown>
  /** Mezőnkénti eltérés a MENTENI AKART mezőkön — ezt mutatja a dialógus. */
  elteresek: Elteres[]
  /** Hány TOVÁBBI mező mozdult el közben a szerveren (a döntéshez nem kell). */
  egyebek: number
  /** „Az én verzióm nyer": újraküldés a szerver aktuális verziójáról. */
  ujraKuldes: () => void
  /** „A szerveré nyer": elvetés, a friss adat marad. */
  elvetes: () => void
}

let utkozes: Utkozes | null = null
const utkozesListeners = new Set<() => void>()

function setUtkozes(next: Utkozes | null): void {
  if (utkozes === next) return
  utkozes = next
  for (const listener of utkozesListeners) listener()
}

function subscribeUtkozes(listener: () => void): () => void {
  utkozesListeners.add(listener)
  return () => {
    utkozesListeners.delete(listener)
  }
}

/** A nyitott ütközés, vagy `null`. A `UtkozesDialog` erre épül. */
export function useUtkozes(): Utkozes | null {
  return useSyncExternalStore(
    subscribeUtkozes,
    () => utkozes,
    () => null,
  )
}

/** A dialógus bezárása kívülről (pl. Esc). */
export function zarUtkozes(): void {
  setUtkozes(null)
}

/** Egyenlőség érték-alapon, hogy a JSON-mezők ne mutassanak hamis eltérést. */
function egyenlo(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * A DÖNTÉSHEZ tartozó eltérések: kizárólag azok a mezők, amiket a felhasználó
 * ténylegesen menteni akart (a patch kulcsai).
 *
 * ILLESZTÉSI JAVÍTÁS (FEL-01). Eddig a patch kulcsai a TELJES szerver-rekord
 * kulcsaival uniózódtak, tehát a táblázat olyan sorokat is felsorolt,
 * amikhez a felhasználó hozzá sem nyúlt — és azokra a „A te verziód" oszlop
 * valótlant állított: a szerkesztés előtti alapértéket, vagy „—"-t egy olyan
 * oszlopra, ami a régi rekordban még nem is létezett. (Mérve: egy lövésszám-
 * javításnál négy sor, ebből három szerver-számolta mező.) A többi elmozdult
 * mezőt nem hallgatjuk el — a dialógus egy mondatban kimondja a számukat.
 */
export function elteresekBol(
  alap: Versioned,
  szerver: Versioned,
  sajat: Record<string, unknown>,
): { elteresek: Elteres[]; egyebek: number } {
  const kihagy = new Set(['id', 'createdAt', 'updatedAt'])
  const elteresek: Elteres[] = []
  for (const mezo of Object.keys(sajat)) {
    if (kihagy.has(mezo)) continue
    if (egyenlo(sajat[mezo], szerver[mezo])) continue
    elteresek.push({ mezo, sajat: sajat[mezo], szerver: szerver[mezo] })
  }
  let egyebek = 0
  for (const mezo of Object.keys(szerver)) {
    if (kihagy.has(mezo) || mezo in sajat) continue
    if (!egyenlo(alap[mezo], szerver[mezo])) egyebek += 1
  }
  return { elteresek, egyebek }
}

/** A 409-es boríték `current` mezője: a szerver aktuális rekordja. */
function utkozesRekord(error: unknown): Versioned | null {
  if (!isApiError(error) || error.status !== 409) return null
  const current = error.current
  if (current === null || typeof current !== 'object') return null
  const record = current as Versioned
  return typeof record.id === 'string' && typeof record.updatedAt === 'string' ? record : null
}

/* ------------------------------------------------------------------ *
 * Írás
 * ------------------------------------------------------------------ */

/** Az összes `[resource, ...]` query pillanatképe — a rollback ebből dolgozik. */
type Pillanatkep = Array<[readonly unknown[], unknown]>

function pillanatkep(resource: string): Pillanatkep {
  return queryClient.getQueriesData({ queryKey: keys.resource(resource) }) as Pillanatkep
}

function visszaallit(kep: Pillanatkep): void {
  for (const [key, data] of kep) queryClient.setQueryData(key, data)
}

/** Optimista beírás: a nyitott listákban és az egyedi rekordban is. */
function optimistaFrissites(resource: string, id: string, patch: Record<string, unknown>): void {
  queryClient.setQueriesData<unknown>({ queryKey: keys.resource(resource) }, (old: unknown) => {
    if (old === undefined || old === null) return old
    if (Array.isArray((old as ListResult<Versioned>).items)) {
      const lista = old as ListResult<Versioned>
      return {
        ...lista,
        items: lista.items.map((row) => (row.id === id ? { ...row, ...patch } : row)),
      }
    }
    const rekord = old as Versioned
    return rekord.id === id ? { ...rekord, ...patch } : old
  })
}

export function useCreate<T>(
  resource: string,
): UseMutationResult<T, Error, Record<string, unknown>> {
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<T>(`/${resource}`, { method: 'POST', body }),
    // Hibaágra itt nincs semmi: a globális `mutationCache.onError` szól
    // (22. döntés — lokális `errorToToast` dupla toastot adna).
    onSuccess: () => {
      toast.success('Létrehozva.')
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.resource(resource) })
    },
  })
}

export interface UpdateVars {
  /** A szerkesztés alapjául vett rekord — az `updatedAt`-ja a verzió. */
  alap: Versioned
  /** A módosított mezők. */
  patch: Record<string, unknown>
}

/**
 * Módosítás optimista frissítéssel, KÖTELEZŐ verzió-fejléccel.
 *
 * A fejléc soha nem feltételes: ha hiányozna, a szerver 428-at adna, és a
 * hiba fejlesztéskor azonnal kibukik. A v3-ban a fejléc opcionális volt,
 * tehát a védelem véletlenül kikapcsolható maradt.
 */
export function useUpdate<T extends Versioned>(
  resource: string,
): UseMutationResult<T, Error, UpdateVars, Pillanatkep> {
  const mutation = useMutation<T, Error, UpdateVars, Pillanatkep>({
    mutationFn: ({ alap, patch }) =>
      apiFetch<T>(`/${resource}/${alap.id}`, {
        method: 'PATCH',
        headers: { [VERSION_HEADER]: alap.updatedAt },
        body: patch,
      }),

    onMutate: async ({ alap, patch }) => {
      await queryClient.cancelQueries({ queryKey: keys.resource(resource) })
      const kep = pillanatkep(resource)
      optimistaFrissites(resource, alap.id, patch)
      return kep
    },

    // 34. döntés: itt CSAK az történik, amit a globális kezelő nem tud —
    // rollback és 409 → ütközés-tár. A toastot a `mutationCache.onError`
    // mondja ki (a `current`-es 409-et kihagyja, mert a dialógus a felület).
    onError: (error, vars, kep) => {
      if (kep) visszaallit(kep)

      const szerver = utkozesRekord(error)
      if (szerver) {
        // Nem toast: a szerkesztés nem veszhet el egy eltűnő üzenetben.
        setUtkozes({
          resource,
          id: vars.alap.id,
          alap: vars.alap,
          szerver,
          sajat: vars.patch,
          ...elteresekBol(vars.alap, szerver, vars.patch),
          ujraKuldes: () => {
            setUtkozes(null)
            // A szerver AKTUÁLIS verziójával küldjük újra: a fejléc így egyezik,
            // és a saját mezőink nyernek.
            mutation.mutate({ alap: szerver, patch: vars.patch })
          },
          elvetes: () => {
            setUtkozes(null)
            void queryClient.invalidateQueries({ queryKey: keys.resource(resource) })
          },
        })
      }
    },

    onSuccess: () => {
      toast.success('Mentve.')
    },

    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.resource(resource) })
    },
  })

  return mutation
}

export function useRemove(resource: string): UseMutationResult<void, Error, string, Pillanatkep> {
  return useMutation<void, Error, string, Pillanatkep>({
    mutationFn: (id) => apiFetch<void>(`/${resource}/${id}`, { method: 'DELETE' }),

    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: keys.resource(resource) })
      const kep = pillanatkep(resource)
      queryClient.setQueriesData<unknown>({ queryKey: keys.resource(resource) }, (old: unknown) => {
        if (old === undefined || old === null) return old
        const lista = old as ListResult<Versioned>
        if (!Array.isArray(lista.items)) return old
        const items = lista.items.filter((row) => row.id !== id)
        return {
          ...lista,
          items,
          total: Math.max(0, lista.total - (lista.items.length - items.length)),
        }
      })
      return kep
    },

    // A v3 `removeMany`-jének üres `catch`-e után a törölt sor visszatért,
    // üzenet nélkül. Itt a visszagörgetés a miénk, a toast a globális
    // `mutationCache.onError`-é (22. döntés) — valami MINDIG látszik.
    onError: (_error, _id, kep) => {
      if (kep) visszaallit(kep)
    },

    onSuccess: () => {
      toast.success('A lomtárba került.')
    },

    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.resource(resource) })
    },
  })
}
