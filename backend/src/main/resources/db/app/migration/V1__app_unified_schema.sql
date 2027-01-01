-- Hop nhat toan bo source-of-truth JSON cua site chinh vao schema `app` (tach biet voi schema `public` cua /phim18)
CREATE SCHEMA IF NOT EXISTS app;

-- 1. Khoa bi mat he thong (viewer.hmac_secret_b64, admin.hmac_secret_b64) - KHONG bao gio tra ra API
CREATE TABLE IF NOT EXISTS app.app_secret (
    secret_key         VARCHAR(120) PRIMARY KEY,
    secret_value       TEXT NOT NULL,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Tai khoan nguoi xem & thu vien ca nhan
CREATE TABLE IF NOT EXISTS app.viewer_account (
    id                 VARCHAR(64) PRIMARY KEY,
    email              VARCHAR(180) NOT NULL UNIQUE,
    display_name       VARCHAR(120) NOT NULL DEFAULT '',
    color              VARCHAR(32) NOT NULL DEFAULT 'brand',
    password_hash      TEXT NOT NULL DEFAULT '',
    auth_provider      VARCHAR(32) NOT NULL DEFAULT 'local',
    google_sub         VARCHAR(160),
    avatar_url         TEXT NOT NULL DEFAULT '',
    session_min_epoch  BIGINT NOT NULL DEFAULT 0,
    dob                VARCHAR(32),
    adult_confirmed_at VARCHAR(64),
    created_at         VARCHAR(64) NOT NULL DEFAULT '',
    profile_json       JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_app_viewer_account_google_sub ON app.viewer_account (google_sub) WHERE google_sub IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_app_viewer_account_updated_at ON app.viewer_account (updated_at DESC);

CREATE TABLE IF NOT EXISTS app.viewer_library (
    user_id            VARCHAR(64) PRIMARY KEY REFERENCES app.viewer_account(id) ON DELETE CASCADE,
    favorites          JSONB NOT NULL DEFAULT '[]'::jsonb,
    history            JSONB NOT NULL DEFAULT '[]'::jsonb,
    searches           JSONB NOT NULL DEFAULT '[]'::jsonb,
    positions          JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at         VARCHAR(64) NOT NULL DEFAULT '',
    synced_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Tai khoan nhan vien & RBAC quan tri
CREATE TABLE IF NOT EXISTS app.admin_staff_account (
    id                 VARCHAR(64) PRIMARY KEY,
    username           VARCHAR(80) NOT NULL UNIQUE,
    display_name       VARCHAR(120) NOT NULL DEFAULT '',
    role               VARCHAR(48) NOT NULL,
    password_hash      TEXT NOT NULL,
    enabled            BOOLEAN NOT NULL DEFAULT TRUE,
    custom_permissions JSONB,
    created_at         VARCHAR(64) NOT NULL DEFAULT '',
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_app_admin_staff_role ON app.admin_staff_account (role, enabled);

-- 4. Ho so nguoi dung hop nhat trong Admin (/admin/users)
CREATE TABLE IF NOT EXISTS app.admin_unified_user (
    short_id           VARCHAR(32) PRIMARY KEY,
    user_id            VARCHAR(64) NOT NULL,
    email              VARCHAR(180) NOT NULL DEFAULT '',
    name               VARCHAR(120) NOT NULL DEFAULT '',
    tier               VARCHAR(24) NOT NULL DEFAULT 'free',
    vip_expires_at     VARCHAR(64),
    ban_status         VARCHAR(32) NOT NULL DEFAULT 'none',
    ban_reason         TEXT NOT NULL DEFAULT '',
    ban_expires_at     VARCHAR(64),
    session_min_epoch  BIGINT NOT NULL DEFAULT 0,
    last_token_epoch   BIGINT NOT NULL DEFAULT 0,
    community_role     VARCHAR(24) NOT NULL DEFAULT 'none',
    current_ip         VARCHAR(120) NOT NULL DEFAULT '',
    last_seen_at       VARCHAR(64),
    payload            JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_app_unified_user_uid ON app.admin_unified_user (user_id);
CREATE INDEX IF NOT EXISTS idx_app_unified_user_email ON app.admin_unified_user (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_app_unified_user_tier_ban ON app.admin_unified_user (tier, ban_status);

-- 5. Nhat ky kiem toan (Audit Log)
CREATE TABLE IF NOT EXISTS app.audit_entry (
    id                 BIGSERIAL PRIMARY KEY,
    entry_time         VARCHAR(64) NOT NULL DEFAULT '',
    actor              VARCHAR(120) NOT NULL DEFAULT '',
    action             VARCHAR(120) NOT NULL DEFAULT '',
    payload            JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_app_audit_entry_created_at ON app.audit_entry (created_at DESC);

-- 6. Thong ke luot xem phim
CREATE TABLE IF NOT EXISTS app.movie_view (
    movie_key          VARCHAR(240) PRIMARY KEY,
    total_views        BIGINT NOT NULL DEFAULT 0,
    payload            JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_app_movie_view_total ON app.movie_view (total_views DESC);

-- 7. Bang tai lieu JSONB hop nhat cho cau hinh, noi dung, cong dong, bot, thanh toan...
CREATE TABLE IF NOT EXISTS app.app_document (
    doc_key            VARCHAR(120) PRIMARY KEY,
    category           VARCHAR(32) NOT NULL DEFAULT 'config',
    payload            JSONB NOT NULL DEFAULT '{}'::jsonb,
    sha256             VARCHAR(64) NOT NULL DEFAULT '',
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_app_document_category ON app.app_document (category);

-- 8. Nhat ky import mot lan JSON -> PostgreSQL (idempotent)
CREATE TABLE IF NOT EXISTS app.data_import_log (
    file_name          VARCHAR(160) PRIMARY KEY,
    sha256             VARCHAR(64) NOT NULL,
    row_count          INT NOT NULL DEFAULT 0,
    imported_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
