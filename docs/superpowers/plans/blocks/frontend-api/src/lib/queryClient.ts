/**
 * A TanStack Query kliens EGYETLEN példánya.
 *
 * A dizájn-shell fájlja, EGY kiegészítéssel: a `mutationCache.onError`.
 *
 * Modul-szintű, mert az SSE-kapcsolat React-fán kívülről hívja rajta az
 * `invalidateQueries`-t (spec 2.2.2). Ha komponensben jönne létre, két
 * példány lenne, és az SSE a másikat frissítené — pontosan az a fajta néma
 * hiba, amiből a v3.5.1-ben négy adatréteg lett.
 *
 * `refetchOnWindowFocus: false`: az üzemi tableten a fókusz folyamatosan
 * ugrál, a felesleges újratöltés csak zaj.
 *
 * MIÉRT a globális `onError`: a v3.5.1-ben minden hívóhelynek magának kellett
 * emlékeznie a hibakezelésre, és 298 `toast.*` hívás mellett a felhasználó
 * mégsem látott semmit. Az ÍRÁS soha nem bukhat el némán, ezért a mutáció
 * hibája itt, EGY helyen lesz látható — nem a hívó fegyelmén múlik.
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
