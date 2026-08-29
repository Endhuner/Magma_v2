/**
 * Folyamat-szintű őrök.
 *
 * A v3.5.1-ben nem volt sem `unhandledRejection`, sem `uncaughtException`
 * kezelő, ezért a folyamat meghatározatlan állapotban futhatott tovább —
 * és a hiba SEHOL nem jelent meg a naplóban.
 *
 * SZABÁLY: ERROR log a teljes hibával, majd kontrollált leállás `exit 1`-gyel,
 * hogy a folyamatfelügyelet (Docker restart policy, launchd, systemd)
 * tiszta állapotból indítsa újra.
 */
import type { FastifyInstance } from 'fastify'

/** Ennyit várunk a nyitott kapcsolatok lezárására, mielőtt kilépünk. */
const SHUTDOWN_TIMEOUT_MS = 5000

export function registerProcessGuards(app: FastifyInstance): void {
  let shuttingDown = false

  const fatal = (reason: 'unhandledRejection' | 'uncaughtException', err: unknown): void => {
    // Ha a leállás közben jön még egy hiba, nem indítunk második leállást.
    if (shuttingDown) {
      app.log.error({ err, reason }, 'További hiba a leállás közben')
      return
    }
    shuttingDown = true

    app.log.error(
      { err, reason },
      'Kezeletlen hiba — a folyamat kontrolláltan leáll, hogy ne fusson tovább meghatározatlan állapotban',
    )

    // Vészfék: ha a lezárás beragad, akkor is kilépünk.
    const timer = setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS)
    timer.unref()

    void app.close().then(
      () => process.exit(1),
      () => process.exit(1),
    )
  }

  process.on('unhandledRejection', (reason) => fatal('unhandledRejection', reason))
  process.on('uncaughtException', (err) => fatal('uncaughtException', err))
}
