-- Thu hep cot nhay cam trong schema view v_adult cho role rapphim_readonly.
-- Chi tao lai view khi bang goc trong public da ton tai (idempotent).

DO $$
BEGIN
    IF to_regclass('public.uploader_application') IS NOT NULL THEN
        DROP VIEW IF EXISTS v_adult.uploader_application;
        EXECUTE 'CREATE VIEW v_adult.uploader_application AS
                 SELECT id, user_id, full_name, status, reviewer_actor, reject_reason,
                        reviewed_at, kyc_purge_at, created_at, updated_at
                 FROM public.uploader_application';
    END IF;

    IF to_regclass('public.adult_video') IS NOT NULL THEN
        DROP VIEW IF EXISTS v_adult.adult_video;
        EXECUTE 'CREATE VIEW v_adult.adult_video AS
                 SELECT id, slug, type, title, description, category_slug, uploader_user_id,
                        source_kind, status, duration_sec, width, height, file_size_bytes,
                        sha256_hash, poster_url, thumb_url, preview_url, hls_master_url,
                        view_count, like_count, dislike_count, comment_count,
                        published_at, created_at, updated_at
                 FROM public.adult_video';
    END IF;

    IF to_regclass('public.adult_gate_log') IS NOT NULL THEN
        DROP VIEW IF EXISTS v_adult.adult_gate_log;
        EXECUTE 'CREATE VIEW v_adult.adult_gate_log AS
                 SELECT id, user_id, country_code, user_agent, action, created_at
                 FROM public.adult_gate_log';
    END IF;

    IF to_regclass('public.takedown_request') IS NOT NULL THEN
        DROP VIEW IF EXISTS v_adult.takedown_request;
        EXECUTE 'CREATE VIEW v_adult.takedown_request AS
                 SELECT id, video_id, requester_name, claim_type, evidence_url,
                        description, status, handled_by, handled_at, created_at
                 FROM public.takedown_request';
    END IF;

    IF to_regclass('public.adult_ad_event') IS NOT NULL THEN
        DROP VIEW IF EXISTS v_adult.adult_ad_event;
        EXECUTE 'CREATE VIEW v_adult.adult_ad_event AS
                 SELECT id, placement, ad_id, event_type, created_at
                 FROM public.adult_ad_event';
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rapphim_readonly') THEN
        EXECUTE 'GRANT SELECT ON ALL TABLES IN SCHEMA v_adult TO rapphim_readonly';
    END IF;
END $$;
