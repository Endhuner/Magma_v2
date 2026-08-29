/**
 * A konfigurációs modul tesztjei — a v3.5.1 néma hibáit védik:
 * csendes false elgépeléskor, `|| default` falsy-csapda, két útvonal-alapérték,
 * production-ben hiányzó titok, és a cwd-függő .env-betöltés.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildConfig, isValidCron } from './config.js'

let root: string

/** Minden teszt saját, eldobható gyökeret kap — a valódi repo adatait nem érintjük. */
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'produktivpro-config-'))
})

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

/** Segéd: a hibaüzenetek egyben, hogy tartalom szerint kereshessünk. */
function errorsOf(result: ReturnType<typeof buildConfig>): string {
  if (result.ok) throw new Error('a konfiguráció hibásan érvényesnek bizonyult')
  return result.errors.join('\n')
}

describe('szigorú logikai érték', () => {
  it("elutasítja a 'True', '1', 'yes' alakokat", () => {
    for (const value of ['True', '1', 'yes', 'igen', 'TRUE']) {
      const result = buildConfig({ BACKUP_ENABLED: value }, root)
      expect(errorsOf(result)).toContain(`BACKUP_ENABLED érvénytelen: '${value}'`)
    }
  })

  it("elfogadja a 'true' és 'false' értéket", () => {
    const enabled = buildConfig({ BACKUP_ENABLED: 'true' }, root)
    expect(enabled.ok && enabled.config.backupEnabled).toBe(true)
    const disabled = buildConfig({ BACKUP_ENABLED: 'false' }, root)
    expect(disabled.ok && disabled.config.backupEnabled).toBe(false)
  })
})

describe('numerikus értékek — nincs falsy-csapda', () => {
  it('a 0 hibát ad, nem csendes alapértéket', () => {
    expect(errorsOf(buildConfig({ MAX_BODY_BYTES: '0' }, root))).toContain('MAX_BODY_BYTES tartományon kívül: 0')
    expect(errorsOf(buildConfig({ BACKUP_RETENTION_DAYS: '0' }, root))).toContain('BACKUP_RETENTION_DAYS')
  })

  it('a szemetet és a tartományon kívüli értéket elutasítja', () => {
    expect(errorsOf(buildConfig({ PORT: 'ötvenötven' }, root))).toContain('PORT nem egész szám')
    expect(errorsOf(buildConfig({ PORT: '70000' }, root))).toContain('PORT tartományon kívül')
    expect(errorsOf(buildConfig({ SESSION_TTL_SECONDS: '30' }, root))).toContain('SESSION_TTL_SECONDS')
  })
})

describe('az összes hiba egyszerre gyűlik össze', () => {
  it('nem az első hibánál áll meg', () => {
    const result = buildConfig(
      {
        NODE_ENV: 'prod',
        LOG_LEVEL: 'verbose',
        COOKIE_SECURE: 'True',
        CORS_ORIGIN: ' , ,',
        BACKUP_CRON: 'minden nap',
        SEED_ADMIN_PIN: '12',
      },
      root,
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.length).toBeGreaterThanOrEqual(6)
    const joined = result.errors.join('\n')
    for (const key of ['NODE_ENV', 'LOG_LEVEL', 'COOKIE_SECURE', 'CORS_ORIGIN', 'BACKUP_CRON', 'SEED_ADMIN_PIN']) {
      expect(joined).toContain(key)
    }
  })

  it('séma-hiba ÉS fs-hiba egyszerre — mindkettő megjelenik, a fs-fázis nem marad ki', () => {
    // SEED_ADMIN_PIN: séma-fázisú hiba. STATIC_DIR (index.html nélkül): fs-fázisú hiba.
    // A régi kód a séma-fázis után azonnal visszatért, ezért a STATIC_DIR-ellenőrzés
    // (és minden más fs-ellenőrzés) néma maradt — ezt a tesztet ez védi.
    const dist = path.join(root, 'vegyes-hiba-ures-dist')
    fs.mkdirSync(dist, { recursive: true })
    const result = buildConfig({ SEED_ADMIN_PIN: '12', STATIC_DIR: dist }, root)
    expect(result.ok).toBe(false)
    if (result.ok) return
    const joined = result.errors.join('\n')
    expect(joined).toContain('SEED_ADMIN_PIN érvénytelen')
    expect(joined).toContain('nem tartalmaz index.html-t')
  })
})

describe('production szigor', () => {
  it('a hiányzó titkot, adatgyökeret és CORS-listát egyszerre jelenti', () => {
    const joined = errorsOf(buildConfig({ NODE_ENV: 'production' }, root))
    expect(joined).toContain('JWT_SECRET hiányzik')
    expect(joined).toContain('openssl rand -hex 48')
    expect(joined).toContain('DATA_DIR hiányzik')
    expect(joined).toContain('CORS_ORIGIN hiányzik')
  })

  it('tiltja a dev-bypasst', () => {
    const joined = errorsOf(buildConfig({ NODE_ENV: 'production', DEV_AUTH_BYPASS: 'true' }, root))
    expect(joined).toContain('DEV_AUTH_BYPASS production-ben tilos')
  })

  it('elutasítja a rövid és a tiltólistás titkot', () => {
    expect(errorsOf(buildConfig({ JWT_SECRET: 'rovid' }, root))).toContain('JWT_SECRET hiányzik vagy <32 karakter')
    expect(errorsOf(buildConfig({ JWT_SECRET: 'changeme-changeme-changeme-changeme' }, root))).toContain(
      'tiltólistás',
    )
  })

  it('production-ben nincs alapértelmezett admin PIN', () => {
    const result = buildConfig(
      {
        NODE_ENV: 'production',
        DATA_DIR: path.join(root, 'prod'),
        CORS_ORIGIN: 'https://pp.example.com',
        JWT_SECRET: 'a'.repeat(64),
      },
      root,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.config.seedAdminPin).toBeNull()
    expect(result.config.jwtSecretSource).toBe('env')
    expect(result.config.logLevel).toBe('info')
    expect(result.config.logFormat).toBe('json')
  })
})

describe('CORS', () => {
  it("a '*' cookie-alapú auth mellett tilos", () => {
    expect(errorsOf(buildConfig({ CORS_ORIGIN: '*' }, root))).toContain("CORS_ORIGIN='*' nem engedhető meg")
  })

  it('az üres lista hiba, nem néma mindent-blokkolás', () => {
    expect(errorsOf(buildConfig({ CORS_ORIGIN: '   ' }, root))).toContain('CORS_ORIGIN üres lista')
  })

  it('az érvénytelen elemet megnevezi', () => {
    expect(errorsOf(buildConfig({ CORS_ORIGIN: 'http://a.hu,nemurl' }, root))).toContain("érvénytelen elem: 'nemurl'")
  })
})

describe('útvonalak — egyetlen gyökér', () => {
  it('minden útvonal a DATA_DIR-ból származik', () => {
    const dataDir = path.join(root, 'egyedi-adat')
    const result = buildConfig({ DATA_DIR: dataDir }, root)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.config.dataDir).toBe(dataDir)
    expect(result.config.databaseFile).toBe(path.join(dataDir, 'produktivpro.sqlite'))
    expect(result.config.backupDir).toBe(path.join(dataDir, 'backups'))
    expect(fs.existsSync(dataDir)).toBe(true)
  })

  it('a relatív útvonal a repo-gyökérhez képest oldódik fel, nem a cwd-hez', () => {
    const result = buildConfig({ DATA_DIR: './relativ-adat' }, root)
    expect(result.ok && result.config.dataDir).toBe(path.join(root, 'relativ-adat'))
  })

  it('a nem SQLite adatbázisfájlt elutasítja', () => {
    const fake = path.join(root, 'nem-sqlite.sqlite')
    fs.writeFileSync(fake, 'ez bizony egy szövegfájl, nem adatbázis')
    expect(errorsOf(buildConfig({ DATABASE_FILE: fake }, root))).toContain('nem SQLite adatbázis')
  })

  it('a valódi SQLite fejlécű fájlt elfogadja', () => {
    const real = path.join(root, 'valodi.sqlite')
    fs.writeFileSync(real, 'SQLite format 3\0' + 'x'.repeat(100))
    expect(buildConfig({ DATABASE_FILE: real }, root).ok).toBe(true)
  })

  it('a STATIC_DIR-t csak index.html-lel fogadja el', () => {
    const dist = path.join(root, 'ures-dist')
    fs.mkdirSync(dist, { recursive: true })
    expect(errorsOf(buildConfig({ STATIC_DIR: dist }, root))).toContain('nem tartalmaz index.html-t')
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html>')
    expect(buildConfig({ STATIC_DIR: dist }, root).ok).toBe(true)
  })
})

describe('JWT-titok dev-ben', () => {
  it('fájlba menti, 600-as joggal, és újraindítás után ugyanaz', () => {
    const dataDir = path.join(root, 'titok')
    const first = buildConfig({ DATA_DIR: dataDir }, root)
    const second = buildConfig({ DATA_DIR: dataDir }, root)
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    expect(first.config.jwtSecret).toHaveLength(96)
    expect(first.config.jwtSecretSource).toBe('fájl')
    expect(second.config.jwtSecret).toBe(first.config.jwtSecret)
    const mode = fs.statSync(path.join(dataDir, '.jwt_secret')).mode & 0o777
    expect(mode).toBe(0o600)
  })
})

describe('alapértékek', () => {
  it('egyetlen alapérték-készlet, dokumentáció szerint', () => {
    const result = buildConfig({}, root)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const { config } = result
    expect(config.env).toBe('development')
    expect(config.host).toBe('127.0.0.1')
    expect(config.port).toBe(5050)
    expect(config.maxBodyBytes).toBe(5242880)
    expect(config.sessionTtlSeconds).toBe(28800)
    expect(config.loginMaxFailed).toBe(5)
    expect(config.loginLockoutSeconds).toBe(60)
    expect(config.backupCron).toBe('0 6,18 * * *')
    expect(config.backupRetentionDays).toBe(30)
    expect(config.trashRetentionDays).toBe(30)
    expect(config.timezone).toBe('Europe/Budapest')
    expect(config.logLevel).toBe('debug')
    expect(config.logFormat).toBe('pretty')
    expect(config.migrateOnStart).toBe(true)
    expect(config.startupSelftest).toBe(true)
    expect(config.seedAdminName).toBe('Admin')
    expect(config.seedAdminPin).toBe('1234')
    expect(config.defaultAuditUser).toBe('system')
    expect(config.corsOrigins).toEqual(['http://localhost:5173', 'http://127.0.0.1:5173'])
  })
})

describe('időzóna és cron', () => {
  it('az érvénytelen zónát elutasítja', () => {
    expect(errorsOf(buildConfig({ TZ: 'Europe/Budapesty' }, root))).toContain('TZ érvénytelen időzóna')
  })

  it('az öt mezős cront ellenőrzi', () => {
    expect(isValidCron('0 6,18 * * *')).toBe(true)
    expect(isValidCron('*/15 2-5 1 1 0')).toBe(true)
    expect(isValidCron('0 6 * *')).toBe(false)
    expect(isValidCron('0 99 * * *')).toBe(false)
    expect(isValidCron('minden nap')).toBe(false)
  })
})

describe('nem-fatális hiányosságok láthatóak', () => {
  it('a PDF-motor hiánya degraded állapotot ad, nem indulási hibát', () => {
    const result = buildConfig({ PDF_CHROMIUM_PATH: '/nincs/ilyen/chrome' }, root)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.config.pdfEngine).toBe('off')
    expect(Object.keys(result.config.degraded)).toContain('pdf')
  })

  it('a kifejezetten kért chromium hiánya viszont indulási hiba', () => {
    const joined = errorsOf(buildConfig({ PDF_ENGINE: 'chromium', PDF_CHROMIUM_PATH: '/nincs/ilyen/chrome' }, root))
    expect(joined).toContain('PDF_CHROMIUM_PATH nem futtatható')
  })
})

describe('materialConsolidationEnabled — 22. rés', () => {
  it('production-ben alapból true', () => {
    const result = buildConfig(
      {
        NODE_ENV: 'production',
        DATA_DIR: path.join(root, 'matkonsz-prod'),
        CORS_ORIGIN: 'https://pp.example.com',
        JWT_SECRET: 'a'.repeat(64),
      },
      root,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.config.materialConsolidationEnabled).toBe(true)
  })

  it('dev-ben alapból false, és figyelmezteti, hogy ki van kapcsolva', () => {
    const result = buildConfig({}, root)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.config.materialConsolidationEnabled).toBe(false)
    expect(result.config.warnings.join('\n')).toContain('anyagkönyvelési háttérfolyamat KI van kapcsolva')
  })

  it('explicit env-érték felülírja mindkét irányban', () => {
    const onInDev = buildConfig({ MATERIAL_CONSOLIDATION_ENABLED: 'true' }, root)
    expect(onInDev.ok && onInDev.config.materialConsolidationEnabled).toBe(true)

    const offInProd = buildConfig(
      {
        NODE_ENV: 'production',
        DATA_DIR: path.join(root, 'matkonsz-prod-off'),
        CORS_ORIGIN: 'https://pp.example.com',
        JWT_SECRET: 'b'.repeat(64),
        MATERIAL_CONSOLIDATION_ENABLED: 'false',
      },
      root,
    )
    expect(offInProd.ok && offInProd.config.materialConsolidationEnabled).toBe(false)
  })
})
