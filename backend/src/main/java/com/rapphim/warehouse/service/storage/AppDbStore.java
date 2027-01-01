package com.rapphim.warehouse.service.storage;

import com.rapphim.warehouse.config.AppDbConfig.AppDbRuntime;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Cong luu tru PostgreSQL hop nhat cho toan bo du lieu site chinh (schema {@code app}).
 * Khi PostgreSQL chua bat (vd unit test {@code @TempDir}), {@link #isEnabled()} tra {@code false}
 * de cac service tu dong dung tep JSON cu ma khong vo bat ky hop dong nao.
 */
@Component
public class AppDbStore {

    private static final Logger log = LoggerFactory.getLogger(AppDbStore.class);

    public static final String SECRET_VIEWER_HMAC = "viewer.hmac_secret_b64";
    public static final String SECRET_ADMIN_HMAC = "admin.hmac_secret_b64";

    private final boolean enabled;
    private final NamedParameterJdbcTemplate jdbc;
    private final TransactionTemplate tx;

    @Autowired
    public AppDbStore(AppDbRuntime runtime) {
        this.enabled = runtime != null && runtime.ready() && runtime.jdbc() != null && runtime.tx() != null;
        this.jdbc = this.enabled ? runtime.jdbc() : null;
        this.tx = this.enabled ? runtime.tx() : null;
    }

    public AppDbStore(boolean enabled, NamedParameterJdbcTemplate jdbc, TransactionTemplate tx) {
        this.enabled = enabled && jdbc != null;
        this.jdbc = this.enabled ? jdbc : null;
        this.tx = tx;
    }

    public static AppDbStore disabled() {
        return new AppDbStore(false, null, null);
    }

    public boolean isEnabled() {
        return enabled;
    }

    // ------------------------------------------------------------------ secrets (app.app_secret)

    public Optional<String> getSecret(String key) {
        if (!enabled) return Optional.empty();
        List<String> rows = jdbc.query(
                "SELECT secret_value FROM app.app_secret WHERE secret_key = :key",
                new MapSqlParameterSource("key", key),
                (rs, rowNum) -> rs.getString("secret_value"));
        return rows.isEmpty() ? Optional.empty() : Optional.ofNullable(rows.get(0));
    }

    public void putSecret(String key, String value) {
        requireEnabled();
        jdbc.update("""
                INSERT INTO app.app_secret (secret_key, secret_value, updated_at)
                VALUES (:key, :val, NOW())
                ON CONFLICT (secret_key) DO UPDATE SET secret_value = EXCLUDED.secret_value, updated_at = NOW()
                """,
                new MapSqlParameterSource().addValue("key", key).addValue("val", value != null ? value : ""));
    }

    // ------------------------------------------------------------------ documents (app.app_document)

    public Optional<String> getDocumentJson(String docKey) {
        if (!enabled) return Optional.empty();
        List<String> rows = jdbc.query(
                "SELECT payload::text AS payload_text FROM app.app_document WHERE doc_key = :key",
                new MapSqlParameterSource("key", docKey),
                (rs, rowNum) -> rs.getString("payload_text"));
        return rows.isEmpty() ? Optional.empty() : Optional.ofNullable(rows.get(0));
    }

    public void putDocumentJson(String docKey, String category, String json) {
        requireEnabled();
        String safeJson = (json == null || json.isBlank()) ? "{}" : json;
        jdbc.update("""
                INSERT INTO app.app_document (doc_key, category, payload, sha256, updated_at)
                VALUES (:key, :cat, CAST(:payload AS jsonb), :sha, NOW())
                ON CONFLICT (doc_key) DO UPDATE
                    SET category = EXCLUDED.category,
                        payload = EXCLUDED.payload,
                        sha256 = EXCLUDED.sha256,
                        updated_at = NOW()
                """,
                new MapSqlParameterSource()
                        .addValue("key", docKey)
                        .addValue("cat", category != null ? category : "config")
                        .addValue("payload", safeJson)
                        .addValue("sha", sha256Hex(safeJson)));
    }

    public boolean isImported(String fileName) {
        if (!enabled) return false;
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM app.data_import_log WHERE file_name = :name",
                new MapSqlParameterSource("name", fileName),
                Integer.class);
        return count != null && count > 0;
    }

    public void recordImport(String fileName, String sha256, int rowCount) {
        requireEnabled();
        jdbc.update("""
                INSERT INTO app.data_import_log (file_name, sha256, row_count, imported_at)
                VALUES (:name, :sha, :rows, NOW())
                ON CONFLICT (file_name) DO UPDATE
                    SET sha256 = EXCLUDED.sha256,
                        row_count = EXCLUDED.row_count,
                        imported_at = NOW()
                """,
                new MapSqlParameterSource()
                        .addValue("name", fileName)
                        .addValue("sha", sha256 != null ? sha256 : "")
                        .addValue("rows", Math.max(0, rowCount)));
    }

    /**
     * Tai tai lieu tu PostgreSQL; neu chua co va tep JSON ton tai thi import mot lan idempotent.
     * Giu nguyen tep JSON goc tren dia de rollback khi can.
     */
    public Optional<String> loadOrImportJson(String docKey, String category, Path jsonFile) {
        if (!enabled) return Optional.empty();
        Optional<String> existing = getDocumentJson(docKey);
        if (existing.isPresent()) {
            return existing;
        }
        if (jsonFile == null || !Files.exists(jsonFile)) {
            return Optional.empty();
        }
        try {
            String raw = Files.readString(jsonFile, StandardCharsets.UTF_8);
            if (raw.isBlank()) {
                return Optional.empty();
            }
            String sha = sha256Hex(raw);
            inTransaction(() -> {
                putDocumentJson(docKey, category, raw);
                recordImport(docKey, sha, 1);
            });
            log.info("[app-db] Da import mot lan '{}' -> app.app_document (sha256={}...)",
                    docKey, sha.substring(0, 12));
            return Optional.of(raw);
        } catch (Exception ex) {
            log.error("[app-db] Loi import tep '{}' vao PostgreSQL: {}", jsonFile, ex.getMessage());
            return Optional.empty();
        }
    }

    // ------------------------------------------------------------------ viewer accounts & libraries

    public record ViewerAccountRow(
            String id,
            String email,
            String displayName,
            String color,
            String passwordHash,
            String authProvider,
            String googleSub,
            String avatarUrl,
            long sessionMinEpoch,
            String dob,
            String adultConfirmedAt,
            String createdAt,
            String profileJson
    ) {}

    public record ViewerLibraryRow(
            String userId,
            String favoritesJson,
            String historyJson,
            String searchesJson,
            String positionsJson,
            String updatedAt
    ) {}

    public List<ViewerAccountRow> loadViewerAccounts() {
        if (!enabled) return List.of();
        return jdbc.query("""
                SELECT id, email, display_name, color, password_hash, auth_provider, google_sub,
                       avatar_url, session_min_epoch, dob, adult_confirmed_at, created_at,
                       profile_json::text AS profile_text
                FROM app.viewer_account
                ORDER BY created_at ASC, id ASC
                """,
                Map.of(),
                (rs, rowNum) -> new ViewerAccountRow(
                        rs.getString("id"),
                        rs.getString("email"),
                        rs.getString("display_name"),
                        rs.getString("color"),
                        rs.getString("password_hash"),
                        rs.getString("auth_provider"),
                        rs.getString("google_sub"),
                        rs.getString("avatar_url"),
                        rs.getLong("session_min_epoch"),
                        rs.getString("dob"),
                        rs.getString("adult_confirmed_at"),
                        rs.getString("created_at"),
                        rs.getString("profile_text")));
    }

    public List<ViewerLibraryRow> loadViewerLibraries() {
        if (!enabled) return List.of();
        return jdbc.query("""
                SELECT user_id, favorites::text AS fav_text, history::text AS hist_text,
                       searches::text AS search_text, positions::text AS pos_text, updated_at
                FROM app.viewer_library
                """,
                Map.of(),
                (rs, rowNum) -> new ViewerLibraryRow(
                        rs.getString("user_id"),
                        rs.getString("fav_text"),
                        rs.getString("hist_text"),
                        rs.getString("search_text"),
                        rs.getString("pos_text"),
                        rs.getString("updated_at")));
    }

    public void saveViewerState(String hmacSecretBase64,
                                List<ViewerAccountRow> accounts,
                                List<ViewerLibraryRow> libraries) {
        requireEnabled();
        inTransaction(() -> {
            if (hmacSecretBase64 != null && !hmacSecretBase64.isBlank()) {
                putSecret(SECRET_VIEWER_HMAC, hmacSecretBase64);
            }
            // Xoa cac tai khoan khong con trong danh sach moi (thu vien tu cascade xoa theo FK)
            List<String> keepIds = accounts.stream().map(ViewerAccountRow::id).toList();
            if (keepIds.isEmpty()) {
                jdbc.update("DELETE FROM app.viewer_account", Map.of());
            } else {
                deleteNotIn("DELETE FROM app.viewer_account WHERE id <> ALL(?)", keepIds);
            }
            if (!accounts.isEmpty()) {
                MapSqlParameterSource[] accBatch = accounts.stream()
                        .map(acc -> new MapSqlParameterSource()
                                .addValue("id", acc.id())
                                .addValue("email", acc.email())
                                .addValue("displayName", nullToEmpty(acc.displayName()))
                                .addValue("color", nullToEmpty(acc.color()))
                                .addValue("passwordHash", nullToEmpty(acc.passwordHash()))
                                .addValue("authProvider", nullToEmpty(acc.authProvider()))
                                .addValue("googleSub", acc.googleSub())
                                .addValue("avatarUrl", nullToEmpty(acc.avatarUrl()))
                                .addValue("sessionMinEpoch", acc.sessionMinEpoch())
                                .addValue("dob", acc.dob())
                                .addValue("adultConfirmedAt", acc.adultConfirmedAt())
                                .addValue("createdAt", nullToEmpty(acc.createdAt()))
                                .addValue("profileJson", safeJsonObj(acc.profileJson())))
                        .toArray(MapSqlParameterSource[]::new);
                jdbc.batchUpdate("""
                        INSERT INTO app.viewer_account (
                            id, email, display_name, color, password_hash, auth_provider, google_sub,
                            avatar_url, session_min_epoch, dob, adult_confirmed_at, created_at,
                            profile_json, updated_at
                        ) VALUES (
                            :id, :email, :displayName, :color, :passwordHash, :authProvider, :googleSub,
                            :avatarUrl, :sessionMinEpoch, :dob, :adultConfirmedAt, :createdAt,
                            CAST(:profileJson AS jsonb), NOW()
                        )
                        ON CONFLICT (id) DO UPDATE SET
                            email = EXCLUDED.email,
                            display_name = EXCLUDED.display_name,
                            color = EXCLUDED.color,
                            password_hash = EXCLUDED.password_hash,
                            auth_provider = EXCLUDED.auth_provider,
                            google_sub = EXCLUDED.google_sub,
                            avatar_url = EXCLUDED.avatar_url,
                            session_min_epoch = EXCLUDED.session_min_epoch,
                            dob = EXCLUDED.dob,
                            adult_confirmed_at = EXCLUDED.adult_confirmed_at,
                            created_at = EXCLUDED.created_at,
                            profile_json = EXCLUDED.profile_json,
                            updated_at = NOW()
                        WHERE (app.viewer_account.email, app.viewer_account.display_name, app.viewer_account.color,
                               app.viewer_account.password_hash, app.viewer_account.auth_provider, app.viewer_account.google_sub,
                               app.viewer_account.avatar_url, app.viewer_account.session_min_epoch, app.viewer_account.dob,
                               app.viewer_account.adult_confirmed_at, app.viewer_account.created_at, app.viewer_account.profile_json)
                              IS DISTINCT FROM
                              (EXCLUDED.email, EXCLUDED.display_name, EXCLUDED.color,
                               EXCLUDED.password_hash, EXCLUDED.auth_provider, EXCLUDED.google_sub,
                               EXCLUDED.avatar_url, EXCLUDED.session_min_epoch, EXCLUDED.dob,
                               EXCLUDED.adult_confirmed_at, EXCLUDED.created_at, EXCLUDED.profile_json)
                        """, accBatch);
            }
            if (!libraries.isEmpty()) {
                MapSqlParameterSource[] libBatch = libraries.stream()
                        .map(lib -> new MapSqlParameterSource()
                                .addValue("userId", lib.userId())
                                .addValue("fav", safeJsonArr(lib.favoritesJson()))
                                .addValue("hist", safeJsonArr(lib.historyJson()))
                                .addValue("search", safeJsonArr(lib.searchesJson()))
                                .addValue("pos", safeJsonObj(lib.positionsJson()))
                                .addValue("updatedAt", nullToEmpty(lib.updatedAt())))
                        .toArray(MapSqlParameterSource[]::new);
                jdbc.batchUpdate("""
                        INSERT INTO app.viewer_library (user_id, favorites, history, searches, positions, updated_at, synced_at)
                        VALUES (
                            :userId, CAST(:fav AS jsonb), CAST(:hist AS jsonb),
                            CAST(:search AS jsonb), CAST(:pos AS jsonb), :updatedAt, NOW()
                        )
                        ON CONFLICT (user_id) DO UPDATE SET
                            favorites = EXCLUDED.favorites,
                            history = EXCLUDED.history,
                            searches = EXCLUDED.searches,
                            positions = EXCLUDED.positions,
                            updated_at = EXCLUDED.updated_at,
                            synced_at = NOW()
                        WHERE (app.viewer_library.favorites, app.viewer_library.history,
                               app.viewer_library.searches, app.viewer_library.positions, app.viewer_library.updated_at)
                              IS DISTINCT FROM
                              (EXCLUDED.favorites, EXCLUDED.history,
                               EXCLUDED.searches, EXCLUDED.positions, EXCLUDED.updated_at)
                        """, libBatch);
            }
        });
    }

    // ------------------------------------------------------------------ admin staff accounts

    public record StaffAccountRow(
            String id,
            String username,
            String displayName,
            String role,
            String passwordHash,
            boolean enabled,
            String customPermissionsJson,
            String createdAt
    ) {}

    public List<StaffAccountRow> loadStaffAccounts() {
        if (!enabled) return List.of();
        return jdbc.query("""
                SELECT id, username, display_name, role, password_hash, enabled,
                       custom_permissions::text AS perms_text, created_at
                FROM app.admin_staff_account
                ORDER BY created_at ASC, username ASC
                """,
                Map.of(),
                (rs, rowNum) -> new StaffAccountRow(
                        rs.getString("id"),
                        rs.getString("username"),
                        rs.getString("display_name"),
                        rs.getString("role"),
                        rs.getString("password_hash"),
                        rs.getBoolean("enabled"),
                        rs.getString("perms_text"),
                        rs.getString("created_at")));
    }

    public void saveAdminRbacState(String hmacSecretBase64,
                                   List<StaffAccountRow> staff,
                                   String rbacMetaJson) {
        requireEnabled();
        inTransaction(() -> {
            if (hmacSecretBase64 != null && !hmacSecretBase64.isBlank()) {
                putSecret(SECRET_ADMIN_HMAC, hmacSecretBase64);
            }
            List<String> keepIds = staff.stream().map(StaffAccountRow::id).toList();
            if (keepIds.isEmpty()) {
                jdbc.update("DELETE FROM app.admin_staff_account", Map.of());
            } else {
                deleteNotIn("DELETE FROM app.admin_staff_account WHERE id <> ALL(?)", keepIds);
            }
            if (!staff.isEmpty()) {
                MapSqlParameterSource[] staffBatch = staff.stream()
                        .map(s -> new MapSqlParameterSource()
                                .addValue("id", s.id())
                                .addValue("username", s.username())
                                .addValue("displayName", nullToEmpty(s.displayName()))
                                .addValue("role", s.role())
                                .addValue("passwordHash", s.passwordHash())
                                .addValue("enabled", s.enabled())
                                .addValue("perms", s.customPermissionsJson())
                                .addValue("createdAt", nullToEmpty(s.createdAt())))
                        .toArray(MapSqlParameterSource[]::new);
                jdbc.batchUpdate("""
                        INSERT INTO app.admin_staff_account (
                            id, username, display_name, role, password_hash, enabled,
                            custom_permissions, created_at, updated_at
                        ) VALUES (
                            :id, :username, :displayName, :role, :passwordHash, :enabled,
                            CAST(:perms AS jsonb), :createdAt, NOW()
                        )
                        ON CONFLICT (id) DO UPDATE SET
                            username = EXCLUDED.username,
                            display_name = EXCLUDED.display_name,
                            role = EXCLUDED.role,
                            password_hash = EXCLUDED.password_hash,
                            enabled = EXCLUDED.enabled,
                            custom_permissions = EXCLUDED.custom_permissions,
                            created_at = EXCLUDED.created_at,
                            updated_at = NOW()
                        WHERE (app.admin_staff_account.username, app.admin_staff_account.display_name,
                               app.admin_staff_account.role, app.admin_staff_account.password_hash,
                               app.admin_staff_account.enabled, app.admin_staff_account.custom_permissions,
                               app.admin_staff_account.created_at)
                              IS DISTINCT FROM
                              (EXCLUDED.username, EXCLUDED.display_name,
                               EXCLUDED.role, EXCLUDED.password_hash,
                               EXCLUDED.enabled, EXCLUDED.custom_permissions,
                               EXCLUDED.created_at)
                        """, staffBatch);
            }
            if (rbacMetaJson != null && !rbacMetaJson.isBlank()) {
                putDocumentJson("admin-rbac.json", "auth", rbacMetaJson);
            }
        });
    }

    // ------------------------------------------------------------------ admin unified users

    public record UnifiedUserRow(
            String shortId,
            String userId,
            String email,
            String name,
            String tier,
            String vipExpiresAt,
            String banStatus,
            String banReason,
            String banExpiresAt,
            long sessionMinEpoch,
            long lastTokenEpoch,
            String communityRole,
            String currentIp,
            String lastSeenAt,
            String payloadJson
    ) {}

    public List<UnifiedUserRow> loadUnifiedUsers() {
        if (!enabled) return List.of();
        return jdbc.query("""
                SELECT short_id, user_id, email, name, tier, vip_expires_at, ban_status,
                       ban_reason, ban_expires_at, session_min_epoch, last_token_epoch,
                       community_role, current_ip, last_seen_at, payload::text AS payload_text
                FROM app.admin_unified_user
                ORDER BY updated_at DESC, short_id ASC
                """,
                Map.of(),
                (rs, rowNum) -> new UnifiedUserRow(
                        rs.getString("short_id"),
                        rs.getString("user_id"),
                        rs.getString("email"),
                        rs.getString("name"),
                        rs.getString("tier"),
                        rs.getString("vip_expires_at"),
                        rs.getString("ban_status"),
                        rs.getString("ban_reason"),
                        rs.getString("ban_expires_at"),
                        rs.getLong("session_min_epoch"),
                        rs.getLong("last_token_epoch"),
                        rs.getString("community_role"),
                        rs.getString("current_ip"),
                        rs.getString("last_seen_at"),
                        rs.getString("payload_text")));
    }

    public void saveAdminUsersState(List<UnifiedUserRow> users, String metaJson) {
        requireEnabled();
        inTransaction(() -> {
            List<String> keepIds = users.stream().map(UnifiedUserRow::shortId).toList();
            if (keepIds.isEmpty()) {
                jdbc.update("DELETE FROM app.admin_unified_user", Map.of());
            } else {
                deleteNotIn("DELETE FROM app.admin_unified_user WHERE short_id <> ALL(?)", keepIds);
            }
            if (!users.isEmpty()) {
                MapSqlParameterSource[] userBatch = users.stream()
                        .map(u -> new MapSqlParameterSource()
                                .addValue("shortId", u.shortId())
                                .addValue("userId", nullToEmpty(u.userId()))
                                .addValue("email", nullToEmpty(u.email()))
                                .addValue("name", nullToEmpty(u.name()))
                                .addValue("tier", nullToEmpty(u.tier()))
                                .addValue("vipExpiresAt", u.vipExpiresAt())
                                .addValue("banStatus", nullToEmpty(u.banStatus()))
                                .addValue("banReason", nullToEmpty(u.banReason()))
                                .addValue("banExpiresAt", u.banExpiresAt())
                                .addValue("sessionMinEpoch", u.sessionMinEpoch())
                                .addValue("lastTokenEpoch", u.lastTokenEpoch())
                                .addValue("communityRole", nullToEmpty(u.communityRole()))
                                .addValue("currentIp", nullToEmpty(u.currentIp()))
                                .addValue("lastSeenAt", u.lastSeenAt())
                                .addValue("payload", safeJsonObj(u.payloadJson())))
                        .toArray(MapSqlParameterSource[]::new);
                jdbc.batchUpdate("""
                        INSERT INTO app.admin_unified_user (
                            short_id, user_id, email, name, tier, vip_expires_at, ban_status,
                            ban_reason, ban_expires_at, session_min_epoch, last_token_epoch,
                            community_role, current_ip, last_seen_at, payload, updated_at
                        ) VALUES (
                            :shortId, :userId, :email, :name, :tier, :vipExpiresAt, :banStatus,
                            :banReason, :banExpiresAt, :sessionMinEpoch, :lastTokenEpoch,
                            :communityRole, :currentIp, :lastSeenAt, CAST(:payload AS jsonb), NOW()
                        )
                        ON CONFLICT (short_id) DO UPDATE SET
                            user_id = EXCLUDED.user_id,
                            email = EXCLUDED.email,
                            name = EXCLUDED.name,
                            tier = EXCLUDED.tier,
                            vip_expires_at = EXCLUDED.vip_expires_at,
                            ban_status = EXCLUDED.ban_status,
                            ban_reason = EXCLUDED.ban_reason,
                            ban_expires_at = EXCLUDED.ban_expires_at,
                            session_min_epoch = EXCLUDED.session_min_epoch,
                            last_token_epoch = EXCLUDED.last_token_epoch,
                            community_role = EXCLUDED.community_role,
                            current_ip = EXCLUDED.current_ip,
                            last_seen_at = EXCLUDED.last_seen_at,
                            payload = EXCLUDED.payload,
                            updated_at = NOW()
                        WHERE (app.admin_unified_user.user_id, app.admin_unified_user.email, app.admin_unified_user.name,
                               app.admin_unified_user.tier, app.admin_unified_user.vip_expires_at,
                               app.admin_unified_user.ban_status, app.admin_unified_user.ban_reason,
                               app.admin_unified_user.ban_expires_at, app.admin_unified_user.session_min_epoch,
                               app.admin_unified_user.last_token_epoch, app.admin_unified_user.community_role,
                               app.admin_unified_user.current_ip, app.admin_unified_user.last_seen_at,
                               app.admin_unified_user.payload)
                              IS DISTINCT FROM
                              (EXCLUDED.user_id, EXCLUDED.email, EXCLUDED.name,
                               EXCLUDED.tier, EXCLUDED.vip_expires_at,
                               EXCLUDED.ban_status, EXCLUDED.ban_reason,
                               EXCLUDED.ban_expires_at, EXCLUDED.session_min_epoch,
                               EXCLUDED.last_token_epoch, EXCLUDED.community_role,
                               EXCLUDED.current_ip, EXCLUDED.last_seen_at,
                               EXCLUDED.payload)
                        """, userBatch);
            }
            if (metaJson != null && !metaJson.isBlank()) {
                putDocumentJson("admin-users-meta", "users", metaJson);
            }
        });
    }

    /** Cap nhat 1 ho so nguoi dung (duong nong pulse) thay vi ghi de toan bo bang. */
    public void upsertUnifiedUser(UnifiedUserRow u) {
        requireEnabled();
        if (u == null) return;
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("shortId", u.shortId())
                .addValue("userId", nullToEmpty(u.userId()))
                .addValue("email", nullToEmpty(u.email()))
                .addValue("name", nullToEmpty(u.name()))
                .addValue("tier", nullToEmpty(u.tier()))
                .addValue("vipExpiresAt", u.vipExpiresAt())
                .addValue("banStatus", nullToEmpty(u.banStatus()))
                .addValue("banReason", nullToEmpty(u.banReason()))
                .addValue("banExpiresAt", u.banExpiresAt())
                .addValue("sessionMinEpoch", u.sessionMinEpoch())
                .addValue("lastTokenEpoch", u.lastTokenEpoch())
                .addValue("communityRole", nullToEmpty(u.communityRole()))
                .addValue("currentIp", nullToEmpty(u.currentIp()))
                .addValue("lastSeenAt", u.lastSeenAt())
                .addValue("payload", safeJsonObj(u.payloadJson()));
        jdbc.update("""
                INSERT INTO app.admin_unified_user (
                    short_id, user_id, email, name, tier, vip_expires_at, ban_status,
                    ban_reason, ban_expires_at, session_min_epoch, last_token_epoch,
                    community_role, current_ip, last_seen_at, payload, updated_at
                ) VALUES (
                    :shortId, :userId, :email, :name, :tier, :vipExpiresAt, :banStatus,
                    :banReason, :banExpiresAt, :sessionMinEpoch, :lastTokenEpoch,
                    :communityRole, :currentIp, :lastSeenAt, CAST(:payload AS jsonb), NOW()
                )
                ON CONFLICT (short_id) DO UPDATE SET
                    user_id = EXCLUDED.user_id,
                    email = EXCLUDED.email,
                    name = EXCLUDED.name,
                    tier = EXCLUDED.tier,
                    vip_expires_at = EXCLUDED.vip_expires_at,
                    ban_status = EXCLUDED.ban_status,
                    ban_reason = EXCLUDED.ban_reason,
                    ban_expires_at = EXCLUDED.ban_expires_at,
                    session_min_epoch = EXCLUDED.session_min_epoch,
                    last_token_epoch = EXCLUDED.last_token_epoch,
                    community_role = EXCLUDED.community_role,
                    current_ip = EXCLUDED.current_ip,
                    last_seen_at = EXCLUDED.last_seen_at,
                    payload = EXCLUDED.payload,
                    updated_at = NOW()
                """, params);
    }

    // ------------------------------------------------------------------ audit entries & movie views

    public record AuditEntryRow(String entryTime, String actor, String action, String payloadJson) {}

    public List<AuditEntryRow> loadAuditEntries(int limit) {
        if (!enabled) return List.of();
        int safeLimit = Math.max(1, Math.min(2000, limit));
        List<AuditEntryRow> newestFirst = jdbc.query("""
                SELECT entry_time, actor, action, payload::text AS payload_text
                FROM app.audit_entry
                ORDER BY id DESC
                LIMIT :limit
                """,
                new MapSqlParameterSource("limit", safeLimit),
                (rs, rowNum) -> new AuditEntryRow(
                        rs.getString("entry_time"),
                        rs.getString("actor"),
                        rs.getString("action"),
                        rs.getString("payload_text")));
        List<AuditEntryRow> chronological = new ArrayList<>(newestFirst);
        java.util.Collections.reverse(chronological);
        return chronological;
    }

    private static final int AUDIT_TRIM_BUFFER = 200;

    public void appendAuditEntry(AuditEntryRow entry, int maxRows) {
        requireEnabled();
        if (entry == null) {
            return;
        }
        int safeMax = Math.max(1, maxRows);
        inTransaction(() -> {
            jdbc.update("""
                    INSERT INTO app.audit_entry (entry_time, actor, action, payload, created_at)
                    VALUES (:entryTime, :actor, :action, CAST(:payload AS jsonb), NOW())
                    """,
                    new MapSqlParameterSource()
                            .addValue("entryTime", nullToEmpty(entry.entryTime()))
                            .addValue("actor", nullToEmpty(entry.actor()))
                            .addValue("action", nullToEmpty(entry.action()))
                            .addValue("payload", safeJsonObj(entry.payloadJson())));

            // Chi cat bot khi vuot nguong de tranh xoa/ghi lai ca bang moi lan ghi log
            Integer count = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM app.audit_entry",
                    Map.of(),
                    Integer.class);
            if (count != null && count > safeMax + AUDIT_TRIM_BUFFER) {
                jdbc.update("""
                        DELETE FROM app.audit_entry
                        WHERE id NOT IN (
                            SELECT id FROM app.audit_entry ORDER BY id DESC LIMIT :keep
                        )
                        """,
                        new MapSqlParameterSource("keep", safeMax));
            }
        });
    }

    public void replaceAuditEntries(List<AuditEntryRow> entries) {
        requireEnabled();
        inTransaction(() -> {
            jdbc.update("DELETE FROM app.audit_entry", Map.of());
            if (!entries.isEmpty()) {
                MapSqlParameterSource[] auditBatch = entries.stream()
                        .map(e -> new MapSqlParameterSource()
                                .addValue("entryTime", nullToEmpty(e.entryTime()))
                                .addValue("actor", nullToEmpty(e.actor()))
                                .addValue("action", nullToEmpty(e.action()))
                                .addValue("payload", safeJsonObj(e.payloadJson())))
                        .toArray(MapSqlParameterSource[]::new);
                jdbc.batchUpdate("""
                        INSERT INTO app.audit_entry (entry_time, actor, action, payload, created_at)
                        VALUES (:entryTime, :actor, :action, CAST(:payload AS jsonb), NOW())
                        """, auditBatch);
            }
        });
    }

    public record MovieViewRow(String movieKey, long totalViews, String payloadJson) {}

    public List<MovieViewRow> loadMovieViews() {
        if (!enabled) return List.of();
        return jdbc.query("""
                SELECT movie_key, total_views, payload::text AS payload_text
                FROM app.movie_view
                """,
                Map.of(),
                (rs, rowNum) -> new MovieViewRow(
                        rs.getString("movie_key"),
                        rs.getLong("total_views"),
                        rs.getString("payload_text")));
    }

    public void saveMovieViews(List<MovieViewRow> rows) {
        requireEnabled();
        inTransaction(() -> {
            List<String> keepKeys = rows.stream().map(MovieViewRow::movieKey).toList();
            if (keepKeys.isEmpty()) {
                jdbc.update("DELETE FROM app.movie_view", Map.of());
            } else {
                deleteNotIn("DELETE FROM app.movie_view WHERE movie_key <> ALL(?)", keepKeys);
            }
            if (!rows.isEmpty()) {
                MapSqlParameterSource[] viewBatch = rows.stream()
                        .map(r -> new MapSqlParameterSource()
                                .addValue("key", r.movieKey())
                                .addValue("views", r.totalViews())
                                .addValue("payload", safeJsonObj(r.payloadJson())))
                        .toArray(MapSqlParameterSource[]::new);
                jdbc.batchUpdate("""
                        INSERT INTO app.movie_view (movie_key, total_views, payload, updated_at)
                        VALUES (:key, :views, CAST(:payload AS jsonb), NOW())
                        ON CONFLICT (movie_key) DO UPDATE SET
                            total_views = EXCLUDED.total_views,
                            payload = EXCLUDED.payload,
                            updated_at = NOW()
                        WHERE (app.movie_view.total_views, app.movie_view.payload)
                              IS DISTINCT FROM
                              (EXCLUDED.total_views, EXCLUDED.payload)
                        """, viewBatch);
            }
        });
    }

    // ------------------------------------------------------------------ backup & restore (full PostgreSQL)

    private static final java.util.regex.Pattern SAFE_PG_IDENTIFIER =
            java.util.regex.Pattern.compile("^[a-z][a-z0-9_]{0,62}$");

    public static final List<String> APP_TABLES_ORDERED = List.of(
            "app_secret",
            "viewer_account",
            "viewer_library",
            "admin_staff_account",
            "admin_unified_user",
            "audit_entry",
            "movie_view",
            "app_document",
            "data_import_log"
    );

    public record SchemaBackupStats(
            boolean enabled,
            int appTableCount,
            int adultTableCount,
            int viewerCount,
            int staffCount
    ) {
        public static SchemaBackupStats disabled() {
            return new SchemaBackupStats(false, 0, 0, 0, 0);
        }
    }

    public SchemaBackupStats getSchemaBackupStats() {
        if (!enabled) return SchemaBackupStats.disabled();
        try {
            int appCount = countTablesInSchema("app");
            int adultCount = listPublicAdultTables().size();
            int viewers = countRows("app", "viewer_account");
            int staff = countRows("app", "admin_staff_account");
            return new SchemaBackupStats(true, appCount, adultCount, viewers, staff);
        } catch (Exception ex) {
            log.warn("[app-db] Khong doc duoc thong ke backup: {}", ex.getMessage());
            return SchemaBackupStats.disabled();
        }
    }

    public List<String> listAppTables() {
        if (!enabled) return List.of();
        List<String> existing = jdbc.query(
                "SELECT table_name FROM information_schema.tables "
                        + "WHERE table_schema = 'app' AND table_type = 'BASE TABLE'",
                Map.of(),
                (rs, rowNum) -> rs.getString("table_name"));
        java.util.Set<String> existingSet = new java.util.HashSet<>(existing);
        return APP_TABLES_ORDERED.stream().filter(existingSet::contains).toList();
    }

    public List<String> listPublicAdultTables() {
        if (!enabled) return List.of();
        return jdbc.query(
                "SELECT table_name FROM information_schema.tables "
                        + "WHERE table_schema = 'public' AND table_type = 'BASE TABLE' "
                        + "AND table_name NOT LIKE 'flyway\\_%' ESCAPE '\\' "
                        + "AND table_name NOT LIKE 'pg\\_%' ESCAPE '\\' "
                        + "ORDER BY table_name ASC",
                Map.of(),
                (rs, rowNum) -> rs.getString("table_name"));
    }

    public int countRows(String schema, String table) {
        requireEnabled();
        validateSchemaAndTable(schema, table);
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM " + schema + "." + table,
                Map.of(),
                Integer.class);
        return count != null ? count : 0;
    }

    public String exportTableAsJsonArray(String schema, String table) {
        try {
            java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
            exportTableAsJsonToStream(schema, table, baos);
            return baos.toString(java.nio.charset.StandardCharsets.UTF_8);
        } catch (java.io.IOException ex) {
            throw new IllegalStateException("Loi xuat bang JSON: " + schema + "." + table, ex);
        }
    }

    /** Xuat tung dong row_to_json(t) thang ra OutputStream de tranh nap ca bang vao heap JVM. */
    public int exportTableAsJsonToStream(String schema, String table, java.io.OutputStream out) throws java.io.IOException {
        requireEnabled();
        validateSchemaAndTable(schema, table);
        String sql = "SELECT row_to_json(t)::text FROM " + schema + "." + table + " t";
        java.io.BufferedWriter writer = new java.io.BufferedWriter(
                new java.io.OutputStreamWriter(out, java.nio.charset.StandardCharsets.UTF_8), 16_384);
        int[] rowCount = new int[]{0};
        java.io.IOException[] ioError = new java.io.IOException[]{null};
        writer.write('[');
        Runnable streamWork = () -> {
            if (tx != null) {
                jdbc.getJdbcTemplate().execute("SET LOCAL statement_timeout = '60s'");
            }
            jdbc.getJdbcTemplate().query(sql, rs -> {
                if (ioError[0] != null) return;
                try {
                    if (rowCount[0] > 0) writer.write(',');
                    String row = rs.getString(1);
                    writer.write(row != null ? row : "{}");
                    rowCount[0]++;
                } catch (java.io.IOException ex) {
                    ioError[0] = ex;
                }
            });
        };
        if (tx != null) {
            tx.executeWithoutResult(status -> streamWork.run());
        } else {
            streamWork.run();
        }
        if (ioError[0] != null) {
            throw ioError[0];
        }
        writer.write(']');
        writer.flush();
        return rowCount[0];
    }

    /**
     * Khoi phuc cac bang schema {@code app} va {@code public.adult_*} trong MOT transaction duy nhat.
     * Su dung jsonb_populate_recordset voi tham so rang buoc de an toan 100% truoc SQLi va tu rollback neu loi.
     */
    /** Khoi phuc bang tu file tam tren dia (doc tung bang 1 lan) de giam dinh heap RAM. */
    public void restoreTablesFromFilesInTransaction(Map<String, java.nio.file.Path> appTableFiles,
                                                    Map<String, java.nio.file.Path> adultTableFiles) {
        requireEnabled();
        java.util.Set<String> validApp = new java.util.HashSet<>(listAppTables());
        java.util.Set<String> validAdult = new java.util.HashSet<>(listPublicAdultTables());

        List<String> appOrder = APP_TABLES_ORDERED.stream()
                .filter(t -> appTableFiles != null && appTableFiles.containsKey(t) && validApp.contains(t))
                .toList();
        List<String> adultOrder = adultTableFiles == null ? List.of() : adultTableFiles.keySet().stream()
                .filter(validAdult::contains)
                .sorted()
                .toList();

        inTransaction(() -> {
            jdbc.getJdbcTemplate().execute("SET LOCAL statement_timeout = '60s'");
            if (!appOrder.isEmpty()) {
                assertNoMissingFkChildren(appOrder, queryForeignKeys("app"));
                List<String> reversedApp = new java.util.ArrayList<>(appOrder);
                java.util.Collections.reverse(reversedApp);
                for (String tbl : reversedApp) {
                    validateSchemaAndTable("app", tbl);
                    jdbc.update("DELETE FROM app." + tbl, Map.of());
                }
            }
            List<String> adultInsertOrder = List.of();
            if (!adultOrder.isEmpty()) {
                List<String[]> adultForeignKeys = queryForeignKeys("public");
                assertNoMissingFkChildren(adultOrder, adultForeignKeys);
                adultInsertOrder = topoSortTables(adultOrder, adultForeignKeys);
                List<String> qualifiedAdult = new ArrayList<>(adultOrder.size());
                for (String tbl : adultOrder) {
                    validateSchemaAndTable("public", tbl);
                    qualifiedAdult.add("public." + tbl);
                }
                jdbc.getJdbcTemplate().execute("TRUNCATE TABLE " + String.join(", ", qualifiedAdult));
            }
            for (String tbl : appOrder) {
                populateTableFromJson("app", tbl, readFileUtf8(appTableFiles.get(tbl)));
            }
            for (String tbl : adultInsertOrder) {
                populateTableFromJson("public", tbl, readFileUtf8(adultTableFiles.get(tbl)));
            }
            for (String tbl : appOrder) {
                resetSerialIfPresent("app", tbl);
            }
            for (String tbl : adultInsertOrder) {
                resetSerialIfPresent("public", tbl);
            }
        });
    }

    private static String readFileUtf8(java.nio.file.Path path) {
        if (path == null) return "[]";
        try {
            return java.nio.file.Files.readString(path, java.nio.charset.StandardCharsets.UTF_8);
        } catch (java.io.IOException ex) {
            throw new IllegalStateException("Khong doc duoc tep tam sao luu: " + path.getFileName(), ex);
        }
    }

    public void restoreTablesInTransaction(Map<String, String> appTables, Map<String, String> adultTables) {
        requireEnabled();
        java.util.Set<String> validApp = new java.util.HashSet<>(listAppTables());
        java.util.Set<String> validAdult = new java.util.HashSet<>(listPublicAdultTables());

        List<String> appOrder = APP_TABLES_ORDERED.stream()
                .filter(t -> appTables != null && appTables.containsKey(t) && validApp.contains(t))
                .toList();
        List<String> adultOrder = adultTables == null ? List.of() : adultTables.keySet().stream()
                .filter(validAdult::contains)
                .sorted()
                .toList();

        inTransaction(() -> {
            jdbc.getJdbcTemplate().execute("SET LOCAL statement_timeout = '60s'");
            if (!appOrder.isEmpty()) {
                assertNoMissingFkChildren(appOrder, queryForeignKeys("app"));
                List<String> reversedApp = new java.util.ArrayList<>(appOrder);
                java.util.Collections.reverse(reversedApp);
                for (String tbl : reversedApp) {
                    validateSchemaAndTable("app", tbl);
                    jdbc.update("DELETE FROM app." + tbl, Map.of());
                }
            }
            List<String> adultInsertOrder = List.of();
            if (!adultOrder.isEmpty()) {
                List<String[]> adultForeignKeys = queryForeignKeys("public");
                assertNoMissingFkChildren(adultOrder, adultForeignKeys);
                adultInsertOrder = topoSortTables(adultOrder, adultForeignKeys);
                List<String> qualifiedAdult = new ArrayList<>(adultOrder.size());
                for (String tbl : adultOrder) {
                    validateSchemaAndTable("public", tbl);
                    qualifiedAdult.add("public." + tbl);
                }
                // Khong dung CASCADE de tranh xoa nham bang ngoai danh sach sao luu
                jdbc.getJdbcTemplate().execute("TRUNCATE TABLE " + String.join(", ", qualifiedAdult));
            }

            for (String tbl : appOrder) {
                populateTableFromJson("app", tbl, appTables.get(tbl));
            }
            for (String tbl : adultInsertOrder) {
                populateTableFromJson("public", tbl, adultTables.get(tbl));
            }

            for (String tbl : appOrder) {
                resetSerialIfPresent("app", tbl);
            }
            for (String tbl : adultInsertOrder) {
                resetSerialIfPresent("public", tbl);
            }
        });
    }

    private List<String[]> queryForeignKeys(String schema) {
        return jdbc.query("""
                SELECT DISTINCT child.relname AS child_table, parent.relname AS parent_table
                FROM pg_constraint c
                JOIN pg_class child ON child.oid = c.conrelid
                JOIN pg_namespace cn ON cn.oid = child.relnamespace
                JOIN pg_class parent ON parent.oid = c.confrelid
                JOIN pg_namespace pn ON pn.oid = parent.relnamespace
                WHERE c.contype = 'f'
                  AND cn.nspname = :schema
                  AND pn.nspname = :schema
                """,
                new MapSqlParameterSource("schema", schema),
                (rs, rowNum) -> new String[]{rs.getString("child_table"), rs.getString("parent_table")});
    }

    private static void assertNoMissingFkChildren(List<String> tables, List<String[]> foreignKeys) {
        java.util.Set<String> tableSet = new java.util.HashSet<>(tables);
        for (String[] fk : foreignKeys) {
            String child = fk[0];
            String parent = fk[1];
            if (tableSet.contains(parent) && !tableSet.contains(child)) {
                throw new IllegalArgumentException(
                        "Bản sao lưu thiếu bảng phụ thuộc khoá ngoại '" + child
                                + "' (tham chiếu '" + parent + "').");
            }
        }
    }

    /** Sap xep topo bang cha truoc bang con (Kahn + thu tu alphabet on dinh). */
    static List<String> topoSortTables(List<String> tables, List<String[]> foreignKeys) {
        List<String> sortedBase = tables.stream().distinct().sorted().toList();
        java.util.Set<String> included = new java.util.HashSet<>(sortedBase);
        Map<String, java.util.Set<String>> childrenByParent = new java.util.HashMap<>();
        Map<String, Integer> inDegree = new java.util.HashMap<>();
        for (String t : sortedBase) {
            childrenByParent.put(t, new java.util.HashSet<>());
            inDegree.put(t, 0);
        }
        for (String[] fk : foreignKeys) {
            String child = fk[0];
            String parent = fk[1];
            if (child == null || parent == null || child.equals(parent)) continue;
            if (!included.contains(child) || !included.contains(parent)) continue;
            if (childrenByParent.get(parent).add(child)) {
                inDegree.put(child, inDegree.get(child) + 1);
            }
        }
        java.util.PriorityQueue<String> ready = new java.util.PriorityQueue<>();
        for (String t : sortedBase) {
            if (inDegree.get(t) == 0) ready.add(t);
        }
        List<String> result = new ArrayList<>(sortedBase.size());
        while (!ready.isEmpty()) {
            String current = ready.poll();
            result.add(current);
            for (String child : childrenByParent.get(current)) {
                int next = inDegree.get(child) - 1;
                inDegree.put(child, next);
                if (next == 0) ready.add(child);
            }
        }
        if (result.size() < sortedBase.size()) {
            // Fallback an toan neu schema co chu trinh FK
            log.warn("[app-db] Phat hien chu trinh FK khi sap xep bang, giu thu tu alphabet cho phan con lai.");
            java.util.Set<String> placed = new java.util.HashSet<>(result);
            for (String t : sortedBase) {
                if (!placed.contains(t)) result.add(t);
            }
        }
        return List.copyOf(result);
    }

    private void populateTableFromJson(String schema, String table, String jsonArray) {
        validateSchemaAndTable(schema, table);
        String safeJson = (jsonArray == null || jsonArray.isBlank()) ? "[]" : jsonArray.trim();
        if ("[]".equals(safeJson)) {
            return;
        }
        String qualified = schema + "." + table;
        String sql = "INSERT INTO " + qualified
                + " SELECT * FROM jsonb_populate_recordset(NULL::" + qualified + ", CAST(:payload AS jsonb))";
        jdbc.update(sql, new MapSqlParameterSource("payload", safeJson));
    }

    private void resetSerialIfPresent(String schema, String table) {
        try {
            String qualified = schema + "." + table;
            String seq = jdbc.queryForObject(
                    "SELECT pg_get_serial_sequence(:tbl, 'id')",
                    new MapSqlParameterSource("tbl", qualified),
                    String.class);
            if (seq != null && !seq.isBlank()) {
                jdbc.getJdbcTemplate().execute(
                        "SELECT setval('" + seq.replace("'", "''") + "', "
                                + "COALESCE((SELECT MAX(id) FROM " + qualified + "), 1), "
                                + "COALESCE((SELECT MAX(id) FROM " + qualified + "), 0) > 0)");
            }
        } catch (Exception ex) {
            log.debug("[app-db] Bo qua reset serial cho {}.{}: {}", schema, table, ex.getMessage());
        }
    }

    private int countTablesInSchema(String schema) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.tables "
                        + "WHERE table_schema = :schema AND table_type = 'BASE TABLE'",
                new MapSqlParameterSource("schema", schema),
                Integer.class);
        return count != null ? count : 0;
    }

    private static void validateSchemaAndTable(String schema, String table) {
        if (!"app".equals(schema) && !"public".equals(schema)) {
            throw new IllegalArgumentException("Schema khong hop le: " + schema);
        }
        if (table == null || !SAFE_PG_IDENTIFIER.matcher(table).matches()) {
            throw new IllegalArgumentException("Ten bang khong hop le: " + table);
        }
    }

    // ------------------------------------------------------------------ helpers

    public void inTransaction(Runnable action) {
        if (tx != null) {
            tx.executeWithoutResult(status -> action.run());
        } else {
            action.run();
        }
    }

    private void deleteNotIn(String sql, List<String> keepIds) {
        String[] arr = keepIds.toArray(String[]::new);
        jdbc.getJdbcTemplate().update(sql, (java.sql.PreparedStatement ps) ->
                ps.setArray(1, ps.getConnection().createArrayOf("text", arr)));
    }

    private void requireEnabled() {
        if (!enabled) {
            throw new IllegalStateException("PostgreSQL app-db chua san sang.");
        }
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }

    private static String safeJsonObj(String json) {
        return (json == null || json.isBlank()) ? "{}" : json;
    }

    private static String safeJsonArr(String json) {
        return (json == null || json.isBlank()) ? "[]" : json;
    }

    public static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest((input == null ? "" : input).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 khong kha dung.", ex);
        }
    }
}
