-- Bo sung chi muc FK / truy van nong con thieu va bo 4 chi muc trung lap cho /phim18
CREATE INDEX IF NOT EXISTS idx_adult_video_tag_tag_slug
    ON adult_video_tag (tag_slug);

CREATE INDEX IF NOT EXISTS idx_adult_video_category_slug
    ON adult_video (category_slug);

CREATE INDEX IF NOT EXISTS idx_adult_watch_history_video_id
    ON adult_watch_history (video_id);

CREATE INDEX IF NOT EXISTS idx_adult_video_reaction_user_id
    ON adult_video_reaction (user_id);

CREATE INDEX IF NOT EXISTS idx_adult_transcode_job_video_id
    ON adult_transcode_job (video_id);

CREATE INDEX IF NOT EXISTS idx_adult_watch_room_log_video_id
    ON adult_watch_room_log (video_id);

CREATE INDEX IF NOT EXISTS idx_contributor_ledger_ref_video_id
    ON contributor_ledger (ref_video_id);

CREATE INDEX IF NOT EXISTS idx_adult_hero_banner_video_id
    ON adult_hero_banner (video_id);

-- Xoa 4 chi muc cu da duoc thay the boi composite / partial index tuong ung o V2, V4, V5
DROP INDEX IF EXISTS idx_adult_video_sha256;
DROP INDEX IF EXISTS idx_adult_video_status_pub;
DROP INDEX IF EXISTS idx_adult_comment_video;
DROP INDEX IF EXISTS idx_community_msg_adult_time;
