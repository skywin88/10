# Implementation Plan: Unified PostgreSQL Storage & Safe Frontend Performance

## 1. Backend Contracts
- **Config (`AppDbConfig` + `AppDbProperties`):**
  - Tai su dung `adultDataSource`/`adultNamedJdbc` neu da ton tai (tranh nhan doi Hikari pool tren VPS).
  - Neu `rapphim.app-db.enabled=true` ma `adult.infra-enabled=false`, tao 1 `HikariDataSource` chung (toi da 10 ket noi, `statement_timeout=5000`, `initializationFailTimeout=-1L`).
  - Chay Flyway rieng cho `classpath:db/app/migration` tren schema `app` voi bang `flyway_app_schema_history`.
- **Gateway (`AppDbStore`):**
  - `isEnabled()` tra `true` khi co `NamedParameterJdbcTemplate` san sang.
  - Ham chung cho: `getSecret/putSecret`, `getDocument/putDocument`, `importDocumentOnceIfAbsent`, bang chuyen biet cho `viewer_account`, `viewer_library`, `admin_staff_account`, `admin_unified_user`, `audit_entry`, `movie_view`.
  - Moi thao tac ghi nhieu bang chay trong `TransactionTemplate`.
- **Zero-Drift Auth Wiring:**
  - Giu nguyen 100% constructor cu (cho toan bo unit test `@TempDir`).
  - Inject `@Autowired(required = false) AppDbStore appDbStore` + `@PostConstruct` de nap/import tu PostgreSQL khi khoi dong Spring Boot.
  - Voi `ViewerAuthService` va `AdminAuthService`: thu tu uu tien `hmacKey` khong doi (`RAPPHIM_ADMIN_TOKEN` -> `app_secret` trong DB -> sinh ngau nhien va luu ngay). Format token (`Base64Url` cho viewer, `HEX` + `pwTag` cho admin) va PBKDF2 (`salt:hash` vs `pbkdf2$salt$hash`) giu nguyen tung byte.
- **Persistence Coverage (27 JSON source-of-truth):**
  - Dedicated tables: `viewer-state.json`, `admin-rbac.json` (secrets + staff), `admin-users.json` (users), `audit.json`, `movie-views.json`.
  - Unified `app.app_document`: `viewer-permissions.json`, `admin-rbac.json` (matrix + security), `admin-users-meta`, `admin-state.json`, `settings.json`, `custom-sources.json`, `analytics-state.json`, `community-state.json`, `bot-history.json`, `cms-movies.json`, `short-dramas.json`, `tv-channel-overrides.json`, `studio-state.json`, `media-index.json`, `movie-logos.json`, `streaming-infra.json`, `hls-rules.json`, `rooms-config.json`, `ops-state.json`, `monetization-state.json`, `audio-state.json`, `audio-views.json`, `adult-community-comments.json`, `adult-leaderboard-snapshots.json`.
  - Da co san PG sync: `adult-settings.json`, `adult-warehouse.json`.
  - Bo qua co chu dich (cache tai tao duoc): `audio-catalog.json.gz`, `short-drama-details.json`.

## 2. Frontend UI / UX & State Flow
- `frontend/src/app/layout.tsx`: bo `serverCategories()`/`serverCountries()` (khong duoc dung trong `AppShell`), `preload: false` cho `playfair`, load script guard tu tep tinh cache duoc `/assets/rp-guard.js` (duoc sinh tu `scripts/build-guard.mjs`).
- `frontend/src/components/layout/AppShell.tsx`: bo props thua `categories`/`countries`, dynamic-import (`ssr: false`) cho `SeasonalEffectsOverlay`, `QuickSearchModal`, `ViewerAlertsMount`.
- `frontend/next.config.ts`: them `poweredByHeader: false`, `experimental.optimizePackageImports: ["lucide-react"]`, `Cache-Control` cho `/assets/:path*` va `/brand/:path*`.

## 3. Verification Strategy
- Backend: them test `AppDbStoreAndAuthDriftTest` kiem chung:
  1. `ViewerAuthService` va `AdminAuthService` tao/verify token dong nhat qua chu ky luu/nap secret va account (khong lech 1 byte).
  2. `AppDbStore` contract voi SQL JDBC fake (secret, document, viewer account/library, staff account, unified user, audit, movie view, idempotent import).
  3. Chay full `mvnw.cmd -q -o test`.
- Frontend: `npx tsc --noEmit && npx eslint . && npm run build`.
- Ghi ro muc *Chua kiem*: may tinh khong co Docker/PostgreSQL local nen chua chay Flyway migration that len server PostgreSQL dang chay (se xac minh khi deploy len VPS).
