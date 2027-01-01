package com.rapphim.warehouse.service.admin;

import com.rapphim.warehouse.common.AtomicFiles;
import com.rapphim.warehouse.config.AdminProperties;
import com.rapphim.warehouse.service.admin.ViewerPermissionsModels.TierPermissions;
import com.rapphim.warehouse.service.admin.ViewerPermissionsModels.ViewerPermissionsMatrix;
import com.rapphim.warehouse.service.storage.AppDbStore;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * Luu tru va phan giai ma tran quyen nguoi xem 4 cot doc lap (Khach | Thuong | VIP | MOD)
 * tai {@code data/viewer-permissions.json}.
 */
@Service
public class ViewerPermissionsService {

    private static final Logger log = LoggerFactory.getLogger(ViewerPermissionsService.class);
    public static final String FILE_NAME = "viewer-permissions.json";

    private final Path storageFile;
    private final ObjectMapper mapper;
    private volatile ViewerPermissionsMatrix matrix;

    @Autowired(required = false)
    private AppDbStore appDbStore;

    @Autowired
    public ViewerPermissionsService(AdminProperties adminProperties, ObjectMapper mapper) {
        this(resolveStorageFile(adminProperties), mapper);
    }

    public ViewerPermissionsService(Path storageFile, ObjectMapper mapper) {
        this.storageFile = storageFile.toAbsolutePath();
        this.mapper = mapper;
        this.matrix = loadOrDefault();
    }

    private static Path resolveStorageFile(AdminProperties props) {
        String sourcesFile = props != null ? props.sourcesFile() : "data/custom-sources.json";
        Path parent = Path.of(sourcesFile).toAbsolutePath().getParent();
        Path dataDir = parent != null ? parent : Path.of("data").toAbsolutePath();
        return dataDir.resolve(FILE_NAME);
    }

    @PostConstruct
    synchronized void initFromAppDb() {
        if (appDbStore == null || !appDbStore.isEnabled()) return;
        appDbStore.loadOrImportJson(FILE_NAME, "auth", storageFile).ifPresent(json -> {
            try {
                ViewerPermissionsMatrix loaded = mapper.readValue(json, ViewerPermissionsMatrix.class);
                if (loaded != null) this.matrix = loaded.sanitize();
            } catch (RuntimeException ex) {
                log.warn("[viewer-permissions] Loi doc JSON tu PostgreSQL: {}", ex.getMessage());
            }
        });
    }

    public ViewerPermissionsMatrix getMatrix() {
        return matrix;
    }

    public synchronized ViewerPermissionsMatrix updateMatrix(ViewerPermissionsMatrix input) {
        ViewerPermissionsMatrix sanitized = input != null ? input.sanitize() : ViewerPermissionsMatrix.defaults();
        String json = mapper.writerWithDefaultPrettyPrinter().writeValueAsString(sanitized);
        if (appDbStore != null && appDbStore.isEnabled()) {
            appDbStore.putDocumentJson(FILE_NAME, "auth", json);
            this.matrix = sanitized;
            return sanitized;
        }
        try {
            AtomicFiles.writeString(storageFile, json);
            this.matrix = sanitized;
            return sanitized;
        } catch (IOException ex) {
            throw new IllegalStateException("Không lưu được ma trận quyền người xem xuống ổ đĩa.", ex);
        }
    }

    public TierPermissions resolve(boolean isMod, boolean isVip) {
        return matrix.forTier(isMod, isVip);
    }

    public TierPermissions resolveGuest() {
        return matrix.forGuest();
    }

    private ViewerPermissionsMatrix loadOrDefault() {
        if (!Files.exists(storageFile)) {
            return ViewerPermissionsMatrix.defaults();
        }
        try {
            ViewerPermissionsMatrix loaded = mapper.readValue(storageFile.toFile(), ViewerPermissionsMatrix.class);
            return loaded != null ? loaded.sanitize() : ViewerPermissionsMatrix.defaults();
        } catch (RuntimeException ex) {
            log.warn("[viewer-permissions] Tep {} bi loi ({}), dung cau hinh mac dinh.",
                    storageFile.getFileName(), ex.getClass().getSimpleName());
            return ViewerPermissionsMatrix.defaults();
        }
    }
}
