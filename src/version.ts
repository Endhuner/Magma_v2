/// <reference types="vite/client" />

/**
 * Az alkalmazás verziószáma a kliensen — az oldalsáv brand-blokkjában látszik.
 *
 * Az értéket a `vite.config.ts` injektálja a gyökér `package.json` `version`
 * mezőjéből (`VITE_APP_VERSION`). A `process.env`-hez a `vite.config.ts` és az
 * `apps/api/src/config.ts` nyúl — máshol nem, itt sem.
 *
 * A v3.5.1-ben ez a hely két hibát is szült: a helyettesítetlen
 * `%VITE_APP_VERSION%` placeholder bennemaradt a dist/index.html-ben, és a
 * kézi `docker build` bármit beírhatott build-argként (élesben `manual-0025`
 * volt látható). Ezért itt is ellenőrizzük az alakot, és csak akkor fogadjuk
 * el, ha tényleg verziószámnak néz ki.
 */

const VERSION_RE = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

const injected = import.meta.env.VITE_APP_VERSION ?? ''

export const APP_VERSION: string = VERSION_RE.test(injected) ? injected : '0.0.0-dev'
