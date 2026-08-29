/**
 * A futó API verziója — kizárólag a package.json version mezőjéből.
 * A relatív útvonal `src/` és a fordított `dist/` alól is ugyanoda mutat.
 */
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const pkg = require('../package.json') as { version?: string }

export const APP_VERSION: string = pkg.version ?? '0.0.0'
