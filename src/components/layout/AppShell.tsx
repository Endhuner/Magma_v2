import { useEffect } from 'react'
import { Outlet } from 'react-router-dom'
import { FailedOperationsPanel } from '@/components/FailedOperationsPanel'
import { visszajatszasHaLehet } from '@/lib/offlineQueue'
import { AppSidebar } from './AppSidebar'
import { TopBar } from './TopBar'

interface AppShellProps {
  /** A gyorskereső megnyitása (⌘K). Ha nincs megadva, a keresőmező rejtve marad. */
  onOpenSearch?: () => void
}

/**
 * Alkalmazás-váz — a canvas elrendezése:
 *   248 px oldalsáv (brand + verzió, navigáció, felhasználó-blokk)
 *   58 px fejléc (oldalcím serif, morzsa, keresés, sűrűség, téma)
 *   görgethető tartalom.
 *
 * A magasság `100dvh`, hogy a tablet-böngésző címsora ne vágja le az alját.
 *
 * A „Sikertelen műveletek" panel ITT van, nem a kioszk-oldalon: az offline sor
 * visszajátszása modul-szinten, MINDEN oldalon fut (`@/lib/offlineQueue`), így
 * egy véglegesen elutasított rögzítés a Napi listán állva is azonnal látszik —
 * különben pont az a néma hibaosztály jönne vissza, ami ellen a sor készült.
 * Üresen `null`-t ad, tehát a többi oldalon semmit nem foglal.
 */
export function AppShell({ onOpenSearch }: AppShellProps) {
  // Egy tablet-újratöltés után a sorban maradt rögzítések azonnal mennek fel —
  // bármelyik oldalon nyílt is meg az app. A KÉSŐBBI visszatérésre nem itt
  // figyelünk: arra az `offlineQueue` modul-szintű feliratkozása való (35. döntés).
  useEffect(() => {
    void visszajatszasHaLehet()
  }, [])

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-bg text-fg">
      <AppSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onOpenSearch={onOpenSearch} />
        <main className="min-h-0 flex-1 overflow-auto p-[22px]">
          <FailedOperationsPanel />
          <Outlet />
        </main>
      </div>
    </div>
  )
}
