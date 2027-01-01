package com.rapphim.warehouse.service.storage;

import com.rapphim.warehouse.config.AdminProperties;
import com.rapphim.warehouse.exception.UnauthorizedException;
import com.rapphim.warehouse.service.ViewerAuthService;
import com.rapphim.warehouse.service.ViewerAuthService.AuthResult;
import com.rapphim.warehouse.service.ViewerAuthService.LoginInput;
import com.rapphim.warehouse.service.ViewerAuthService.RegisterInput;
import com.rapphim.warehouse.service.admin.AdminAuthModels.AdminPrincipal;
import com.rapphim.warehouse.service.admin.AdminAuthService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.ObjectMapper;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Kiem chung khong lech auth token (X-Viewer-Token va X-Admin-Session) khi chuyen sang PostgreSQL
 * schema `app`, va kiem chung co che import JSON idempotent cua AppDbStore.
 */
class AppDbStoreAndAuthDriftTest {

    static final class InMemoryAppDbStore extends AppDbStore {
        final Map<String, String> secrets = new HashMap<>();
        final Map<String, String> documents = new HashMap<>();
        final Set<String> imports = new HashSet<>();
        List<ViewerAccountRow> viewerAccounts = new ArrayList<>();
        List<ViewerLibraryRow> viewerLibraries = new ArrayList<>();
        List<StaffAccountRow> staffAccounts = new ArrayList<>();

        InMemoryAppDbStore() {
            super(false, null, null);
        }

        @Override
        public boolean isEnabled() {
            return true;
        }

        @Override
        public Optional<String> getSecret(String key) {
            return Optional.ofNullable(secrets.get(key));
        }

        @Override
        public void putSecret(String key, String value) {
            secrets.put(key, value);
        }

        @Override
        public Optional<String> getDocumentJson(String docKey) {
            return Optional.ofNullable(documents.get(docKey));
        }

        @Override
        public void putDocumentJson(String docKey, String category, String json) {
            documents.put(docKey, json);
        }

        @Override
        public boolean isImported(String fileName) {
            return imports.contains(fileName);
        }

        @Override
        public void recordImport(String fileName, String sha256, int rowCount) {
            imports.add(fileName);
        }

        @Override
        public Optional<String> loadOrImportJson(String docKey, String category, Path jsonFile) {
            Optional<String> existing = getDocumentJson(docKey);
            if (existing.isPresent()) {
                return existing;
            }
            if (jsonFile == null || !Files.exists(jsonFile)) {
                return Optional.empty();
            }
            try {
                String raw = Files.readString(jsonFile);
                if (raw.isBlank()) return Optional.empty();
                putDocumentJson(docKey, category, raw);
                recordImport(docKey, sha256Hex(raw), 1);
                return Optional.of(raw);
            } catch (Exception ex) {
                throw new IllegalStateException(ex);
            }
        }

        @Override
        public List<ViewerAccountRow> loadViewerAccounts() {
            return List.copyOf(viewerAccounts);
        }

        @Override
        public List<ViewerLibraryRow> loadViewerLibraries() {
            return List.copyOf(viewerLibraries);
        }

        @Override
        public void saveViewerState(String hmacSecretBase64,
                                    List<ViewerAccountRow> accounts,
                                    List<ViewerLibraryRow> libraries) {
            if (hmacSecretBase64 != null && !hmacSecretBase64.isBlank()) {
                putSecret(SECRET_VIEWER_HMAC, hmacSecretBase64);
            }
            this.viewerAccounts = new ArrayList<>(accounts);
            this.viewerLibraries = new ArrayList<>(libraries);
        }

        @Override
        public List<StaffAccountRow> loadStaffAccounts() {
            return List.copyOf(staffAccounts);
        }

        @Override
        public void saveAdminRbacState(String hmacSecretBase64,
                                       List<StaffAccountRow> staff,
                                       String rbacMetaJson) {
            if (hmacSecretBase64 != null && !hmacSecretBase64.isBlank()) {
                putSecret(SECRET_ADMIN_HMAC, hmacSecretBase64);
            }
            this.staffAccounts = new ArrayList<>(staff);
            if (rbacMetaJson != null && !rbacMetaJson.isBlank()) {
                putDocumentJson("admin-rbac.json", "auth", rbacMetaJson);
            }
        }
    }

    @Test
    void viewerTokenKhongLechQuaChuKyNapPostgreSQL(@TempDir Path dir1, @TempDir Path dir2) {
        ObjectMapper mapper = new ObjectMapper();
        InMemoryAppDbStore db = new InMemoryAppDbStore();

        AdminProperties props1 = new AdminProperties("", dir1.resolve("custom-sources.json").toString(), Duration.ofSeconds(5), Duration.ofSeconds(5));
        ViewerAuthService svc1 = new ViewerAuthService(props1, mapper);
        AuthResult reg = svc1.register(new RegisterInput("user@example.com", "MatKhau@123", "MatKhau@123", "An", "brand"));
        assertNotNull(reg.token());

        // Nap du lieu JSON -> DB (mo phong deploy lan dau)
        ReflectionTestUtils.setField(svc1, "appDbStore", db);
        ReflectionTestUtils.invokeMethod(svc1, "initFromAppDb");
        assertTrue(db.getSecret(AppDbStore.SECRET_VIEWER_HMAC).isPresent());
        assertEquals(1 + com.rapphim.warehouse.adult.AdultCreatorPersonas.all().size(), db.viewerAccounts.size());

        // Tao instance moi o thu muc rong (mo phong chuyen VPS moi chi co PostgreSQL)
        AdminProperties props2 = new AdminProperties("", dir2.resolve("custom-sources.json").toString(), Duration.ofSeconds(5), Duration.ofSeconds(5));
        ViewerAuthService svc2 = new ViewerAuthService(props2, mapper);
        ReflectionTestUtils.setField(svc2, "appDbStore", db);
        ReflectionTestUtils.invokeMethod(svc2, "initFromAppDb");

        // Token cu PHAI xac thuc duoc ngay tren instance moi
        assertEquals("user@example.com", svc2.me(reg.token()).email());
        // Dang nhap lai bang mat khau cu PHAI thanh cong va giu ca 2 phien hop le (da thiet bi)
        AuthResult login = svc2.login(new LoginInput("user@example.com", "MatKhau@123"), "127.0.0.1");
        assertEquals("user@example.com", svc2.me(login.token()).email());
        assertEquals("user@example.com", svc2.me(reg.token()).email());
    }

    @Test
    void adminSessionTokenKhongLechVaKhongLuuSecretVaoDocument(@TempDir Path dir1, @TempDir Path dir2) {
        ObjectMapper mapper = new ObjectMapper();
        InMemoryAppDbStore db = new InMemoryAppDbStore();

        AdminProperties props1 = new AdminProperties("", dir1.resolve("custom-sources.json").toString(), Duration.ofSeconds(5), Duration.ofSeconds(5));
        AdminAuthService svc1 = new AdminAuthService(props1, mapper);
        AdminPrincipal setup = svc1.setupInitialSuperadmin("bossadmin", "AdminPass@123", "Boss");
        assertNotNull(setup.sessionToken());

        // Nap RBAC/staff/secret -> DB
        ReflectionTestUtils.setField(svc1, "appDbStore", db);
        ReflectionTestUtils.invokeMethod(svc1, "initFromAppDb");
        assertTrue(db.getSecret(AppDbStore.SECRET_ADMIN_HMAC).isPresent());
        assertEquals(1, db.staffAccounts.size());

        // Dam bao app_document khong chua secret hay staff trung lap
        String metaJson = db.getDocumentJson("admin-rbac.json").orElse("");
        assertFalse(metaJson.isBlank());
        assertFalse(metaJson.contains(db.getSecret(AppDbStore.SECRET_ADMIN_HMAC).orElseThrow()));
        assertFalse(metaJson.contains("bossadmin"));

        // Tao instance moi o thu muc rong -> chi doc tu PostgreSQL
        AdminProperties props2 = new AdminProperties("", dir2.resolve("custom-sources.json").toString(), Duration.ofSeconds(5), Duration.ofSeconds(5));
        AdminAuthService svc2 = new AdminAuthService(props2, mapper);
        ReflectionTestUtils.setField(svc2, "appDbStore", db);
        ReflectionTestUtils.invokeMethod(svc2, "initFromAppDb");

        AdminPrincipal verified = svc2.verifyTokenOrSession("", setup.sessionToken(), "users", "view", "127.0.0.1");
        assertEquals("bossadmin", verified.actor());
        assertEquals("super_admin", verified.role());
    }

    @Test
    void loadOrImportJsonChiImportMotLan(@TempDir Path dir) throws Exception {
        InMemoryAppDbStore db = new InMemoryAppDbStore();
        Path file = dir.resolve("rooms-config.json");
        Files.writeString(file, "{\"maxMembers\":8}");

        Optional<String> first = db.loadOrImportJson("rooms-config.json", "config", file);
        assertEquals("{\"maxMembers\":8}", first.orElse(""));
        assertTrue(db.isImported("rooms-config.json"));

        // Sua file JSON tren dia -> DB da co du lieu nen KHONG ghi de lai tu dia
        Files.writeString(file, "{\"maxMembers\":99}");
        Optional<String> second = db.loadOrImportJson("rooms-config.json", "config", file);
        assertEquals("{\"maxMembers\":8}", second.orElse(""));
    }
}
