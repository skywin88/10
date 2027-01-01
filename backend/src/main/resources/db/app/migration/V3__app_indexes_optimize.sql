-- Bo sung chi muc toi uu loc nhat ky kiem toan cho schema app
-- Bo qua app.admin_unified_user(user_id) vi da co idx_app_unified_user_uid trong V1__app_unified_schema.sql

CREATE INDEX IF NOT EXISTS idx_app_audit_entry_actor_created
    ON app.audit_entry (actor, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_app_audit_entry_action_created
    ON app.audit_entry (action, created_at DESC);
