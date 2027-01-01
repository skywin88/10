# Tasks: Unified PostgreSQL Storage & Safe Frontend Performance

## Phase 1: Backend Infrastructure & Schema
- [x] Tao `V1__app_unified_schema.sql` trong `backend/src/main/resources/db/app/migration/`
- [x] Tao `AppDbProperties.java` + `AppDbConfig.java` (tai su dung shared DataSource, Flyway schema `app`)
- [x] Tao `AppDbStore.java` (DB-first atomic CRUD + idempotent JSON import + SHA-256 log)
- [x] Cap nhat `application.yml`, `docker-compose.adult.yml` (`127.0.0.1:5432:5432`)

## Phase 2: Backend Service Wiring (Zero Auth Drift)
- [x] Auth & RBAC & Users: `ViewerAuthService`, `AdminAuthService`, `AdminUsersStore`/`AdminUsersService`, `AdminStateService`, `ViewerPermissionsService`
- [x] Logs & Views & Analytics & Community & Bot: `AuditService`, `MovieViewService`, `AdminAnalyticsService`, `CommunityStore`/`AdminCommunityService`, `BotHistoryService`, `AdultDiscoveryService`, `AdultLeaderboardService`
- [x] Content, Settings & Config: `SettingsService`, `CustomSourceService`, `CmsMoviesService`, `ShortDramaService`, `TvChannelOverrideService`, `AdminStudioService`, `AdminMediaService`, `MovieLogoCatalogService`, `StreamingInfraService`, `AdminRoomsService`, `AdminOpsService`, `AdminMonetizationService`, `AudioService`

## Phase 3: Frontend Performance Optimization
- [x] Cap nhat `frontend/scripts/build-guard.mjs` sinh them `public/assets/rp-guard.js`
- [x] Cap nhat `frontend/src/app/layout.tsx` (bo dead SSR fetches, external guard `defer`, `preload: false` cho `playfair`)
- [x] Cap nhat `frontend/src/components/layout/AppShell.tsx` (bo dead props, `next/dynamic` cho overlays)
- [x] Cap nhat `frontend/next.config.ts` (`poweredByHeader: false`, `optimizePackageImports`, `Cache-Control`)

## Phase 4: Verification
- [x] Them unit test `AppDbStoreAndAuthDriftTest.java` (3/3 PASS)
- [x] Chay `mvnw.cmd -q -o test` (307/311 PASS; 4 loi co san trong `WatchRoomAndCommunityTest`)
- [x] Chay `npx tsc --noEmit && npx eslint . && npm run build` (PASS, 0 errors)
- [ ] Kiem chung Flyway migration that tren PostgreSQL VPS (may local khong co Docker/Postgres)
