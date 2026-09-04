/**
 * A bejelentkezett felhasználó hatályos jogosultság-szintjei.
 *
 * SZABÁLY (nincs második lista): a szintek a SZERVERTŐL jönnek
 * (`GET /permissions/me`), nem egy kliens-oldali másolatból — így a menü és a
 * szerver nem tud elcsúszni egymástól. Ez a hook a felület KÉNYELME (mit
 * mutassunk), nem a védelem: a védelem a szerveren van (`lib/permissions.ts`).
 *
 * SZABÁLY (biztonsági vizsgálat, F9 — ZÁRVA BUKÁS betöltés közben): amíg a
 * szerver válasza nincs meg, a hook `null`-t ad, NEM az alapértelmezést. A
 * korábbi viselkedés a szerep alapértékét mutatta, amíg a válasz megjött:
 * egy szűkített operátornak felvillantak olyan menüpontok, amikről a szerver
 * már lemondott — és a kattintás után visszapattant. A `null` jelentése
 * „még nem tudjuk", és a két hívó KÜLÖNBÖZŐEN kezeli: a menü elrejt (semmit
 * nem mutat, amit nem tudunk igazolni), az útvonal-őr pedig VÁR (nem
 * irányít át, mert az egy mély link elvesztése lenne).
 *
 * A query-kulcs szándékosan a `settings` erőforrás alá esik: a mátrix egy
 * beállítás-kulcs, tehát az admin mentése utáni `settings` SSE-esemény
 * (`routes/settings.ts`) minden nyitott felületen újratölti a szinteket —
 * külön értesítési út nélkül.
 */
import { useQuery } from '@tanstack/react-query'
import {
  PERMISSION_RESOURCES,
  fullLevels,
  levelAllows,
  type PermissionLevel,
  type PermissionResource,
  type RoleLevels,
} from '@produktivpro/contracts'
import { apiFetch } from '@/lib/apiFetch'
import { useAuth, type AuthStatus, type UserRole } from '@/lib/auth'
import { keys } from '@/lib/queries'

/** Mindenre `none` — a „semmit sem tudunk róla" válasza a menünek. */
export const SEMMI_SZINT: RoleLevels = Object.fromEntries(
  PERMISSION_RESOURCES.map((r) => [r, 'none' as PermissionLevel]),
) as RoleLevels

/**
 * A hatályos szintek a munkamenet-állapotból és a szerver válaszából.
 * Külön (tiszta) függvény, hogy a zárva-bukás egy sorban mérhető legyen.
 */
export function hatalyosSzintek(
  status: AuthStatus,
  szerverValasz: RoleLevels | undefined,
): RoleLevels | null {
  // Bypass módban nincs kihez fordulni — ott az ál-admin teljes jogú.
  if (status === 'bypass') return fullLevels()
  return szerverValasz ?? null
}

/** `null`, amíg a szerver válasza meg nem jött (ld. a fájl fejlécét). */
export function useLevels(): RoleLevels | null {
  const auth = useAuth()

  const { data } = useQuery({
    queryKey: keys.item('settings', 'permissions-me'),
    queryFn: () => apiFetch<{ role: UserRole | null; levels: RoleLevels }>('/permissions/me'),
    enabled: auth.status === 'auth',
  })

  return hatalyosSzintek(auth.status, data?.levels)
}

/**
 * Írhat-e a felhasználó ezt az erőforrást — az ÍRÁS-vezérlők egyetlen kapuja.
 *
 * Miért kell: a záró átnézés mérése szerint az alapértelmezett megtekintő
 * `orders: read`-del megkapta a teljes írás-felületet — az „Új rendelés"
 * gombot, és bármely sorra kattintva a „Törlés"/„Mentés" gombokat. Egy egész
 * rendelést végig lehetett tölteni, és csak a Mentésnél jött az elutasítás; a
 * Törlés pedig ELŐBB kérdezett rá (`window.confirm`), és csak utána bukott.
 *
 * ZÁRVA BUKÁS: amíg a szintek nincsenek meg (`useLevels() === null`), ez
 * `false` — inkább egy fél másodpercig hiányzik a gomb, mint hogy felvillanjon
 * és 403-ba fusson.
 *
 * Ez a felület KÉNYELME és őszintesége, NEM a védelem: a védelem a szerveren
 * van (`requirePermission`, `apps/api/src/lib/permissions.ts`).
 */
export function useCanWrite(resource: PermissionResource): boolean {
  const levels = useLevels()
  return levels !== null && levelAllows(levels[resource], 'write')
}

/**
 * Olvashatja-e a felhasználó ezt az erőforrást — a `useCanWrite` párja,
 * ugyanazzal a ZÁRVA BUKÁSSAL (`levels === null` → `false`).
 *
 * Nem a menü-elrejtés helyettesítője (azt a `RequireRole` és a nav `resource`
 * mezője adja), hanem az OLDALON BELÜLI kiegészítő adatokhoz kell: a
 * Rendelések listáján az árlistás darabár- és munkadíj-oszlop más erőforrás
 * (`price-lists`), mint maga a lap (`orders`). Enélkül a képernyő egy örökké
 * kötőjeles oszlopot kínálna fel, és 403-ba futó lekérdezést indítana.
 */
export function useCanRead(resource: PermissionResource): boolean {
  const levels = useLevels()
  return levels !== null && levelAllows(levels[resource], 'read')
}
