-- Phan nhom view theo domain cho DBeaver va thiet lap 3 tang quyen PostgreSQL (idempotent).
-- Giu nguyen toan bo bang vat ly trong `app.*` va `public.*` de khong mat du lieu tren VPS hien co.

CREATE SCHEMA IF NOT EXISTS v_auth;
CREATE SCHEMA IF NOT EXISTS v_users;
CREATE SCHEMA IF NOT EXISTS v_content;
CREATE SCHEMA IF NOT EXISTS v_community;
CREATE SCHEMA IF NOT EXISTS v_analytics;
CREATE SCHEMA IF NOT EXISTS v_config;
CREATE SCHEMA IF NOT EXISTS v_adult;

-- 1. View theo domain cho site chinh (khong tao view cho app.app_secret)
CREATE OR REPLACE VIEW v_auth.viewer_account AS
SELECT id, email, display_name, color, auth_provider, google_sub, avatar_url,
       session_min_epoch, dob, adult_confirmed_at, created_at, updated_at
FROM app.viewer_account;

CREATE OR REPLACE VIEW v_auth.admin_staff_account AS
SELECT id, username, display_name, role, enabled, custom_permissions, created_at, updated_at
FROM app.admin_staff_account;

CREATE OR REPLACE VIEW v_users.viewer_library AS
SELECT * FROM app.viewer_library;

CREATE OR REPLACE VIEW v_users.admin_unified_user AS
SELECT * FROM app.admin_unified_user;

CREATE OR REPLACE VIEW v_content.movie_view AS
SELECT * FROM app.movie_view;

CREATE OR REPLACE VIEW v_content.documents AS
SELECT doc_key, category, payload, sha256, updated_at
FROM app.app_document
WHERE category IN ('content', 'catalog');

CREATE OR REPLACE VIEW v_community.documents AS
SELECT doc_key, category, payload, sha256, updated_at
FROM app.app_document
WHERE category IN ('community', 'forum', 'rooms');

CREATE OR REPLACE VIEW v_analytics.audit_entry AS
SELECT * FROM app.audit_entry;

CREATE OR REPLACE VIEW v_analytics.data_import_log AS
SELECT * FROM app.data_import_log;

CREATE OR REPLACE VIEW v_analytics.documents AS
SELECT doc_key, category, payload, sha256, updated_at
FROM app.app_document
WHERE category = 'analytics';

CREATE OR REPLACE VIEW v_config.documents AS
SELECT doc_key, category, payload, sha256, updated_at
FROM app.app_document
WHERE category = 'config';

-- 2. View dong cho tat ca bang /phim18 ton tai trong schema public
DO $$
DECLARE
    tbl RECORD;
BEGIN
    FOR tbl IN
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_type = 'BASE TABLE'
          AND table_name LIKE 'adult\_%' ESCAPE '\'
        ORDER BY table_name
    LOOP
        EXECUTE format(
            'CREATE OR REPLACE VIEW v_adult.%I AS SELECT * FROM public.%I',
            tbl.table_name,
            tbl.table_name
        );
    END LOOP;
END $$;

-- 3. Role least-privilege (khong hardcode mat khau; admin dat LOGIN/PASSWORD rieng khi can)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rapphim_app') THEN
        CREATE ROLE rapphim_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rapphim_readonly') THEN
        CREATE ROLE rapphim_readonly NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
    END IF;

    -- Quyen CRUD cho backend runtime (khong cho DROP/ALTER/SUPERUSER)
    EXECUTE 'GRANT USAGE ON SCHEMA app, public TO rapphim_app';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app, public TO rapphim_app';
    EXECUTE 'GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA app, public TO rapphim_app';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO rapphim_app';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO rapphim_app';

    -- Quyen chi doc chi qua cac view v_* (khong cap truc tiep tren bang vat ly app/public)
    EXECUTE 'GRANT USAGE ON SCHEMA v_auth, v_users, v_content, v_community, v_analytics, v_config, v_adult TO rapphim_readonly';
    EXECUTE 'GRANT SELECT ON ALL TABLES IN SCHEMA v_auth, v_users, v_content, v_community, v_analytics, v_config, v_adult TO rapphim_readonly';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA app FROM rapphim_readonly';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM rapphim_readonly';
    EXECUTE 'REVOKE ALL ON SCHEMA app FROM rapphim_readonly';
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA app REVOKE SELECT ON TABLES FROM rapphim_readonly', current_user);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA v_adult GRANT SELECT ON TABLES TO rapphim_readonly', current_user);
END $$;
