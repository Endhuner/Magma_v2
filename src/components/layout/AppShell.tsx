import { Outlet } from 'react-router-dom'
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
 */
export function AppShell({ onOpenSearch }: AppShellProps) {
  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-bg text-fg">
      <AppSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onOpenSearch={onOpenSearch} />
        <main className="min-h-0 flex-1 overflow-auto p-[22px]">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
