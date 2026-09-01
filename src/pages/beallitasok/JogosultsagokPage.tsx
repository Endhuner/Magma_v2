/**
 * `/beallitasok/jogosultsagok` — ki mire lát rá (8. terv 3. feladata).
 *
 * A felhasználó kérése: „a felhasználóknál lehessen állítani, hogy az operátor
 * és az admin felhasználók mire lássanak rá; legyen egy alapláthatóság a két
 * típusra." A választott megoldás VALÓDI korlátozás: amit itt elveszünk, azt a
 * szerver sem adja ki (`apps/api/src/lib/permissions.ts`) — nem menü-kozmetika.
 *
 * SZABÁLY (az admin nem korlátozható): az admin oszlopa fix „Teljes
 * hozzáférés". Nem letiltott vezérlő, hanem NINCS vezérlő — a szerver a
 * `.strict()` sémával 400-at ad az `admin` kulcsra, tehát a felület sem
 * ígérhet olyat, amit a szerver elutasít. Enélkül ki lehetne zárni magunkat.
 *
 * SZABÁLY (nincs verziófejléc): a `PUT /settings/:key` szándékosan
 * last-write-wins, adminjoggal és audittal (36. döntés) — mint a Munkanaptár.
 *
 * SZABÁLY (nincs néma mentés): a piszkozat addig piszkozat, amíg a Mentésre rá
 * nem nyomnak, és a mentetlen állapot LÁTSZIK.
 *
 * SZABÁLY (nincs NÉMA cella, 4.1.1): amit egy KÓDOLT szerep-őr úgyis
 * megtagadna (`CODED_CAPS`), az itt LETILTOTT vezérlőként látszik, az
 * indoklásával — nem állítható no-op. Korábban ezek beállíthatók voltak, és
 * semmit nem csináltak. A többi kapcsoló viszont VALÓDI: ahol nincs kódolt őr
 * (rendelések, vevők, termékek, nyomtatás), ott ez a mátrix az egyetlen kapu, a
 * menü (`visibleNav`) is ebből számol.
 *
 * ponytail: nincs külön „szerep-fül" és nincs űrlap-könyvtár — kilenc sor,
 * két oszlop, három rádiógomb soronként. Egy táblázat kevesebb kód, mint egy
 * fülekre bontott szerkesztő, és egyszerre látszik a két szerep egymás mellett
 * (épp ez a kérdés: ki mit lát a másikhoz képest).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowCounterClockwise, ShieldCheck } from '@phosphor-icons/react'
import { useMemo, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { useEffect } from 'react'
import { toast } from 'sonner'
import {
  CODED_CAPS,
  CONFIGURABLE_ROLES,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_LEVELS,
  PERMISSION_RESOURCES,
  PERMISSION_RESOURCE_LABELS,
  capAllows,
  levelsFor,
  type ConfigurableRole,
  type PermissionLevel,
  type PermissionResource,
  type RoleLevels,
  type RolePermissions,
} from '@produktivpro/contracts'
import { BTN, BTN2, TD, TH } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { keys } from '@/lib/queries'

/** Magyar szerep- és szint-feliratok. Egy helyen, a felülethez tartoznak. */
const SZEREP_CIMKE: Record<ConfigurableRole, string> = {
  operator: 'Operátor',
  viewer: 'Megtekintő',
}

const SZINT_CIMKE: Record<PermissionLevel, string> = {
  none: 'Nincs',
  read: 'Olvasás',
  write: 'Írás',
}

type Piszkozat = Record<ConfigurableRole, RoleLevels>

function feloldva(stored: RolePermissions): Piszkozat {
  return { operator: levelsFor(stored, 'operator'), viewer: levelsFor(stored, 'viewer') }
}

export function JogosultsagokPage(): ReactElement {
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey: keys.item('settings', 'role-permissions'),
    queryFn: () => apiFetch<RolePermissions>('/settings/role-permissions'),
  })

  const [piszkozat, setPiszkozat] = useState<Piszkozat>(() =>
    feloldva(DEFAULT_ROLE_PERMISSIONS),
  )

  // A szerver-adat EGYSZER kerül a piszkozatba (ld. MunkanaptarPage indoklás):
  // egy háttér-frissítés ne írja felül, amit a felhasználó épp állítgat.
  const betoltve = useRef(false)
  useEffect(() => {
    if (query.data && !betoltve.current) {
      setPiszkozat(feloldva(query.data))
      betoltve.current = true
    }
  }, [query.data])

  const mentett = useMemo(
    () => (query.data ? feloldva(query.data) : null),
    [query.data],
  )
  const piszkos = useMemo(
    () => JSON.stringify(piszkozat) !== JSON.stringify(mentett),
    [piszkozat, mentett],
  )

  const mentes = useMutation({
    mutationFn: (ertek: Piszkozat) =>
      apiFetch<RolePermissions>('/settings/role-permissions', { method: 'PUT', body: ertek }),
    onSuccess: async () => {
      toast.success('Jogosultságok mentve')
      // A saját szintjeink és minden beállítás-lekérdezés újratöltése — a menü
      // azonnal követi a változást (`/permissions/me`).
      await queryClient.invalidateQueries({ queryKey: keys.resource('settings') })
    },
  })

  const allit = (
    szerep: ConfigurableRole,
    eroforras: PermissionResource,
    szint: PermissionLevel,
  ): void => {
    setPiszkozat((elozo) => ({
      ...elozo,
      [szerep]: { ...elozo[szerep], [eroforras]: szint },
    }))
  }

  return (
    <div className="flex max-w-[1000px] flex-col gap-[18px]">
      {query.isError && (
        <p className="rounded-[var(--radius)] border border-bad bg-bad-soft px-4 py-3 text-[13px] text-bad">
          A jogosultságok nem tölthetők be. A szerkesztő az alapértelmezést mutatja — mentés előtt
          töltsd újra az oldalt, különben felülírhatod a tárolt értékeket.
        </p>
      )}

      <section className="flex flex-col gap-[14px] rounded-[var(--radius-lg)] border border-border bg-surface p-[var(--cardpad)]">
        <header className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="font-serif text-[18px] font-semibold">Szerepkörök hozzáférése</h2>
            <p className="text-[12.5px] leading-[1.55] text-fg-2">
              Erőforrásonként állítható, mire lát rá az operátor és a megtekintő. A korlátozás
              VALÓDI: amit itt elveszel, azt a szerver sem adja ki, kézzel hívott végponton sem.
            </p>
          </div>
          {piszkos && (
            <span className="inline-flex items-center rounded-full bg-warn-soft px-[9px] py-[3px] text-[12px] font-medium text-warn">
              Mentetlen módosítás
            </span>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPiszkozat(feloldva(DEFAULT_ROLE_PERMISSIONS))}
              className={BTN2}
            >
              <ArrowCounterClockwise size={15} />
              Vissza az alapértelmezettre
            </button>
            <button
              type="button"
              disabled={!piszkos || mentes.isPending}
              onClick={() => mentes.mutate(piszkozat)}
              className={BTN}
            >
              Mentés
            </button>
          </div>
        </header>

        <p className="flex items-start gap-2 rounded-[var(--radius)] border border-border-2 bg-panel-2 px-[12px] py-[9px] text-[12.5px] text-fg-2">
          <ShieldCheck size={16} className="mt-[2px] flex-none" />
          <span>
            Az <strong className="font-medium text-fg">admin</strong> hozzáférése nem állítható —
            mindig teljes jogú. Ez szándékos: enélkül egy mentéssel ki lehetne zárni magunkat a
            saját rendszerünkből. Néhány szint ezen felül is kötött: ahol a szerveren kézzel írt
            adminjog áll (Dolgozók, a sablon-szerkesztés, a beállítások írása), ott a vezérlő
            LETILTVA látszik az indoklásával — nem állítható be olyan, ami úgysem érne semmit.
            Minden más kapcsoló valódi: amit itt bekapcsolsz, az a menüben is megjelenik.
          </span>
        </p>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>Erőforrás</th>
                {CONFIGURABLE_ROLES.map((szerep) => (
                  <th key={szerep} className={`${TH} w-[220px]`}>
                    {SZEREP_CIMKE[szerep]}
                  </th>
                ))}
                <th className={`${TH} w-[150px]`}>Admin</th>
              </tr>
            </thead>
            <tbody>
              {PERMISSION_RESOURCES.map((eroforras) => (
                <tr key={eroforras}>
                  <td className={`${TD} align-top`}>
                    <div className="py-[10px]">
                      <div className="font-medium">{PERMISSION_RESOURCE_LABELS[eroforras].label}</div>
                      <div className="text-[12px] leading-[1.5] text-fg-2">
                        {PERMISSION_RESOURCE_LABELS[eroforras].hint}
                      </div>
                      {CODED_CAPS[eroforras] && (
                        <div className="mt-[5px] text-[12px] leading-[1.5] text-warn">
                          Kötött: {CODED_CAPS[eroforras]?.reason}
                        </div>
                      )}
                    </div>
                  </td>
                  {CONFIGURABLE_ROLES.map((szerep) => (
                    <td key={szerep} className={`${TD} align-top`}>
                      <div className="flex gap-[4px] py-[10px]">
                        {PERMISSION_LEVELS.map((szint) => {
                          const aktiv = piszkozat[szerep][eroforras] === szint
                          // A kódolt szerep-őr fölé nem lehet állítani: a
                          // vezérlő letiltva látszik, nem némán hatástalanul.
                          const tiltva = !capAllows(eroforras, szint)
                          return (
                            <label
                              key={szint}
                              title={tiltva ? CODED_CAPS[eroforras]?.reason : undefined}
                              className={`rounded-[8px] border px-[10px] py-[5px] text-[12.5px] ${
                                tiltva
                                  ? 'cursor-not-allowed border-dashed border-border-2 text-fg-2 line-through opacity-55'
                                  : aktiv
                                    ? 'cursor-pointer border-brand bg-brand-soft font-medium text-brand-ink'
                                    : 'cursor-pointer border-border-2 text-fg-2'
                              }`}
                            >
                              <input
                                type="radio"
                                className="sr-only"
                                name={`${szerep}-${eroforras}`}
                                checked={aktiv}
                                disabled={tiltva}
                                onChange={() => allit(szerep, eroforras, szint)}
                              />
                              {SZINT_CIMKE[szint]}
                            </label>
                          )
                        })}
                      </div>
                    </td>
                  ))}
                  <td className={`${TD} align-top text-[12.5px] text-fg-2`}>
                    <div className="py-[10px]">Teljes hozzáférés</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
