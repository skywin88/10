package com.rapphim.warehouse.service.admin;

import com.rapphim.warehouse.service.admin.AdminOpsModels.BackupRestoreResult;
import com.rapphim.warehouse.service.storage.AppDbStore;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * Tien ich xuat va khoi phuc ban sao luu ZIP an toan cho du lieu cau hinh trong {@code dataDir}.
 * Tuyet doi loai tru cac tep chua khoa/bi mat va chan Zip-Slip, zip bomb va JSON hong.
 */
public final class AdminBackupHelper {

    private AdminBackupHelper() {}

    public static final long MAX_ZIP_BYTES = 20L * 1024 * 1024;
    public static final long MAX_UNCOMPRESSED_BYTES = 40L * 1024 * 1024;
    public static final int MAX_ZIP_ENTRIES = 30;

    public static final long MAX_FULL_ZIP_BYTES = 250L * 1024 * 1024;
    public static final long MAX_FULL_UNCOMPRESSED_BYTES = 500L * 1024 * 1024;
    public static final int MAX_FULL_ZIP_ENTRIES = 5000;
    public static final String MANIFEST_ENTRY = "manifest.json";

    public static final Set<String> ALLOWED_MEDIA_DIRS = Set.of(
            "viewer-avatars",
            "viewer-backgrounds",
            "media",
            "watch-room-media"
    );

    public static final Set<String> PUBLIC_ADULT_EXTRA_TABLES = Set.of(
            "moderation_review",
            "takedown_request",
            "contributor_ledger",
            "uploader_application",
            "blocked_hash",
            "banned_term",
            "social_friendship",
            "social_block",
            "social_notification",
            "social_dm_message",
            "community_message_adult",
            "contributor_score"
    );

    public static final Set<String> BACKUP_WHITELIST = Set.of(
            "custom-sources.json",
            "admin-state.json",
            "studio-state.json",
            "cms-movies.json",
            "streaming-infra.json",
            "hls-rules.json",
            "rooms-config.json",
            "community-state.json",
            "movie-views.json",
            "analytics-state.json",
            "monetization-state.json",
            "ops-state.json",
            "admin-users.json",
            "media-index.json"
    );

    public static List<String> listAvailableBackupFiles(Path dataDir) {
        if (dataDir == null || !Files.isDirectory(dataDir)) {
            return List.of();
        }
        return BACKUP_WHITELIST.stream()
                .sorted()
                .filter(name -> Files.isRegularFile(dataDir.resolve(name)))
                .toList();
    }

    public static int countBackupMediaFiles(Path dataDir) {
        if (dataDir == null || !Files.isDirectory(dataDir)) {
            return 0;
        }
        int total = 0;
        for (String sub : ALLOWED_MEDIA_DIRS) {
            Path dir = dataDir.resolve(sub);
            if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) continue;
            try (Stream<Path> walk = Files.walk(dir)) {
                total += (int) walk.filter(p -> Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS)).count();
            } catch (IOException ignored) {}
        }
        return total;
    }

    /**
     * Xuat ban sao luu day du v2 (PostgreSQL app + adult + manifest SHA-256 + tuy chon media/secrets).
     * Neu PostgreSQL chua bat thi tu dong quay ve export flat JSON cu kem manifest.
     */
    public static void exportFullBackupZip(Path dataDir,
                                           AppDbStore appDbStore,
                                           boolean includeMedia,
                                           boolean includeSecrets,
                                           OutputStream out,
                                           ObjectMapper mapper) throws IOException {
        if (out == null) {
            throw new IllegalArgumentException("Thiếu luồng xuất bản sao lưu.");
        }
        boolean pgEnabled = appDbStore != null && appDbStore.isEnabled();
        if (!pgEnabled && !includeMedia) {
            exportBackupZip(dataDir, out, mapper);
            return;
        }

        Map<String, String> shaByEntry = new LinkedHashMap<>();
        Map<String, Integer> tableCounts = new LinkedHashMap<>();
        int mediaCount = 0;

        try (ZipOutputStream zos = new ZipOutputStream(out, StandardCharsets.UTF_8)) {
            if (pgEnabled) {
                Path exportTmp = createStagingDir(dataDir);
                try {
                    for (String table : appDbStore.listAppTables()) {
                        if ("app_secret".equals(table) && !includeSecrets) {
                            continue;
                        }
                        String entryName = "db/app/" + table + ".json";
                        if ("app_document".equals(table)) {
                            String json = scrubOpsSmtpPasswordInAppDocument(
                                    appDbStore.exportTableAsJsonArray("app", table), mapper);
                            byte[] payload = json.getBytes(StandardCharsets.UTF_8);
                            writeZipEntryHashed(zos, entryName, payload, shaByEntry);
                            tableCounts.put("app." + table, countJsonArraySize(payload, mapper));
                        } else {
                            Path tmp = exportTmp.resolve("app-" + table + ".json");
                            int rows;
                            try (OutputStream fos = Files.newOutputStream(tmp)) {
                                rows = appDbStore.exportTableAsJsonToStream("app", table, fos);
                            }
                            writeZipFileHashed(zos, entryName, tmp, shaByEntry);
                            tableCounts.put("app." + table, rows);
                            Files.deleteIfExists(tmp);
                        }
                    }
                    for (String table : appDbStore.listPublicAdultTables()) {
                        String entryName = "db/adult/" + table + ".json";
                        Path tmp = exportTmp.resolve("adult-" + table + ".json");
                        int rows;
                        try (OutputStream fos = Files.newOutputStream(tmp)) {
                            rows = appDbStore.exportTableAsJsonToStream("public", table, fos);
                        }
                        writeZipFileHashed(zos, entryName, tmp, shaByEntry);
                        tableCounts.put("public." + table, rows);
                        Files.deleteIfExists(tmp);
                    }
                } finally {
                    deleteDirQuietly(exportTmp);
                }
            } else {
                Path root = dataDir.toAbsolutePath().normalize();
                for (String name : listAvailableBackupFiles(dataDir)) {
                    Path file = root.resolve(name).normalize();
                    if (!file.startsWith(root)) continue;
                    byte[] payload = readExportBytes(name, file, mapper);
                    writeZipEntryHashed(zos, name, payload, shaByEntry);
                }
            }

            if (includeMedia && dataDir != null && Files.isDirectory(dataDir)) {
                Path root = dataDir.toAbsolutePath().normalize();
                for (String sub : ALLOWED_MEDIA_DIRS) {
                    Path dir = root.resolve(sub).normalize();
                    if (!dir.startsWith(root) || !Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) {
                        continue;
                    }
                    try (Stream<Path> walk = Files.walk(dir)) {
                        List<Path> files = walk
                                .filter(p -> Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS))
                                .sorted()
                                .toList();
                        for (Path file : files) {
                            String rel = root.relativize(file.toAbsolutePath().normalize()).toString().replace('\\', '/');
                            if (!isSafeRelativeEntry("files/" + rel)) continue;
                            writeZipFileHashed(zos, "files/" + rel, file, shaByEntry);
                            mediaCount++;
                        }
                    }
                }
            }

            Map<String, Object> manifest = new LinkedHashMap<>();
            manifest.put("version", 2);
            manifest.put("mode", pgEnabled ? "postgres" : "json");
            manifest.put("createdAt", Instant.now().toString());
            manifest.put("includeMedia", includeMedia);
            manifest.put("includeSecrets", includeSecrets);
            manifest.put("mediaFileCount", mediaCount);
            manifest.put("tableCounts", tableCounts);
            manifest.put("sha256", shaByEntry);

            byte[] manifestBytes = mapper.writerWithDefaultPrettyPrinter().writeValueAsBytes(manifest);
            zos.putNextEntry(new ZipEntry(MANIFEST_ENTRY));
            zos.write(manifestBytes);
            zos.closeEntry();
            zos.finish();
            zos.flush();
        }
    }

    /**
     * Khoi phuc ca ban sao luu v2 (PostgreSQL + manifest SHA-256 + media) lan v1 (flat JSON cu).
     * Toan bo bang PostgreSQL duoc nap trong 1 transaction (loi la rollback sach se).
     */
    public static BackupRestoreResult restoreFullBackupZip(Path dataDir,
                                                         AppDbStore appDbStore,
                                                         MultipartFile file,
                                                         ObjectMapper mapper) throws IOException {
        if (file == null || file.isEmpty()) {
            throw new IllegalArgumentException("Chưa chọn tệp sao lưu ZIP để khôi phục.");
        }
        if (file.getSize() > MAX_FULL_ZIP_BYTES) {
            throw new IllegalArgumentException("Tệp sao lưu ZIP vượt quá giới hạn tối đa 250MB.");
        }

        Path stagingDir = createStagingDir(dataDir);
        Map<String, Path> stagedPaths = new LinkedHashMap<>();
        Map<String, String> entryChecksums = new LinkedHashMap<>();
        List<String> skippedNames = new ArrayList<>();
        long totalUncompressed = 0L;
        int entryCount = 0;
        boolean hasV2Content = false;

        try {
            try (ZipInputStream zis = new ZipInputStream(file.getInputStream(), StandardCharsets.UTF_8)) {
                ZipEntry entry;
                byte[] buf = new byte[8192];
                while ((entry = zis.getNextEntry()) != null) {
                    if (entry.isDirectory()) {
                        zis.closeEntry();
                        continue;
                    }
                    entryCount++;
                    if (entryCount > MAX_FULL_ZIP_ENTRIES) {
                        throw new IllegalArgumentException("Bản sao lưu vượt quá giới hạn tối đa " + MAX_FULL_ZIP_ENTRIES + " tệp.");
                    }
                    String rawName = entry.getName();
                    if (!isSafeRelativeEntry(rawName)) {
                        throw new IllegalArgumentException("Đường dẫn tệp không hợp lệ trong ZIP: " + rawName);
                    }
                    if (stagedPaths.containsKey(rawName)) {
                        throw new IllegalArgumentException("Phát hiện tệp trùng lặp trong ZIP: " + rawName);
                    }
                    if (MANIFEST_ENTRY.equals(rawName) || rawName.startsWith("db/app/") || rawName.startsWith("db/adult/") || rawName.startsWith("files/")) {
                        hasV2Content = true;
                    }
                    // Giai nen thang ra thu muc tam gioi han dung luong de giam ap luc heap RAM
                    Path stagedFile = stagingDir.resolve("e-" + entryCount);
                    MessageDigest md = newSha256Digest();
                    try (OutputStream fos = Files.newOutputStream(stagedFile)) {
                        int read;
                        while ((read = zis.read(buf)) != -1) {
                            totalUncompressed += read;
                            if (totalUncompressed > MAX_FULL_UNCOMPRESSED_BYTES) {
                                throw new IllegalArgumentException("Dung lượng giải nén vượt quá giới hạn 500MB.");
                            }
                            md.update(buf, 0, read);
                            fos.write(buf, 0, read);
                        }
                    }
                    zis.closeEntry();
                    stagedPaths.put(rawName, stagedFile);
                    entryChecksums.put(rawName, HexFormat.of().formatHex(md.digest()));
                }
            }

            if (!hasV2Content) {
                stagedPaths.clear();
                entryChecksums.clear();
                deleteDirQuietly(stagingDir);
                return restoreBackupZip(dataDir, file, mapper);
            }

            verifyManifestChecksumsIfPresent(stagedPaths.get(MANIFEST_ENTRY), entryChecksums, mapper);
            entryChecksums.clear();

            boolean pgEnabled = appDbStore != null && appDbStore.isEnabled();
            Set<String> livePublicTables = pgEnabled
                    ? new HashSet<>(appDbStore.listPublicAdultTables())
                    : Set.of();
            Map<String, Path> appTableFiles = new LinkedHashMap<>();
            Map<String, Path> adultTableFiles = new LinkedHashMap<>();
            Map<String, Path> mediaFiles = new LinkedHashMap<>();
            Map<String, Path> legacyJson = new LinkedHashMap<>();
            List<String> restoredNames = new ArrayList<>();

            for (Map.Entry<String, Path> item : stagedPaths.entrySet()) {
                String name = item.getKey();
                Path stagedFile = item.getValue();
                if (MANIFEST_ENTRY.equals(name)) continue;

                if (name.startsWith("db/app/") && name.endsWith(".json")) {
                    String table = name.substring("db/app/".length(), name.length() - ".json".length());
                    if (!AppDbStore.APP_TABLES_ORDERED.contains(table)) {
                        skippedNames.add(name);
                        continue;
                    }
                    validateJsonFile(name, stagedFile, mapper);
                    appTableFiles.put(table, stagedFile);
                } else if (name.startsWith("db/adult/") && name.endsWith(".json")) {
                    String table = name.substring("db/adult/".length(), name.length() - ".json".length());
                    if (!isAllowedPublicBackupTable(table, livePublicTables)) {
                        skippedNames.add(name);
                        continue;
                    }
                    validateJsonFile(name, stagedFile, mapper);
                    adultTableFiles.put(table, stagedFile);
                } else if (name.startsWith("files/")) {
                    String rel = name.substring("files/".length());
                    int slash = rel.indexOf('/');
                    String topDir = slash > 0 ? rel.substring(0, slash) : "";
                    if (!ALLOWED_MEDIA_DIRS.contains(topDir)) {
                        skippedNames.add(name);
                        continue;
                    }
                    mediaFiles.put(rel, stagedFile);
                } else if (BACKUP_WHITELIST.contains(name)) {
                    validateJsonFile(name, stagedFile, mapper);
                    legacyJson.put(name, stagedFile);
                } else {
                    skippedNames.add(name);
                }
            }
            stagedPaths.clear();

            if (appTableFiles.isEmpty() && adultTableFiles.isEmpty() && mediaFiles.isEmpty() && legacyJson.isEmpty()) {
                throw new IllegalArgumentException("Tệp ZIP không chứa dữ liệu hoặc tệp cấu hình hợp lệ nào.");
            }

            if ((!appTableFiles.isEmpty() || !adultTableFiles.isEmpty()) && !pgEnabled) {
                throw new IllegalStateException("Bản sao lưu PostgreSQL yêu cầu máy chủ đang bật PostgreSQL để khôi phục.");
            }

            if (pgEnabled && appTableFiles.containsKey("app_document")) {
                Path docFile = appTableFiles.get("app_document");
                String restoredDoc = preserveExistingOpsSmtpPassword(
                        Files.readString(docFile, StandardCharsets.UTF_8), appDbStore, mapper);
                Files.writeString(docFile, restoredDoc, StandardCharsets.UTF_8);
            }

            int restoredTableCount = appTableFiles.size() + adultTableFiles.size();
            if (pgEnabled && restoredTableCount > 0) {
                appDbStore.restoreTablesFromFilesInTransaction(appTableFiles, adultTableFiles);
                appTableFiles.keySet().forEach(t -> restoredNames.add("app." + t));
                adultTableFiles.keySet().forEach(t -> restoredNames.add("public." + t));
            }
            appTableFiles.clear();
            adultTableFiles.clear();

            Path root = dataDir.toAbsolutePath().normalize();
            Files.createDirectories(root);
            Path realRoot = root.toRealPath();

            for (Map.Entry<String, Path> item : legacyJson.entrySet()) {
                Path target = root.resolve(item.getKey()).normalize();
                if (!target.startsWith(root)) continue;
                writeAtomicallyFromFile(root, target, item.getValue());
                restoredNames.add(item.getKey());
            }

            int restoredMedia = 0;
            for (Map.Entry<String, Path> item : mediaFiles.entrySet()) {
                Path target = root.resolve(item.getKey()).normalize();
                if (!target.startsWith(root)) continue;
                Path parent = target.getParent();
                Files.createDirectories(parent);
                // Chan symlink ben trong thu muc data/ tro ra ngoai root khi khoi phuc media
                if (!parent.toRealPath().startsWith(realRoot)) {
                    throw new IllegalArgumentException("Phát hiện symlink ngoài thư mục dữ liệu: " + item.getKey());
                }
                writeAtomicallyFromFile(parent, target, item.getValue());
                restoredMedia++;
            }
            if (restoredMedia > 0) {
                restoredNames.add("media:" + restoredMedia + "_files");
            }

            return new BackupRestoreResult(
                    List.copyOf(restoredNames),
                    List.copyOf(skippedNames),
                    restoredNames.size(),
                    totalUncompressed,
                    Instant.now().toString(),
                    "Đã khôi phục " + restoredTableCount + " bảng PostgreSQL"
                            + (restoredMedia > 0 ? " và " + restoredMedia + " tệp media." : ".")
            );
        } finally {
            deleteDirQuietly(stagingDir);
        }
    }

    public static void exportBackupZip(Path dataDir, OutputStream out, ObjectMapper mapper) throws IOException {
        if (out == null) {
            throw new IllegalArgumentException("Thiếu luồng xuất bản sao lưu.");
        }
        List<String> files = listAvailableBackupFiles(dataDir);
        try (ZipOutputStream zos = new ZipOutputStream(out, StandardCharsets.UTF_8)) {
            for (String name : files) {
                Path file = dataDir.resolve(name).normalize();
                if (!file.startsWith(dataDir.toAbsolutePath().normalize()) && !file.startsWith(dataDir.normalize())) {
                    continue;
                }
                byte[] payload = readExportBytes(name, file, mapper);
                zos.putNextEntry(new ZipEntry(name));
                zos.write(payload);
                zos.closeEntry();
            }
            zos.finish();
            zos.flush();
        }
    }

    public static BackupRestoreResult restoreBackupZip(Path dataDir,
                                                     MultipartFile file,
                                                     ObjectMapper mapper) throws IOException {
        if (file == null || file.isEmpty()) {
            throw new IllegalArgumentException("Chưa chọn tệp sao lưu ZIP để khôi phục.");
        }
        if (file.getSize() > MAX_ZIP_BYTES) {
            throw new IllegalArgumentException("Tệp sao lưu ZIP vượt quá giới hạn tối đa 20MB.");
        }

        Path root = dataDir.toAbsolutePath().normalize();
        Map<String, byte[]> staged = new LinkedHashMap<>();
        List<String> skippedNames = new ArrayList<>();
        long totalUncompressed = 0L;
        int entryCount = 0;

        try (ZipInputStream zis = new ZipInputStream(file.getInputStream(), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            byte[] buf = new byte[8192];
            while ((entry = zis.getNextEntry()) != null) {
                if (entry.isDirectory()) {
                    zis.closeEntry();
                    continue;
                }
                entryCount++;
                if (entryCount > MAX_ZIP_ENTRIES) {
                    throw new IllegalArgumentException("Bản sao lưu vượt quá giới hạn tối đa 30 tệp.");
                }

                String rawName = entry.getName();
                if (rawName == null || rawName.isBlank()
                        || rawName.contains("..") || rawName.contains("/") || rawName.contains("\\")) {
                    throw new IllegalArgumentException("Đường dẫn tệp không hợp lệ trong ZIP: " + rawName);
                }

                Path resolved = root.resolve(rawName).normalize();
                if (!resolved.startsWith(root)) {
                    throw new IllegalArgumentException("Phát hiện đường dẫn Zip-Slip không hợp lệ: " + rawName);
                }
                if (!rawName.endsWith(".json") || !BACKUP_WHITELIST.contains(rawName)) {
                    skippedNames.add(rawName);
                    zis.closeEntry();
                    continue;
                }

                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                int read;
                while ((read = zis.read(buf)) != -1) {
                    totalUncompressed += read;
                    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
                        throw new IllegalArgumentException("Dung lượng giải nén vượt quá giới hạn 40MB.");
                    }
                    baos.write(buf, 0, read);
                }
                zis.closeEntry();

                byte[] bytes = baos.toByteArray();
                validateJson(rawName, bytes, mapper);
                staged.put(rawName, bytes);
            }
        }

        if (staged.isEmpty()) {
            throw new IllegalArgumentException("Tệp ZIP không chứa tệp cấu hình hợp lệ nào.");
        }

        Files.createDirectories(root);
        List<String> restoredNames = new ArrayList<>(staged.size());
        for (Map.Entry<String, byte[]> item : staged.entrySet()) {
            Path target = root.resolve(item.getKey()).normalize();
            if (!target.startsWith(root)) {
                throw new IllegalArgumentException("Đường dẫn đích không hợp lệ.");
            }
            Path temp = Files.createTempFile(root, ".restore-", ".tmp");
            try {
                Files.write(temp, item.getValue());
                moveAtomically(temp, target);
                restoredNames.add(item.getKey());
            } finally {
                Files.deleteIfExists(temp);
            }
        }
        return new BackupRestoreResult(
                List.copyOf(restoredNames), List.copyOf(skippedNames), restoredNames.size(),
                totalUncompressed, Instant.now().toString(),
                "Đã khôi phục " + restoredNames.size() + " tệp cấu hình.");
    }

    private static byte[] readExportBytes(String name, Path file, ObjectMapper mapper) throws IOException {
        byte[] raw = Files.readAllBytes(file);
        if (!"ops-state.json".equals(name) || mapper == null) {
            return raw;
        }
        try {
            JsonNode tree = mapper.readTree(raw);
            if (tree instanceof ObjectNode root && root.get("smtp") instanceof ObjectNode smtpNode) {
                // Khong bao gio xuat mat khau SMTP vao file ZIP sao luu
                smtpNode.put("password", "");
                return mapper.writerWithDefaultPrettyPrinter().writeValueAsBytes(root);
            }
        } catch (RuntimeException ignored) {}
        return raw;
    }

    private static void validateJson(String name, byte[] bytes, ObjectMapper mapper) {
        if (bytes == null || bytes.length == 0) {
            throw new IllegalArgumentException("Tệp JSON rỗng trong bản sao lưu: " + name);
        }
        try {
            mapper.readTree(bytes);
        } catch (RuntimeException ex) {
            throw new IllegalArgumentException("Tệp JSON không hợp lệ trong bản sao lưu (" + name + ").");
        }
    }

    private static void validateJsonFile(String name, Path file, ObjectMapper mapper) throws IOException {
        if (file == null || !Files.isRegularFile(file) || Files.size(file) == 0L) {
            throw new IllegalArgumentException("Tệp JSON rỗng trong bản sao lưu: " + name);
        }
        try (InputStream in = Files.newInputStream(file)) {
            mapper.readTree(in);
        } catch (RuntimeException ex) {
            throw new IllegalArgumentException("Tệp JSON không hợp lệ trong bản sao lưu (" + name + ").");
        }
    }

    private static void validateJsonString(String name, String json, ObjectMapper mapper) {
        if (json == null || json.isBlank()) {
            throw new IllegalArgumentException("Tệp JSON rỗng trong bản sao lưu: " + name);
        }
        try {
            mapper.readTree(json);
        } catch (RuntimeException ex) {
            throw new IllegalArgumentException("Tệp JSON không hợp lệ trong bản sao lưu (" + name + ").");
        }
    }

    private static boolean isAllowedPublicBackupTable(String table, Set<String> livePublicTables) {
        if (table == null || table.isBlank() || table.startsWith("flyway_") || table.startsWith("pg_")) {
            return false;
        }
        return table.startsWith("adult_")
                || PUBLIC_ADULT_EXTRA_TABLES.contains(table)
                || livePublicTables.contains(table);
    }

    private static void moveAtomically(Path src, Path dst) throws IOException {
        try {
            Files.move(src, dst, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException ex) {
            Files.move(src, dst, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static void writeAtomicallyFromFile(Path parentDir, Path target, Path source) throws IOException {
        Path temp = Files.createTempFile(parentDir, ".restore-", ".tmp");
        try {
            try (InputStream in = Files.newInputStream(source)) {
                Files.copy(in, temp, StandardCopyOption.REPLACE_EXISTING);
            }
            moveAtomically(temp, target);
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    private static Path createStagingDir(Path dataDir) throws IOException {
        if (dataDir != null) {
            Path tmpRoot = dataDir.toAbsolutePath().normalize().resolve("tmp");
            Files.createDirectories(tmpRoot);
            return Files.createTempDirectory(tmpRoot, "restore-");
        }
        return Files.createTempDirectory("rapphim-restore-");
    }

    private static void deleteDirQuietly(Path dir) {
        if (dir == null || !Files.exists(dir)) return;
        try (Stream<Path> walk = Files.walk(dir)) {
            walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {}
            });
        } catch (IOException ignored) {}
    }

    private static boolean isSafeRelativeEntry(String rawName) {
        if (rawName == null || rawName.isBlank()) return false;
        if (rawName.startsWith("/") || rawName.startsWith("\\") || rawName.contains("\\") || rawName.indexOf('\0') >= 0) {
            return false;
        }
        for (String segment : rawName.split("/")) {
            if ("..".equals(segment) || ".".equals(segment)) {
                return false;
            }
        }
        return true;
    }

    private static void writeZipFileHashed(ZipOutputStream zos,
                                           String entryName,
                                           Path file,
                                           Map<String, String> shaByEntry) throws IOException {
        MessageDigest md = newSha256Digest();
        zos.putNextEntry(new ZipEntry(entryName));
        byte[] buf = new byte[16_384];
        try (InputStream in = Files.newInputStream(file)) {
            int read;
            while ((read = in.read(buf)) != -1) {
                md.update(buf, 0, read);
                zos.write(buf, 0, read);
            }
        }
        zos.closeEntry();
        shaByEntry.put(entryName, HexFormat.of().formatHex(md.digest()));
    }

    private static void writeZipEntryHashed(ZipOutputStream zos,
                                            String entryName,
                                            byte[] payload,
                                            Map<String, String> shaByEntry) throws IOException {
        zos.putNextEntry(new ZipEntry(entryName));
        zos.write(payload);
        zos.closeEntry();
        shaByEntry.put(entryName, sha256Hex(payload));
    }

    private static void verifyManifestChecksumsIfPresent(Path manifestFile,
                                                         Map<String, String> entryChecksums,
                                                         ObjectMapper mapper) throws IOException {
        if (manifestFile == null || !Files.isRegularFile(manifestFile)) {
            return;
        }
        JsonNode manifest;
        try {
            manifest = mapper.readTree(Files.readAllBytes(manifestFile));
        } catch (RuntimeException ex) {
            throw new IllegalArgumentException("manifest.json trong bản sao lưu không hợp lệ.");
        }
        JsonNode shaNode = manifest.get("sha256");
        if (!(shaNode instanceof ObjectNode shaObj)) {
            return;
        }
        Set<String> verifiedEntries = new HashSet<>();
        for (Map.Entry<String, JsonNode> field : shaObj.properties()) {
            String entryName = field.getKey();
            String expected = field.getValue().asText("");
            if (expected.isBlank()) {
                throw new IllegalArgumentException("Mã kiểm tra SHA-256 bị rỗng cho tệp: " + entryName);
            }
            String actual = entryChecksums.get(entryName);
            if (actual == null) {
                throw new IllegalArgumentException("Bản sao lưu bị thiếu tệp theo manifest: " + entryName);
            }
            if (!expected.equalsIgnoreCase(actual)) {
                throw new IllegalArgumentException("Mã kiểm tra SHA-256 không khớp cho tệp: " + entryName);
            }
            verifiedEntries.add(entryName);
        }
        for (String entryName : entryChecksums.keySet()) {
            if (!MANIFEST_ENTRY.equals(entryName) && !verifiedEntries.contains(entryName)) {
                throw new IllegalArgumentException("Bản sao lưu chứa tệp không có trong manifest: " + entryName);
            }
        }
    }

    private static String scrubOpsSmtpPasswordInAppDocument(String appDocArrayJson, ObjectMapper mapper) {
        if (mapper == null || appDocArrayJson == null || appDocArrayJson.isBlank()) {
            return appDocArrayJson;
        }
        try {
            JsonNode tree = mapper.readTree(appDocArrayJson);
            if (!(tree instanceof ArrayNode arr)) return appDocArrayJson;
            boolean changed = false;
            for (JsonNode item : arr) {
                if (item instanceof ObjectNode row && "ops-state.json".equals(row.path("doc_key").asText(""))) {
                    JsonNode payload = row.get("payload");
                    if (payload instanceof ObjectNode pObj && pObj.get("smtp") instanceof ObjectNode smtp) {
                        smtp.put("password", "");
                        changed = true;
                    }
                }
            }
            return changed ? mapper.writeValueAsString(arr) : appDocArrayJson;
        } catch (RuntimeException ex) {
            return appDocArrayJson;
        }
    }

    private static String preserveExistingOpsSmtpPassword(String restoredAppDocJson,
                                                            AppDbStore appDbStore,
                                                            ObjectMapper mapper) {
        String existingOps = appDbStore.getDocumentJson("ops-state.json").orElse("");
        if (existingOps.isBlank()) return restoredAppDocJson;
        String existingPass;
        try {
            existingPass = mapper.readTree(existingOps).path("smtp").path("password").asText("");
        } catch (RuntimeException ex) {
            return restoredAppDocJson;
        }
        if (existingPass.isBlank()) return restoredAppDocJson;

        try {
            JsonNode tree = mapper.readTree(restoredAppDocJson);
            if (!(tree instanceof ArrayNode arr)) return restoredAppDocJson;
            for (JsonNode item : arr) {
                if (item instanceof ObjectNode row && "ops-state.json".equals(row.path("doc_key").asText(""))) {
                    JsonNode payload = row.get("payload");
                    if (payload instanceof ObjectNode pObj && pObj.get("smtp") instanceof ObjectNode smtp) {
                        String incomingPass = smtp.path("password").asText("");
                        if (incomingPass.isBlank()) {
                            smtp.put("password", existingPass);
                            return mapper.writeValueAsString(arr);
                        }
                    }
                }
            }
        } catch (RuntimeException ignored) {}
        return restoredAppDocJson;
    }

    private static int countJsonArraySize(byte[] jsonBytes, ObjectMapper mapper) {
        if (mapper == null || jsonBytes == null || jsonBytes.length == 0) return 0;
        try {
            JsonNode node = mapper.readTree(jsonBytes);
            return node.isArray() ? node.size() : 0;
        } catch (RuntimeException ex) {
            return 0;
        }
    }

    private static MessageDigest newSha256Digest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 khong kha dung.", ex);
        }
    }

    static String sha256Hex(byte[] data) {
        return HexFormat.of().formatHex(newSha256Digest().digest(data == null ? new byte[0] : data));
    }
}
