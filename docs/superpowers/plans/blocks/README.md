# Referencia-implementációk (VÁZLAT)

Ezek a fájlok hét, egymástól függetlenül dolgozó szerző kimenetei. **Nem véglegesek.**
Mielőtt bármelyiket a repóba másolod, alkalmazd a [kötelező döntéseket](../00-dontesek.md) —
az illesztési vizsgálat 16 ellentmondást talált köztük.

| Mag | Fájl | Méret |
|---|---|---|
| config | [apps/api/src/config.ts](config/apps/api/src/config.ts) | 31,301 B |
| config | [.env.example](config/.env.example) | 7,911 B |
| config | [apps/api/src/scripts/doctor.ts](config/apps/api/src/scripts/doctor.ts) | 9,915 B |
| config | [vite.config.ts](config/vite.config.ts) | 4,378 B |
| config | [apps/api/src/version.ts](config/apps/api/src/version.ts) | 366 B |
| config | [apps/api/vitest.config.ts](config/apps/api/vitest.config.ts) | 308 B |
| config | [apps/api/src/config.test.ts](config/apps/api/src/config.test.ts) | 9,455 B |
| hibakezelés | [apps/api/src/lib/errors.ts](hibakezeles/apps/api/src/lib/errors.ts) | 12,457 B |
| hibakezelés | [apps/api/src/lib/requestContext.ts](hibakezeles/apps/api/src/lib/requestContext.ts) | 1,424 B |
| hibakezelés | [apps/api/src/lib/errorHandler.ts](hibakezeles/apps/api/src/lib/errorHandler.ts) | 6,111 B |
| hibakezelés | [apps/api/src/lib/processGuards.ts](hibakezeles/apps/api/src/lib/processGuards.ts) | 1,543 B |
| hibakezelés | [apps/api/src/routes/health.ts](hibakezeles/apps/api/src/routes/health.ts) | 5,806 B |
| hibakezelés | [apps/api/src/routes/clientError.ts](hibakezeles/apps/api/src/routes/clientError.ts) | 3,113 B |
| hibakezelés | [src/lib/errorReporting.ts](hibakezeles/src/lib/errorReporting.ts) | 3,631 B |
| hibakezelés | [src/ErrorFallback.tsx](hibakezeles/src/ErrorFallback.tsx) | 3,072 B |
| hibakezelés | [apps/api/src/lib/errors.test.ts](hibakezeles/apps/api/src/lib/errors.test.ts) | 4,411 B |
| hibakezelés | [apps/api/src/lib/errorHandler.test.ts](hibakezeles/apps/api/src/lib/errorHandler.test.ts) | 3,668 B |
| hibakezelés | [apps/api/src/routes/health.test.ts](hibakezeles/apps/api/src/routes/health.test.ts) | 4,207 B |
| db-migráció | [apps/api/src/db/schema.ts](db-migracio/apps/api/src/db/schema.ts) | 10,911 B |
| db-migráció | [apps/api/src/db/connection.ts](db-migracio/apps/api/src/db/connection.ts) | 6,748 B |
| db-migráció | [apps/api/src/db/migrate.ts](db-migracio/apps/api/src/db/migrate.ts) | 11,632 B |
| db-migráció | [apps/api/src/db/bootstrap.ts](db-migracio/apps/api/src/db/bootstrap.ts) | 10,318 B |
| db-migráció | [packages/contracts/package.json](db-migracio/packages/contracts/package.json) | 460 B |
| db-migráció | [packages/contracts/src/index.ts](db-migracio/packages/contracts/src/index.ts) | 444 B |
| db-migráció | [packages/contracts/src/generated/schema.ts](db-migracio/packages/contracts/src/generated/schema.ts) | 2,638 B |
| db-migráció | [scripts/generate-contracts.ts](db-migracio/scripts/generate-contracts.ts) | 4,173 B |
| db-migráció | [apps/api/src/db/migrate.test.ts](db-migracio/apps/api/src/db/migrate.test.ts) | 5,028 B |
| db-migráció | [apps/api/src/db/connection.test.ts](db-migracio/apps/api/src/db/connection.test.ts) | 2,484 B |
| db-migráció | [apps/api/src/db/schema.test.ts](db-migracio/apps/api/src/db/schema.test.ts) | 1,794 B |
| db-migráció | [apps/api/src/db/bootstrap.test.ts](db-migracio/apps/api/src/db/bootstrap.test.ts) | 4,032 B |
| db-migráció | [scripts/generate-contracts.test.ts](db-migracio/scripts/generate-contracts.test.ts) | 682 B |
| auth-pin | [apps/api/src/lib/errors.ts](auth-pin/apps/api/src/lib/errors.ts) | 2,920 B |
| auth-pin | [apps/api/src/lib/passwords.ts](auth-pin/apps/api/src/lib/passwords.ts) | 1,436 B |
| auth-pin | [apps/api/src/lib/lockout.ts](auth-pin/apps/api/src/lib/lockout.ts) | 5,450 B |
| auth-pin | [apps/api/src/lib/authPlugin.ts](auth-pin/apps/api/src/lib/authPlugin.ts) | 2,351 B |
| auth-pin | [apps/api/src/lib/authGuards.ts](auth-pin/apps/api/src/lib/authGuards.ts) | 2,965 B |
| auth-pin | [apps/api/src/routes/auth.ts](auth-pin/apps/api/src/routes/auth.ts) | 4,996 B |
| auth-pin | [apps/api/src/routes/attendancePunch.ts](auth-pin/apps/api/src/routes/attendancePunch.ts) | 7,376 B |
| auth-pin | [src/components/KioszkPinPad.tsx](auth-pin/src/components/KioszkPinPad.tsx) | 7,024 B |
| auth-pin | [apps/api/src/lib/lockout.test.ts](auth-pin/apps/api/src/lib/lockout.test.ts) | 3,695 B |
| auth-pin | [apps/api/src/lib/authGuards.test.ts](auth-pin/apps/api/src/lib/authGuards.test.ts) | 3,800 B |
| jelenlét-mag | [packages/contracts/src/workCalendar.ts](jelenlet-mag/packages/contracts/src/workCalendar.ts) | 4,967 B |
| jelenlét-mag | [packages/contracts/src/attendanceCalc.ts](jelenlet-mag/packages/contracts/src/attendanceCalc.ts) | 8,997 B |
| jelenlét-mag | [packages/contracts/src/attendanceCalc.test.ts](jelenlet-mag/packages/contracts/src/attendanceCalc.test.ts) | 8,409 B |
| jelenlét-mag | [packages/contracts/src/workCalendar.test.ts](jelenlet-mag/packages/contracts/src/workCalendar.test.ts) | 2,636 B |
| etl | [scripts/etl/convert.ts](etl/scripts/etl/convert.ts) | 7,908 B |
| etl | [scripts/etl/inspect.ts](etl/scripts/etl/inspect.ts) | 7,190 B |
| etl | [scripts/etl/report.ts](etl/scripts/etl/report.ts) | 9,609 B |
| etl | [scripts/migrate-v1.ts](etl/scripts/migrate-v1.ts) | 41,601 B |
| etl | [scripts/etl/convert.test.ts](etl/scripts/etl/convert.test.ts) | 5,219 B |
| etl | [scripts/etl/inspect.test.ts](etl/scripts/etl/inspect.test.ts) | 5,107 B |
| etl | [scripts/etl/report.test.ts](etl/scripts/etl/report.test.ts) | 4,599 B |
| dizájn-shell | [src/styles/tokens.css](dizajn-shell/src/styles/tokens.css) | 6,046 B |
| dizájn-shell | [src/styles/density.css](dizajn-shell/src/styles/density.css) | 1,563 B |
| dizájn-shell | [src/main.css](dizajn-shell/src/main.css) | 3,870 B |
| dizájn-shell | [tailwind.config.js](dizajn-shell/tailwind.config.js) | 924 B |
| dizájn-shell | [src/version.ts](dizajn-shell/src/version.ts) | 888 B |
| dizájn-shell | [src/lib/density.ts](dizajn-shell/src/lib/density.ts) | 2,596 B |
| dizájn-shell | [src/lib/navigation.ts](dizajn-shell/src/lib/navigation.ts) | 6,465 B |
| dizájn-shell | [src/components/layout/AppShell.tsx](dizajn-shell/src/components/layout/AppShell.tsx) | 951 B |
| dizájn-shell | [src/components/layout/AppSidebar.tsx](dizajn-shell/src/components/layout/AppSidebar.tsx) | 5,541 B |
| dizájn-shell | [src/components/layout/TopBar.tsx](dizajn-shell/src/components/layout/TopBar.tsx) | 3,083 B |
| dizájn-shell | [src/components/layout/RequireRole.tsx](dizajn-shell/src/components/layout/RequireRole.tsx) | 940 B |
| dizájn-shell | [src/lib/queryClient.ts](dizajn-shell/src/lib/queryClient.ts) | 673 B |
| dizájn-shell | [src/AppRoot.tsx](dizajn-shell/src/AppRoot.tsx) | 3,206 B |
| dizájn-shell | [src/main.tsx](dizajn-shell/src/main.tsx) | 538 B |
| dizájn-shell | [src/AppRoot.test.tsx](dizajn-shell/src/AppRoot.test.tsx) | 2,754 B |
