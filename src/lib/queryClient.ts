/**
 * A TanStack Query kliens EGYETLEN példánya.
 *
 * Modul-szintű, mert az SSE-kapcsolat React-fán kívülről hívja rajta az
 * `invalidateQueries`-t (spec 2.2.2). Ha komponensben jönne létre, két
 * példány lenne, és az SSE a másikat frissítené — pontosan az a fajta néma
 * hiba, amiből a v3.5.1-ben négy adatréteg lett.
 *
 * `refetchOnWindowFocus: false`: az üzemi tableten a fókusz folyamatosan
 * ugrál, a felesleges újratöltés csak zaj.
 *
 * MIÉRT a globális `onError` (22. és 34. döntés): a v3.5.1-ben minden
 * hívóhelynek magának kellett emlékeznie a hibakezelésre, és 298 `toast.*`
 * hívás mellett a felhasználó mégsem látott semmit. Az ÍRÁS soha nem bukhat
 * el némán, ezért a mutáció hibája itt, EGY helyen lesz látható — nem a hívó
 * fegyelmén múlik. Ez az EGYETLEN hely, ami mutáció-hibára `errorToToast`-ot
 * hív; a lokális `onError`-ok csak azt csinálják, amit a globális nem tud
 * (rollback, 409 → ütközés-tár, űrlapmező-hibák).
 *
 * Lekérdezésekre (`queries`) szándékosan NINCS globális toast: a háttérben
 * ismétlődő újratöltés hibája percenként villogtatna, és a lista-képernyők a
 * saját üres/hibás állapotukat mutatják.
 */
import { MutationCache, QueryClient } from '@tanstack/react-query'
import { isApiError } from '@/lib/apiFetch'
import { errorToToast } from '@/lib/errorToToast'

export const queryClient = new QueryClient({
  mutationCache: new MutationCache({
    onError: (err, _valtozok, _kontextus, mutation) => {
      // Kimenekülő ág annak a ritka mutációnak, ami maga rajzol hibafelületet:
      // `useMutation({ meta: { csendes: true } })`.
      if (mutation.options.meta?.csendes === true) return
      // A 401-et a `sessionWatch` már kihirdette (belépőképernyő + saját toast);
      // itt még egyszer kiírni dupla üzenet lenne ugyanarról.
      if (isApiError(err) && err.status === 401) return
      // A `current`-tel érkező 409-re az ütközés-dialógus nyílik (34. döntés:
      // már van látható felület, a toast dupla üzenet lenne). A `current`
      // NÉLKÜLI 409 (üzleti ütközés, pl. lomtár-visszaállítás) viszont itt
      // szól — különben az lenne az új néma hibaút.
      if (isApiError(err) && err.status === 409 && err.current !== undefined) return
      errorToToast(err)
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
})
