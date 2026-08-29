import { QueryClient } from '@tanstack/react-query'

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
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
})
