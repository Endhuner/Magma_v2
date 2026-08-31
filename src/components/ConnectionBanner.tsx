/**
 * Kapcsolat-figyelő és a hozzá tartozó állandó sáv.
 *
 * A v3.5.1-ben ez a figyelő a `/health`-et pingelte — amire a Vite
 * SPA-fallbackje MINDIG 200-at ad (a HTML index.html-t adja vissza). Dev-ben
 * ezért az app soha nem látszott offline-nak, és a kioszk offline sorának
 * visszajátszása lokálisan egyszer sem futott le. A v4 az `/api/v1/health`-re
 * pingel, ami a proxyn át a VALÓDI API-hoz megy.
 *
 * A dev-kapcsoló (jobb alsó sarok, csak dev-ben) szimulált offline állapotba
 * visz, hogy a sor és a „Sikertelen műveletek" panel gép nélkül tesztelhető
 * legyen.
 *
 * Az állapot modul-szintű, `useSyncExternalStore`-ral olvasva: a kioszk
 * offline sora React-fán kívülről is meg tudja kérdezni (`getKapcsolat()`).
 */
import { useEffect, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { apiFetch } from '@/lib/apiFetch'
import { IS_DEV } from '@/lib/config'

export interface KapcsolatAllapot {
  /** Hamis, ha az utolsó ping elbukott VAGY be van kapcsolva a szimuláció. */
  online: boolean
  /** A dev-kapcsoló állása. */
  szimulaltOffline: boolean
}

/** Két ping között ennyi ms. Offline-ban sűrűbben, hogy gyorsan visszajöjjön. */
const PING_MS_ONLINE = 15_000
const PING_MS_OFFLINE = 5_000
/** Ennél lassabb választ már kiesésnek veszünk. */
const PING_TIMEOUT_MS = 4000

let allapot: KapcsolatAllapot = { online: true, szimulaltOffline: false }
const figyelok = new Set<() => void>()

function frissit(uj: Partial<KapcsolatAllapot>): void {
  const kovetkezo = { ...allapot, ...uj }
  if (kovetkezo.online === allapot.online && kovetkezo.szimulaltOffline === allapot.szimulaltOffline) {
    return
  }
  allapot = kovetkezo
  for (const f of figyelok) f()
}

/** Pillanatkép React-en kívülről (offline sor, SSE-kliens). */
export function getKapcsolat(): KapcsolatAllapot {
  return allapot
}

export function subscribeKapcsolat(listener: () => void): () => void {
  figyelok.add(listener)
  return () => figyelok.delete(listener)
}

/** A dev-kapcsoló. Szimulált offline-ban nem is pingelünk. */
export function setSzimulaltOffline(be: boolean): void {
  frissit({ szimulaltOffline: be, online: be ? false : allapot.online })
}

export function useKapcsolat(): KapcsolatAllapot {
  return useSyncExternalStore(subscribeKapcsolat, getKapcsolat, getKapcsolat)
}

/**
 * A sáv. Csak akkor renderel, ha nincs kapcsolat — az `AppRoot` fixen a
 * képernyő tetejére teszi, hogy a bejelentkező képernyőn is látszódjon.
 */
export function ConnectionBanner() {
  const { online, szimulaltOffline } = useKapcsolat()

  useEffect(() => {
    if (szimulaltOffline) return

    let ervenyes = true
    let idozito: number | undefined

    const ping = async (): Promise<void> => {
      try {
        await apiFetch('/health', {
          cache: 'no-store',
          signal: AbortSignal.timeout(PING_TIMEOUT_MS),
        })
        if (ervenyes) frissit({ online: true })
      } catch {
        // ponytail: szándékos — a ping hibája MAGA az információ. Toastot nem
        // adunk rá (percenként négyszer villogna), a sáv a visszajelzés.
        if (ervenyes) frissit({ online: false })
      }
      if (!ervenyes) return
      idozito = window.setTimeout(
        () => void ping(),
        allapot.online ? PING_MS_ONLINE : PING_MS_OFFLINE,
      )
    }

    void ping()

    // A böngésző saját jelzése olcsóbb, mint megvárni a következő pinget.
    const azonnal = () => void ping()
    const kiesett = () => frissit({ online: false })
    window.addEventListener('online', azonnal)
    window.addEventListener('offline', kiesett)

    return () => {
      ervenyes = false
      if (idozito !== undefined) window.clearTimeout(idozito)
      window.removeEventListener('online', azonnal)
      window.removeEventListener('offline', kiesett)
    }
  }, [szimulaltOffline])

  return (
    <>
      {!online && (
        <div
          data-testid="connection-banner"
          role="status"
          aria-live="polite"
          className="flex items-center justify-center gap-2 bg-warn px-4 py-1 text-center text-[13px] font-medium text-white"
        >
          {szimulaltOffline
            ? 'SZIMULÁLT OFFLINE (fejlesztői kapcsoló) — a rögzítések a helyi sorba kerülnek'
            : 'Nincs kapcsolat a szerverrel — a kioszk rögzítései a helyi sorba kerülnek'}
        </div>
      )}

      {/*
        A dev-kapcsoló PORTÁLLAL megy a `body`-ra, és a z-indexe a panel-háttér
        (z-40) ALATT van. Mind a kettő szándékos, és mind a kettő kell:

        A gomb az `AppRoot` rendszer-sáv burkolójában él, ami `fixed … z-50` —
        az pedig SAJÁT rétegződési környezetet nyit. Amíg a gomb ott van, a
        BELSŐ z-indexe csak azon a környezeten belül számít: a z-[60]-as gomb
        így az `OldalsavPanel` (z-50) alsó gombsora FÖLÉ került, és minden
        képernyőméretnél elfogta a Mentés/Törlés kattintást — a puszta
        z-index-csökkentés ezért NEM elég, méréssel is így jött ki. A portál
        kiviszi a gyökér rétegződési környezetébe, ahol a z-30 már tényleg a
        panel alá teszi: a modális felület birtokolja a képernyőt, a
        dev-kapcsoló nem.
      */}
      {IS_DEV &&
        createPortal(
          <button
            type="button"
            onClick={() => setSzimulaltOffline(!szimulaltOffline)}
            className="fixed right-3 bottom-3 z-30 rounded-[8px] border border-border bg-surface px-3 py-1 text-[12px] text-fg-2 shadow-[var(--shadow)] hover:text-fg"
          >
            {szimulaltOffline ? 'Offline szimuláció: BE' : 'Offline szimuláció: ki'}
          </button>,
          document.body,
        )}
    </>
  )
}
