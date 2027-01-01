# Feature Specification: Unified PostgreSQL Storage & Safe Frontend Performance

- **Spec ID:** `022-postgres-unified-storage-frontend-perf`
- **Status:** `Verified (with pre-existing WatchRoomAndCommunityTest failures noted)`
- **Related Paths:**
  - `backend/src/main/resources/db/app/migration/V1__app_unified_schema.sql`
  - `backend/src/main/java/com/rapphim/warehouse/config/AppDbConfig.java`
  - `backend/src/main/java/com/rapphim/warehouse/config/AppDbProperties.java`
  - `backend/src/main/java/com/rapphim/warehouse/service/storage/AppDbStore.java`
  - `backend/src/main/java/com/rapphim/warehouse/service/ViewerAuthService.java`
  - `backend/src/main/java/com/rapphim/warehouse/service/admin/AdminAuthService.java`
  - `backend/src/main/java/com/rapphim/warehouse/service/admin/AdminUsersStore.java`
  - `backend/src/main/java/com/rapphim/warehouse/service/admin/AdminUsersService.java`
  - `backend/src/main/java/com/rapphim/warehouse/service/AdminStateService.java`
  - `backend/src/main/java/com/rapphim/warehouse/service/admin/ViewerPermissionsService.java`
  - `backend/src/main/java/com/rapphim/warehouse/service/AuditService.java`
  - `backend/src/main/java/com/rapphim/warehouse/service/MovieViewService.java`
  - `backend/src/main/java/com/rapphim/warehouse/service/SettingsService.java`
  - `backend/src/main/java/com/rapphim/warehouse/service/CustomSourceService.java`
  - `frontend/src/app/layout.tsx`
  - `frontend/src/components/layout/AppShell.tsx`
  - `frontend/next.config.ts`
  - `frontend/scripts/build-guard.mjs`
  - `docker-compose.adult.yml`

## 1. Problem & Goal
- Hien tai du lieu bi tach lam hai noi: PostgreSQL (cho `/phim18`) va ~27 tep `.json` trong `/app/data` (cho site chinh, auth, admin, cau hinh, noi dung). Kho quan ly bang mot cong cu duy nhat (DBeaver) va kho sao luu nhat quan.
- Muc tieu:
  1. Hop nhat toan bo source-of-truth JSON cua site chinh vao schema `app` trong PostgreSQL (tai su dung pool ket noi khi cung database voi `/phim18`).
  2. Bao toan 100% hop dong auth/token (`X-Viewer-Token`, `X-Admin-Session`, `hmacSecretBase64`, PBKDF2, legacy SHA-256 upgrade, `sessionMinEpoch`, `pwTag`, IP whitelist) — KHONG lech token.
  3. Giu nguyen kha nang fallback file JSON khi tat DB (`app-db.enabled=false` / unit test khong co PostgreSQL).
  4. Toi uu hieu nang frontend an toan (khong doi hanh vi hay giao dien).

## 2. Functional Requirements
- `FR-1`: Schema `app` voi Flyway rieng (`db/app/migration`, bang `flyway_app_schema_history`): bang quan he cho `app_secret`, `viewer_account`, `viewer_library`, `admin_staff_account`, `admin_unified_user`, `audit_entry`, `movie_view`, cung bang `app_document(doc_key PK, category, payload jsonb, sha256, updated_at)` va `data_import_log`.
- `FR-2`: `AppDbStore` cung cap doc/ghi DB-first nguyen tu (trong transaction) va import mot lan idempotent tu JSON cu (kiem tra SHA-256, ghi log vao `data_import_log`, giu nguyen tep JSON cu de rollback).
- `FR-3`: Tai su dung cung mot Hikari `DataSource` (khong mo hai pool lon chong RAM tren VPS nho). Cho phep bat `RAPPHIM_APP_DB_ENABLED=true` doc lap hoac tu dong dung `adultDataSource` khi `RAPPHIM_ADULT_INFRA_ENABLED=true`.
- `FR-4`: Khong dong vao cache tai tao duoc (`audio-catalog.json.gz`, `short-drama-details.json`) va tep nhi phan (`media/`, `viewer-avatars/`, `viewer-backgrounds/`, `watch-room-media/`).
- `FR-5`: Bao toan nguyen ven duong dan va hop dong ky token trong `ViewerAuthService` va `AdminAuthService`.
- `FR-6`: `docker-compose.adult.yml` mo cong PostgreSQL chi noi bo (`127.0.0.1:5432:5432`) de ket noi DBeaver qua SSH Tunnel an toan.
- `FR-7`: Toi uu frontend khong doi hanh vi: bo SSR fetch thua (`serverCategories`/`serverCountries`) trong `RootLayout`/`AppShell`; externalize script guard 40KB sang tep tinh cache duoc; code-split overlay nang trong `AppShell`; bat `poweredByHeader: false`, `optimizePackageImports: ["lucide-react"]`, `Cache-Control` cho `/assets/*` va `/brand/*`, va `preload: false` cho font phu `Playfair_Display`.

## 3. Security & Admin Control
- KHONG mo cong 5432 ra `0.0.0.0`; chi bind `127.0.0.1`.
- KHONG thay doi thuat toan bam mat khau hoac dinh dang chu ky token.
- `app_secret` khong bao gio tra ra API hay ghi vao audit log.
- Khi DB duoc bat, moi thao tac ghi phai commit DB truoc khi cap nhat RAM.

## 4. Acceptance Criteria
- [ ] `V1__app_unified_schema.sql` hop le, co index, FK va `IF NOT EXISTS`.
- [ ] `AppDbStore` duoc kiem chung bang unit test (xac minh zero auth token drift va round-trip `viewer_account`, `admin_staff_account`, `app_secret`, `app_document`).
- [ ] `ViewerAuthService` va `AdminAuthService` tao/xac minh token dong nhat truoc va sau khi nap tu DB.
- [ ] Toan bo 64+ backend test xanh (`mvnw.cmd -q -o test`).
- [ ] Frontend `npx tsc --noEmit && npx eslint . && npm run build` xanh.
