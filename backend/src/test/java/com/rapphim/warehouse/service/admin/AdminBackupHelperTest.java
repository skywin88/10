package com.rapphim.warehouse.service.admin;

import com.rapphim.warehouse.adult.config.AdultProperties;
import com.rapphim.warehouse.adult.settings.AdultSettingsService;
import com.rapphim.warehouse.service.storage.AppDbStore;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockMultipartFile;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Kiem thu AdminBackupHelper v2 (manifest SHA-256, Zip-Slip, media, scrubbing SMTP password)
 * va mac dinh mobile longPressMs=1000 tren AdultSettingsService.
 */
class AdminBackupHelperTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void exportAndRestoreV2PostgresWithManifestSha256AndMedia(@TempDir Path dir) throws Exception {
        Path avatarDir = dir.resolve("viewer-avatars");
        Files.createDirectories(avatarDir);
        Files.writeString(avatarDir.resolve("u1.txt"), "avatar-bytes", StandardCharsets.UTF_8);

        InMemoryAppDbStore fakeDb = new InMemoryAppDbStore(
                Map.of(
                        "app_secret", "[{\"secret_key\":\"viewer.hmac_secret_b64\",\"secret_value\":\"SECRET_DO_NOT_EXPORT\"}]",
                        "viewer_account", "[{\"id\":\"u1\",\"email\":\"a@b.com\"}]",
                        "app_document", "[{\"doc_key\":\"ops-state.json\",\"payload\":{\"smtp\":{\"password\":\"TOP_SECRET_SMTP\"}}}]"
                ),
                Map.of("adult_video", "[{\"id\":1,\"title\":\"demo\"}]")
        );

        ByteArrayOutputStream zipOut = new ByteArrayOutputStream();
        AdminBackupHelper.exportFullBackupZip(dir, fakeDb, true, false, zipOut, mapper);
        byte[] zipBytes = zipOut.toByteArray();

        // 1. Kiem tra manifest, khong xuat app_secret, va da xoa mat khau SMTP
        Map<String, byte[]> entries = unzip(zipBytes);
        assertTrue(entries.containsKey(AdminBackupHelper.MANIFEST_ENTRY));
        assertFalse(entries.containsKey("db/app/app_secret.json"));
        assertTrue(entries.containsKey("db/app/viewer_account.json"));
        assertTrue(entries.containsKey("db/adult/adult_video.json"));
        assertTrue(entries.containsKey("files/viewer-avatars/u1.txt"));

        String exportedDoc = new String(entries.get("db/app/app_document.json"), StandardCharsets.UTF_8);
        assertFalse(exportedDoc.contains("TOP_SECRET_SMTP"));

        JsonNode manifest = mapper.readTree(entries.get(AdminBackupHelper.MANIFEST_ENTRY));
        assertEquals(2, manifest.path("version").asInt());
        assertEquals("postgres", manifest.path("mode").asText());
        assertEquals(1, manifest.path("mediaFileCount").asInt());

        // 2. Khoi phuc sang DB moi, giu nguyen mat khau SMTP hien co
        Files.deleteIfExists(avatarDir.resolve("u1.txt"));
        InMemoryAppDbStore targetDb = new InMemoryAppDbStore(
                Map.of("app_document", "[{\"doc_key\":\"ops-state.json\",\"payload\":{\"smtp\":{\"password\":\"KEEP_ME\"}}}]"),
                Map.of("adult_video", "[]")
        );
        targetDb.docSeed = "{\"smtp\":{\"password\":\"KEEP_ME\"}}";

        MockMultipartFile upload = new MockMultipartFile("file", "backup.zip", "application/zip", zipBytes);
        var result = AdminBackupHelper.restoreFullBackupZip(dir, targetDb, upload, mapper);
        assertTrue(result.restoredFiles().contains("app.viewer_account"));
        assertTrue(result.restoredFiles().contains("public.adult_video"));
        assertTrue(Files.exists(avatarDir.resolve("u1.txt")));
        assertTrue(targetDb.lastRestoredApp.get("app_document").contains("KEEP_ME"));
    }

    @Test
    void restoreRejectsTamperedChecksumAndZipSlip(@TempDir Path dir) throws Exception {
        // Tampered SHA-256
        byte[] good = buildZip(Map.of(
                "db/app/viewer_account.json", "[]",
                "manifest.json", "{\"version\":2,\"sha256\":{\"db/app/viewer_account.json\":\"deadbeef\"}}"
        ));
        InMemoryAppDbStore fakeDb = new InMemoryAppDbStore(Map.of(), Map.of());
        assertThrows(IllegalArgumentException.class, () -> AdminBackupHelper.restoreFullBackupZip(
                dir, fakeDb, new MockMultipartFile("file", "bad.zip", "application/zip", good), mapper));

        // Zip-Slip path traversal
        byte[] slip = buildZip(Map.of("files/viewer-avatars/../../evil.txt", "boom"));
        assertThrows(IllegalArgumentException.class, () -> AdminBackupHelper.restoreFullBackupZip(
                dir, fakeDb, new MockMultipartFile("file", "slip.zip", "application/zip", slip), mapper));
    }

    @Test
    void adultSettingsDefaultLongPressMsIs500(@TempDir Path dir) {
        AdultSettingsService svc = new AdultSettingsService(
                dir.resolve("adult-settings.json"), mapper, AdultProperties.defaults());
        assertEquals(500, svc.getSettings().adultPreviewLongPressMs());
        assertEquals(80, svc.getSettings().adultPreviewHoverDelayMs());
    }

    private static Map<String, byte[]> unzip(byte[] zipBytes) throws Exception {
        Map<String, byte[]> out = new LinkedHashMap<>();
        try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                out.put(entry.getName(), zis.readAllBytes());
                zis.closeEntry();
            }
        }
        return out;
    }

    private static byte[] buildZip(Map<String, String> files) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(baos, StandardCharsets.UTF_8)) {
            for (var e : files.entrySet()) {
                zos.putNextEntry(new ZipEntry(e.getKey()));
                zos.write(e.getValue().getBytes(StandardCharsets.UTF_8));
                zos.closeEntry();
            }
        }
        return baos.toByteArray();
    }

    private static final class InMemoryAppDbStore extends AppDbStore {
        private final Map<String, String> appData;
        private final Map<String, String> adultData;
        Map<String, String> lastRestoredApp = Map.of();
        String docSeed = "";

        InMemoryAppDbStore(Map<String, String> appData, Map<String, String> adultData) {
            super(false, null, null);
            this.appData = appData;
            this.adultData = adultData;
        }

        @Override
        public boolean isEnabled() {
            return true;
        }

        @Override
        public List<String> listAppTables() {
            return APP_TABLES_ORDERED.stream().filter(appData::containsKey).toList();
        }

        @Override
        public List<String> listPublicAdultTables() {
            return adultData.keySet().stream().sorted().toList();
        }

        @Override
        public String exportTableAsJsonArray(String schema, String table) {
            return "app".equals(schema) ? appData.getOrDefault(table, "[]") : adultData.getOrDefault(table, "[]");
        }

        @Override
        public int exportTableAsJsonToStream(String schema, String table, java.io.OutputStream out) throws java.io.IOException {
            String json = exportTableAsJsonArray(schema, table);
            out.write(json.getBytes(StandardCharsets.UTF_8));
            out.flush();
            return new ObjectMapper().readTree(json).size();
        }

        @Override
        public java.util.Optional<String> getDocumentJson(String docKey) {
            return "ops-state.json".equals(docKey) && !docSeed.isBlank()
                    ? java.util.Optional.of(docSeed)
                    : java.util.Optional.empty();
        }

        @Override
        public void restoreTablesFromFilesInTransaction(Map<String, Path> appFiles, Map<String, Path> adultFiles) {
            Map<String, String> loaded = new LinkedHashMap<>();
            for (var e : appFiles.entrySet()) {
                try {
                    loaded.put(e.getKey(), Files.readString(e.getValue(), StandardCharsets.UTF_8));
                } catch (java.io.IOException ex) {
                    throw new IllegalStateException(ex);
                }
            }
            this.lastRestoredApp = loaded;
        }

        @Override
        public void restoreTablesInTransaction(Map<String, String> appTables, Map<String, String> adultTables) {
            this.lastRestoredApp = new LinkedHashMap<>(appTables);
        }
    }
}
