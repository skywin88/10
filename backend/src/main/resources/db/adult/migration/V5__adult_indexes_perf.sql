-- Bo sung chi muc toi uu truy van con thieu cho phan he Phim 18+ (/phim18)
CREATE INDEX IF NOT EXISTS idx_adult_playlist_item_video
    ON adult_playlist_item (video_id);

CREATE INDEX IF NOT EXISTS idx_adult_comment_parent
    ON adult_comment (parent_id);

CREATE INDEX IF NOT EXISTS idx_adult_report_target
    ON adult_report (target_type, target_id);

CREATE INDEX IF NOT EXISTS idx_takedown_request_video
    ON takedown_request (video_id);

CREATE INDEX IF NOT EXISTS idx_social_dm_recipient_sender_created
    ON social_dm_message (recipient_id, sender_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_community_msg_adult_channel_status_created
    ON community_message_adult (room_channel, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_adult_hero_banner_enabled_sort
    ON adult_hero_banner (enabled, sort_order);

CREATE INDEX IF NOT EXISTS idx_adult_announcement_enabled_window
    ON adult_announcement (enabled, starts_at, ends_at);

CREATE INDEX IF NOT EXISTS idx_adult_video_sha256_notnull
    ON adult_video (sha256_hash)
    WHERE sha256_hash IS NOT NULL AND sha256_hash <> '';
