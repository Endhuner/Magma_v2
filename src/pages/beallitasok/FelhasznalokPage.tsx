/**
 * `/beallitasok/felhasznalok` — Felhasználók (C1: a kioszk PIN-je nélkül a
 * telepítés-kori admin az EGYETLEN, aki be tud lépni bárhol).
 *
 * A `POST /users` (crudFactory, `apps/api/src/routes/users.ts`) a `pinHash`-t
 * KIHAGYJA az író sémából — helyesen, mert a PIN nem egy sima mező, hanem
 * saját validálást (4–8 számjegy) és bcrypt-hasht kér. A beállítása ezért
 * KÜLÖN végponton megy: `PUT /api/v1/users/:id/pin`, admin-only, törzs
 * `{ pin }`, a válasz SOSEM tartalmaz hasht.
 *
 * SZABÁLY (a PIN sehol nem naplózódik): a mezőérték csak a helyi állapotban
 * él, amíg a mutáció fut — nincs `console.*`, nincs toast a beírt számjeggyel,
 * a hibaszöveg is csak a szerver saját (nem PIN-t visszhangzó) üzenete.
 *
 * SZABÁLY (hibafelület): a törzsadat-mutációk (létrehozás/módosítás/törlés) a
 * globális `mutationCache.onError`-re hagyatkoznak (22./34. döntés) — nincs
 * helyi `errorToToast`. A PIN-mentés viszont SAJÁT felülettel válaszol (a
 * `KioszkPinPad`/`rogzites` mintája, l. `KioszkPage.tsx`): `meta: { csendes:
 * true }` + a mezőn belüli hibaszöveg, mert egy modális toast a kis panel
 * mellett dupla (és a PIN-kontextusból kiszakított) üzenet lenne.
 *
 * Lista + sorszerkesztés + törlés a megszokott `useList`/`useUpdate`/
 * `useRemove` hármas (`@/lib/queries`), `tabla.ts` konstansokkal és
 * `TablaAllapotSor`-ral — ugyanaz a minta, mint a `SablonokPage`/
 * `NapiListaPage`.
 */
import { useMutation, useQuery } from '@tanstack/react-query'
import { Fragment, useState } from 'react'
import type { ReactElement } from 'react'
import { DeviceTabletCamera, Key, PencilSimple, Plus, Trash } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { BTN, FLD, TD, TH } from '@/components/tabla'
import { ApiError, apiFetch } from '@/lib/apiFetch'
import { type UserRole } from '@/lib/auth'
import { formatHuDateTime } from '@/lib/formatDate'
import { keys, useCreate, useList, useRemove, useUpdate, type Versioned } from '@/lib/queries'

// ---------------------------------------------------------------------------
// Szerver-alak — a `users` crudFactory redaktált sora (`pinHash` nélkül).
// ---------------------------------------------------------------------------

interface Dolgozo extends Versioned {
  id: string
  name: string
  email: string
  role: UserRole
  active: boolean
  lastLoginAt: string | null
  createdAt: string
  updatedAt: string
}

const SZEREPEK: UserRole[] = ['admin', 'operator', 'viewer']

const SZEREP_CIMKE: Record<UserRole, string> = {
  admin: 'Admin',
  operator: 'Operátor',
  viewer: 'Megfigyelő',
}

/** A kliens-oldali PIN-hossz-ellenőrzés — kényelem, nem védelem; a szerver
 * `zod`-sémája a mérvadó. Ugyanez a sáv, mint a `PinLoginScreen.tsx`-é. */
const PIN_MIN = 4
const PIN_MAX = 8

const BTNSM = 'inline-flex h-7 items-center rounded-[7px] border border-border-2 bg-surface px-[10px] text-[12px] font-medium disabled:opacity-50'

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

export function FelhasznalokPage(): ReactElement {
  const { data, isPending, isError, error, refetch } = useList<Dolgozo>('users', { limit: 500 })
  const items = data?.items ?? []

  const letrehoz = useCreate<Dolgozo>('users')
  const modosit = useUpdate<Dolgozo>('users')
  const torol = useRemove('users')

  // --- Új felhasználó -----------------------------------------------------
  const [ujNyitva, setUjNyitva] = useState(false)
  const [ujNev, setUjNev] = useState('')
  const [ujSzerep, setUjSzerep] = useState<UserRole>('operator')
  const [ujAktiv, setUjAktiv] = useState(true)

  function ujFelhasznaloLetrehozasa(): void {
    if (ujNev.trim() === '') {
      toast.error('Adj meg nevet')
      return
    }
    letrehoz.mutate(
      { name: ujNev.trim(), role: ujSzerep, active: ujAktiv },
      {
        onSuccess: () => {
          setUjNyitva(false)
          setUjNev('')
          setUjSzerep('operator')
          setUjAktiv(true)
        },
      },
    )
  }

  // --- Sorszerkesztés (név/szerep/aktív) -----------------------------------
  const [szerkesztett, setSzerkesztett] = useState<{
    sor: Dolgozo
    name: string
    role: UserRole
    active: boolean
  } | null>(null)

  function szerkesztesIndit(sor: Dolgozo): void {
    setPinSzerkesztett(null)
    setSzerkesztett({ sor, name: sor.name, role: sor.role, active: sor.active })
  }

  function mentesIndit(): void {
    if (!szerkesztett) return
    if (szerkesztett.name.trim() === '') {
      toast.error('A név nem lehet üres')
      return
    }
    modosit.mutate(
      {
        alap: szerkesztett.sor,
        patch: { name: szerkesztett.name.trim(), role: szerkesztett.role, active: szerkesztett.active },
      },
      { onSuccess: () => setSzerkesztett(null) },
    )
  }

  function torlesIndit(sor: Dolgozo): void {
    const biztos = window.confirm(`Biztosan törlöd: „${sor.name}"? A felhasználó a Lomtárba kerül.`)
    if (biztos) torol.mutate(sor.id)
  }

  // --- PIN beállítása -------------------------------------------------------
  const [pinSzerkesztett, setPinSzerkesztett] = useState<{ sor: Dolgozo; pin: string } | null>(null)
  const [pinHiba, setPinHiba] = useState<string | null>(null)

  function pinIndit(sor: Dolgozo): void {
    setSzerkesztett(null)
    setPinHiba(null)
    setPinSzerkesztett({ sor, pin: '' })
  }

  const pinMentes = useMutation({
    mutationFn: ({ id, pin }: { id: string; pin: string }) =>
      apiFetch(`/users/${id}/pin`, { method: 'PUT', body: { pin } }),
    // Saját felület (l. fájl-fejléc) — a globális toast dupla üzenet lenne,
    // és a PIN-kontextusból kiszakítva kevésbé érthető.
    meta: { csendes: true },
    onSuccess: () => {
      toast.success('PIN beállítva.')
      setPinSzerkesztett(null)
      setPinHiba(null)
    },
    onError: (err) => {
      setPinHiba(err instanceof ApiError ? err.message : 'Váratlan hiba a PIN mentése közben.')
    },
  })

  function pinMentesIndit(): void {
    if (!pinSzerkesztett) return
    if (pinSzerkesztett.pin.length < PIN_MIN || pinSzerkesztett.pin.length > PIN_MAX) {
      setPinHiba(`A PIN ${PIN_MIN}–${PIN_MAX} számjegy legyen`)
      return
    }
    pinMentes.mutate({ id: pinSzerkesztett.sor.id, pin: pinSzerkesztett.pin })
  }

  return (
    <div className="flex flex-col gap-[14px]">
      <KioszkEszkozkod />

      <div className="flex flex-wrap items-center gap-[10px]">
        <div className="flex-1" />
        <span className="text-[13px] text-fg-2">{data ? `${data.total} felhasználó` : ''}</span>
        <button type="button" onClick={() => setUjNyitva(!ujNyitva)} className={BTN}>
          <Plus size={16} />
          Új felhasználó
        </button>
      </div>

      {ujNyitva && (
        <div className="flex flex-wrap items-center gap-[10px] rounded-[var(--radius-lg)] border border-border bg-panel p-[14px]">
          <input
            value={ujNev}
            onChange={(e) => setUjNev(e.target.value)}
            placeholder="Név"
            aria-label="Új felhasználó neve"
            className={`${FLD} min-w-[200px] flex-1`}
          />
          <select
            value={ujSzerep}
            onChange={(e) => setUjSzerep(e.target.value as UserRole)}
            aria-label="Új felhasználó szerepe"
            className={FLD}
          >
            {SZEREPEK.map((r) => (
              <option key={r} value={r}>
                {SZEREP_CIMKE[r]}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={ujAktiv}
              onChange={(e) => setUjAktiv(e.target.checked)}
              className="h-4 w-4"
            />
            Aktív
          </label>
          <button
            type="button"
            onClick={ujFelhasznaloLetrehozasa}
            disabled={letrehoz.isPending || ujNev.trim() === ''}
            className={BTN}
          >
            Létrehozás
          </button>
        </div>
      )}

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              <th className={TH}>Név</th>
              <th className={`${TH} w-[140px]`}>Szerep</th>
              <th className={`${TH} w-[90px]`}>Aktív</th>
              <th className={`${TH} w-[170px]`}>Utolsó belépés</th>
              <th className={`${TH} w-[220px] text-right`}>Művelet</th>
            </tr>
          </thead>
          <tbody>
            {isPending || isError || items.length === 0 ? (
              <TablaAllapotSor
                colSpan={5}
                isLoading={isPending}
                error={error}
                uresSzoveg="Még nincs felhasználó."
                refetch={refetch}
              />
            ) : (
              items.map((sor, i) => {
                const szerkesztes = szerkesztett?.sor.id === sor.id ? szerkesztett : null
                const pinUrlap = pinSzerkesztett?.sor.id === sor.id ? pinSzerkesztett : null

                return (
                  <Fragment key={sor.id}>
                    <tr className={i % 2 === 1 ? 'bg-panel' : undefined}>
                      <td className={`${TD} font-medium`}>
                        {szerkesztes ? (
                          <input
                            value={szerkesztes.name}
                            onChange={(e) => setSzerkesztett({ ...szerkesztes, name: e.target.value })}
                            aria-label="Név"
                            className={FLD}
                          />
                        ) : (
                          sor.name
                        )}
                      </td>
                      <td className={TD}>
                        {szerkesztes ? (
                          <select
                            value={szerkesztes.role}
                            onChange={(e) =>
                              setSzerkesztett({ ...szerkesztes, role: e.target.value as UserRole })
                            }
                            aria-label="Szerep"
                            className={FLD}
                          >
                            {SZEREPEK.map((r) => (
                              <option key={r} value={r}>
                                {SZEREP_CIMKE[r]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          SZEREP_CIMKE[sor.role]
                        )}
                      </td>
                      <td className={TD}>
                        {szerkesztes ? (
                          <input
                            type="checkbox"
                            checked={szerkesztes.active}
                            onChange={(e) =>
                              setSzerkesztett({ ...szerkesztes, active: e.target.checked })
                            }
                            aria-label="Aktív"
                            className="h-4 w-4"
                          />
                        ) : sor.active ? (
                          'Igen'
                        ) : (
                          <span className="text-fg-2">Nem</span>
                        )}
                      </td>
                      <td className={`${TD} num text-fg-2`}>{formatHuDateTime(sor.lastLoginAt)}</td>
                      <td className={`${TD} text-right`}>
                        {szerkesztes ? (
                          <span className="inline-flex gap-2">
                            <button
                              type="button"
                              disabled={modosit.isPending}
                              onClick={mentesIndit}
                              className={BTNSM}
                            >
                              Mentés
                            </button>
                            <button
                              type="button"
                              onClick={() => setSzerkesztett(null)}
                              className={BTNSM}
                            >
                              Mégse
                            </button>
                          </span>
                        ) : (
                          <span className="inline-flex gap-[14px]">
                            <button
                              type="button"
                              title="PIN beállítása"
                              aria-label={`${sor.name} PIN-jének beállítása`}
                              onClick={() => pinIndit(sor)}
                              className="text-fg-2 transition-colors hover:text-fg"
                            >
                              <Key size={17} />
                            </button>
                            <button
                              type="button"
                              title="Szerkesztés"
                              aria-label={`${sor.name} szerkesztése`}
                              onClick={() => szerkesztesIndit(sor)}
                              className="text-fg-2 transition-colors hover:text-fg"
                            >
                              <PencilSimple size={17} />
                            </button>
                            <button
                              type="button"
                              title="Törlés"
                              aria-label={`${sor.name} törlése`}
                              disabled={torol.isPending}
                              onClick={() => torlesIndit(sor)}
                              className="text-fg-2 transition-colors hover:text-bad disabled:opacity-50"
                            >
                              <Trash size={17} />
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>

                    {pinUrlap && (
                      <tr key={`${sor.id}-pin`} className={i % 2 === 1 ? 'bg-panel' : undefined}>
                        <td colSpan={5} className={`${TD} bg-panel-2`}>
                          <div className="flex flex-wrap items-center gap-[10px]">
                            <span className="text-[13px] text-fg-2">
                              Új PIN — {sor.name}:
                            </span>
                            <input
                              type="password"
                              inputMode="numeric"
                              autoComplete="off"
                              value={pinUrlap.pin}
                              onChange={(e) =>
                                setPinSzerkesztett({
                                  ...pinUrlap,
                                  pin: e.target.value.replace(/\D/g, '').slice(0, PIN_MAX),
                                })
                              }
                              aria-label={`${sor.name} új PIN-je`}
                              className={`${FLD} num w-[140px] text-center tracking-[0.3em]`}
                            />
                            <button
                              type="button"
                              disabled={pinMentes.isPending}
                              onClick={pinMentesIndit}
                              className={BTNSM}
                            >
                              Mentés
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPinSzerkesztett(null)
                                setPinHiba(null)
                              }}
                              className={BTNSM}
                            >
                              Mégse
                            </button>
                            {pinHiba && <span className="text-[12.5px] text-bad">{pinHiba}</span>}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Kioszk-eszközkód (biztonsági vizsgálat, F4)
// ---------------------------------------------------------------------------

/**
 * A műhelyi tablet saját azonossága.
 *
 * MIÉRT ITT: a kód azt dönti el, KI bélyegezhet KINEK — ez ugyanaz a kérdés,
 * mint a PIN-é, tehát ugyanaz a képernyő. Külön „Kioszk" menüpont egy darab
 * gombért nem érné meg.
 *
 * KEMÉNY SZABÁLY: a nyílt kód EGYETLEN egyszer, a generálás válaszában
 * létezik. A szerver csak bcrypt-hasht tárol, és semmilyen végpont nem adja
 * vissza többé — ezt a panel ki is mondja. Elveszett kód esetén nincs
 * „megnézem", csak „generálok újat" (amivel a régi azonnal érvénytelen).
 *
 * A kód nem kerül toastba és nem naplózódik: csak ebben a helyi állapotban él,
 * amíg az admin be nem zárja a panelt.
 */
function KioszkEszkozkod(): ReactElement {
  const [nyitva, setNyitva] = useState(false)
  const [ujKod, setUjKod] = useState<string | null>(null)

  const allapot = useQuery({
    queryKey: keys.item('settings', 'kiosk-token'),
    queryFn: () => apiFetch<{ configured: boolean; createdAt: string | null }>('/kiosk-token'),
    enabled: nyitva,
  })

  const generalas = useMutation({
    mutationFn: () => apiFetch<{ token: string; createdAt: string }>('/kiosk-token', { method: 'POST' }),
    onSuccess: async (valasz) => {
      setUjKod(valasz.token)
      await allapot.refetch()
    },
  })

  const visszavonas = useMutation({
    mutationFn: () => apiFetch('/kiosk-token', { method: 'DELETE' }),
    onSuccess: async () => {
      setUjKod(null)
      toast.success('A kioszk-eszközkód visszavonva.')
      await allapot.refetch()
    },
  })

  const beallitva = allapot.data?.configured === true

  return (
    <section className="flex flex-col gap-[10px] rounded-[var(--radius-lg)] border border-border bg-surface p-[14px]">
      <div className="flex flex-wrap items-center gap-[10px]">
        <DeviceTabletCamera size={17} className="flex-none text-fg-2" />
        <h3 className="font-serif text-[16px] font-semibold">Kioszk-eszközkód</h3>
        <div className="flex-1" />
        <button type="button" onClick={() => setNyitva(!nyitva)} className={BTNSM}>
          {nyitva ? 'Bezár' : 'Megnyit'}
        </button>
      </div>

      {nyitva && (
        <>
          <p className="text-[12.5px] leading-[1.55] text-fg-2">
            Ez adja a műhelyi tablet SAJÁT azonosságát. Csak ezzel lehet az offline sorból MÁS
            dolgozó bélyegzését visszajátszani — enélkül mindenki csak a sajátját küldheti fel. A
            kód semmi máshoz nem ad jogot: nem munkamenet, és egyetlen másik végponton sem számít.
          </p>
          <p className="text-[13px]">
            Állapot:{' '}
            <strong className="font-medium">
              {allapot.isPending
                ? 'betöltés…'
                : beallitva
                  ? `beállítva (${formatHuDateTime(allapot.data?.createdAt ?? '')})`
                  : 'nincs beállítva'}
            </strong>
          </p>

          {ujKod !== null && (
            <div className="flex flex-col gap-[6px] rounded-[var(--radius)] border border-warn bg-warn-soft p-[11px]">
              <span className="text-[12.5px] font-medium text-warn">
                Másold ki MOST — ez a kód többé nem lesz megjeleníthető.
              </span>
              <code className="break-all rounded-[7px] border border-border-2 bg-panel px-[10px] py-[7px] text-[13px] select-all">
                {ujKod}
              </code>
              <span className="text-[12px] text-fg-2">
                A tableten: Jelenlét → Kioszk → „Eszközkód" gomb, majd beilleszt és Mentés.
              </span>
            </div>
          )}

          <div className="flex flex-wrap gap-[8px]">
            <button
              type="button"
              disabled={generalas.isPending}
              onClick={() => generalas.mutate()}
              className={BTN}
            >
              <Key size={16} />
              {beallitva ? 'Új kód generálása (a régi érvénytelen lesz)' : 'Kód generálása'}
            </button>
            {beallitva && (
              <button
                type="button"
                disabled={visszavonas.isPending}
                onClick={() => {
                  if (window.confirm('Biztosan visszavonod? A tablet ettől csak a bejelentkezett ember saját bélyegzését tudja felküldeni.')) {
                    visszavonas.mutate()
                  }
                }}
                className={BTNSM}
              >
                <Trash size={14} />
                Visszavonás
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
