package com.rapphim.warehouse.service.bot;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.rapphim.warehouse.common.AtomicFiles;
import com.rapphim.warehouse.config.AdminProperties;
import com.rapphim.warehouse.service.SettingsService;
import com.rapphim.warehouse.service.admin.AdminUsersService;
import com.rapphim.warehouse.service.admin.ViewerPermissionsModels.TierPermissions;
import com.rapphim.warehouse.service.admin.ViewerPermissionsModels.ViewerPermissionsMatrix;
import com.rapphim.warehouse.service.admin.ViewerPermissionsService;
import com.rapphim.warehouse.service.storage.AppDbStore;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Quan ly lich su hoi thoai tro ly AI rieng theo tung tai khoan, gioi han han muc ngay
 * (thuong: 30, VIP: 80), tu dong xoa tin nhan qua 48 gio va goi Gemini Interactions API.
 */
@Service
public class BotHistoryService {

    private static final Logger log = LoggerFactory.getLogger(BotHistoryService.class);

    public static final int TTL_HOURS = 48;
    public static final int MAX_MESSAGES_PER_USER = 25;
    public static final int DAILY_LIMIT_FREE = 30;
    public static final int DAILY_LIMIT_VIP = 80;
    public static final int MAX_USER_MESSAGE_LEN = 1000;
    public static final int MAX_MOVIE_CONTEXT_ITEMS = 10;
    public static final String DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
    public static final String ERROR_KEY_MISSING = "BOT_KEY_MISSING";
    public static final String ERROR_UPSTREAM = "BOT_UPSTREAM_ERROR";
    public static final String ERROR_QUOTA_EXCEEDED = "BOT_QUOTA_EXCEEDED";
    public static final String SCOPE_MAIN = "main";
    public static final String SCOPE_ADULT = "adult";

    private static final ZoneId QUOTA_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final Duration UPSTREAM_TIMEOUT = Duration.ofSeconds(30);
    private static final int MAX_ERROR_SUMMARY_LEN = 160;
    private static final String GEMINI_API_BASE =
            "https://generativelanguage.googleapis.com/v1beta/models/";
    private static final int MAX_WATCHED_MOVIES_IN_PROMPT = 6;
    private static final int MAX_RECENT_HISTORY_IN_PROMPT = 10;
    private static final int MAX_SAVED_MOVIES = 8;
    private static final int MAX_SAVED_CHIPS = 8;
    private static final int MAX_CHIP_LEN = 80;
    private static final int MAX_SOURCE_QUERY_LEN = 200;
    private static final int MAX_ERROR_CODE_LEN = 64;
    private static final List<String> ALLOWED_MOVIE_KEYS = List.of(
            "slug", "name", "originName", "posterUrl", "year", "quality", "rating",
            "provider", "href", "reason", "lang", "episodeCurrent", "genres",
            "durationSec", "views", "likes", "category", "videoType"
    );

    private static final String SAFE_SYSTEM_PROMPT =
            "Ban la @vuaphimbot - tro ly AI cute, than thien va chu dao nhat the gioi cua trang web VuaPhim. "
                    + "Tra loi bang tieng Viet co dau, ngan gon, de thuong, nhiet tinh va dung trong tam. "
                    + "Ban ho tro 2 viec chinh: "
                    + "(1) Goi y phim: CHI duoc de xuat phim co trong danh sach cong khai duoc cung cap trong ngu canh; TUYET DOI KHONG bia phim hay slug khong co that. "
                    + "Neu phu hop, hay neu ro ten phim va ly do chon tu metadata duoc cap (nam, chat luong, diem, ngon ngu, trang thai tap). "
                    + "(2) Huong dan su dung website VuaPhim chinh xac theo cac duong dan/tinh nang co that: "
                    + "doi avatar va anh nen ho so (VIP/MOD) tai /ho-so; doi sang/toi bang nut toggle tren thanh dieu huong hoac /login; "
                    + "tim va loc phim tai /duyet (nut Bo loc), /tim-kiem hoac phim tat Ctrl+K; "
                    + "luu phim /da-luu, xem tiep /dang-xem, lich su tim kiem /lich-su-tim-kiem; "
                    + "phong xem chung /xem-chung; dang nhap & Smart TV QR tai /login, /tv, /tv-confirm; "
                    + "bao loi phat phim bang cach doi server canh player hoac bam nut 'Bao loi tap phim'; "
                    + "cong dong /cong-dong, ban be /ban-be, thong bao /thong-bao; "
                    + "Audio /audio, Phim Ngan /phim-ngan, Anime /anime, Truyen hinh /truyen-hinh, Kham pha /kham-pha; "
                    + "lien he ho tro qua nut Signal va ma QR o chan trang. "
                    + "KHONG bao gio de xuat phim/noi dung 18+ (/phim18) tren trang chinh, khong bia tinh nang khong co that, khong yeu cau mat khau, token hay thong tin ca nhan.";

    private static final String ADULT_SYSTEM_PROMPT =
            "Ban la tro ly tim kiem video trong khu vuc 18+ (/phim18) cua VuaPhim. "
                    + "Tra loi bang tieng Viet co dau, ngan gon, lich su, dung trong tam video duoc cung cap. "
                    + "CHI duoc de xuat video co trong danh sach 18+ tham khao ben duoi; TUYET DOI KHONG bia video hay slug khong co that. "
                    + "Khong tron lan phim cua trang chinh, khong yeu cau mat khau, token hay thong tin ca nhan.";

    private final Path historyFile;
    private final ObjectMapper mapper;
    private final ObjectProvider<AdminUsersService> adminUsersProvider;
    private final ObjectProvider<SettingsService> settingsProvider;
    private final String geminiApiKey;
    private final String geminiModel;
    private final HttpClient httpClient;
    private final Clock clock;

    @Autowired(required = false)
    private ViewerPermissionsService viewerPermissions;

    private volatile PersistedBotState state;

    public static class BotQuotaExceededException extends RuntimeException {
        private final int dailyLimit;

        public BotQuotaExceededException(String message, int dailyLimit) {
            super(message);
            this.dailyLimit = dailyLimit;
        }

        public int getDailyLimit() {
            return dailyLimit;
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record BotMessage(
            String id,
            String role,
            String content,
            String createdAt,
            List<Map<String, Object>> movies,
            List<String> followUpChips,
            String sourceQuery,
            Boolean faq,
            String source,
            String errorCode
    ) {
        public BotMessage(String id, String role, String content, String createdAt) {
            this(id, role, content, createdAt, null, null, null, null, null, null);
        }

        @JsonCreator
        public static BotMessage fromJson(
                @JsonProperty("id") String id,
                @JsonProperty("role") String role,
                @JsonProperty("content") String content,
                @JsonProperty("createdAt") String createdAt,
                @JsonProperty("movies") List<Map<String, Object>> movies,
                @JsonProperty("followUpChips") List<String> followUpChips,
                @JsonProperty("sourceQuery") String sourceQuery,
                @JsonProperty("faq") Boolean faq,
                @JsonProperty("source") String source,
                @JsonProperty("errorCode") String errorCode
        ) {
            String safeRole = "assistant".equalsIgnoreCase(role) ? "assistant" : "user";
            String safeId = hasText(id) ? id.trim() : UUID.randomUUID().toString();
            String safeContent = content == null ? "" : content;
            return new BotMessage(
                    safeId,
                    safeRole,
                    safeContent,
                    createdAt,
                    sanitizeSavedMovies(movies, null),
                    sanitizeSavedChips(followUpChips),
                    truncate(sourceQuery, MAX_SOURCE_QUERY_LEN),
                    faq,
                    sanitizeSource(source),
                    truncate(errorCode, MAX_ERROR_CODE_LEN)
            );
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record UserBotRecord(
            List<BotMessage> messages,
            String quotaDate,
            int usedToday
    ) {
        @JsonCreator
        public static UserBotRecord fromJson(
                @JsonProperty("messages") List<BotMessage> messages,
                @JsonProperty("quotaDate") String quotaDate,
                @JsonProperty("usedToday") Integer usedToday
        ) {
            List<BotMessage> safeMsgs = messages == null ? List.of()
                    : messages.stream().filter(m -> m != null && hasText(m.content())).toList();
            int safeUsed = usedToday == null ? 0 : Math.max(0, usedToday);
            return new UserBotRecord(List.copyOf(safeMsgs), quotaDate, safeUsed);
        }

        public static UserBotRecord empty(String todayKey) {
            return new UserBotRecord(List.of(), todayKey, 0);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record PersistedBotState(
            Map<String, UserBotRecord> users
    ) {
        @JsonCreator
        public static PersistedBotState fromJson(
                @JsonProperty("users") Map<String, UserBotRecord> users
        ) {
            if (users == null || users.isEmpty()) {
                return new PersistedBotState(Map.of());
            }
            Map<String, UserBotRecord> clean = new LinkedHashMap<>();
            for (Map.Entry<String, UserBotRecord> e : users.entrySet()) {
                if (hasText(e.getKey()) && e.getValue() != null) {
                    clean.put(e.getKey().trim(), e.getValue());
                }
            }
            return new PersistedBotState(Collections.unmodifiableMap(clean));
        }

        public static PersistedBotState empty() {
            return new PersistedBotState(Map.of());
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record MovieContextItem(
            String title,
            String slug,
            String provider,
            String year,
            String genres,
            String quality,
            String rating,
            String lang,
            String episodeCurrent,
            String reason,
            String url
    ) {
        public MovieContextItem(String title, String slug, String provider, String year,
                                String genres, String quality, String url) {
            this(title, slug, provider, year, genres, quality, null, null, null, null, url);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record BotChatRequest(
            String message,
            List<MovieContextItem> movieContext,
            String scope,
            List<Map<String, Object>> movies,
            List<String> followUpChips,
            String sourceQuery,
            Boolean faq,
            String source,
            String errorCode,
            List<String> watchedMovies
    ) {
        public BotChatRequest(String message, List<MovieContextItem> movieContext) {
            this(message, movieContext, SCOPE_MAIN, null, null, null, null, null, null, null);
        }

        public BotChatRequest(String message, List<MovieContextItem> movieContext, String scope) {
            this(message, movieContext, scope, null, null, null, null, null, null, null);
        }

        public BotChatRequest(
                String message,
                List<MovieContextItem> movieContext,
                String scope,
                List<Map<String, Object>> movies,
                List<String> followUpChips,
                String sourceQuery,
                Boolean faq,
                String source,
                String errorCode
        ) {
            this(message, movieContext, scope, movies, followUpChips, sourceQuery, faq, source, errorCode, null);
        }
    }

    public record BotHistoryView(
            String reply,
            boolean fallback,
            String errorCode,
            int remainingQuota,
            int dailyLimit,
            boolean isVip,
            int ttlHours,
            List<BotMessage> messages
    ) {}

    public record BotChatResponse(
            String reply,
            boolean fallback,
            String errorCode,
            int remainingQuota,
            int dailyLimit,
            boolean isVip,
            int ttlHours,
            List<BotMessage> messages
    ) {}

    @Autowired
    public BotHistoryService(AdminProperties adminProperties,
                             ObjectMapper mapper,
                             ObjectProvider<AdminUsersService> adminUsersProvider,
                             ObjectProvider<SettingsService> settingsProvider,
                             @Value("${gemini.api-key:${GEMINI_API_KEY:}}") String geminiApiKey,
                             @Value("${gemini.model:${GEMINI_MODEL:" + DEFAULT_GEMINI_MODEL + "}}") String geminiModel) {
        this(resolveHistoryFile(adminProperties), mapper, adminUsersProvider, settingsProvider,
                geminiApiKey, geminiModel, createDefaultHttpClient(), Clock.systemUTC());
    }

    public BotHistoryService(Path historyFile,
                             ObjectMapper mapper,
                             ObjectProvider<AdminUsersService> adminUsersProvider,
                             String geminiApiKey,
                             String geminiModel,
                             HttpClient httpClient,
                             Clock clock) {
        this(historyFile, mapper, adminUsersProvider, null,
                geminiApiKey, geminiModel, httpClient, clock);
    }

    public BotHistoryService(Path historyFile,
                             ObjectMapper mapper,
                             ObjectProvider<AdminUsersService> adminUsersProvider,
                             ObjectProvider<SettingsService> settingsProvider,
                             String geminiApiKey,
                             String geminiModel,
                             HttpClient httpClient,
                             Clock clock) {
        this.historyFile = historyFile.toAbsolutePath();
        this.mapper = mapper;
        this.adminUsersProvider = adminUsersProvider;
        this.settingsProvider = settingsProvider;
        this.geminiApiKey = geminiApiKey == null ? "" : geminiApiKey.trim();
        this.geminiModel = hasText(geminiModel) ? geminiModel.trim() : DEFAULT_GEMINI_MODEL;
        this.httpClient = httpClient != null ? httpClient : createDefaultHttpClient();
        this.clock = clock != null ? clock : Clock.systemUTC();
        this.state = loadFromDiskOrEmpty();
        pruneExpired();
    }

    private static Path resolveHistoryFile(AdminProperties props) {
        String sourcesFile = props != null ? props.sourcesFile() : "data/custom-sources.json";
        Path parent = Path.of(sourcesFile).toAbsolutePath().getParent();
        Path dataDir = parent != null ? parent : Path.of("data").toAbsolutePath();
        return dataDir.resolve("bot-history.json");
    }

    private static HttpClient createDefaultHttpClient() {
        return HttpClient.newBuilder()
                .connectTimeout(UPSTREAM_TIMEOUT)
                .build();
    }

    // ------------------------------------------------------------------ Public API

    /** Chuan hoa pham vi chat: chi chap nhan "main" hoac "adult", mac dinh "main". */
    public static String normalizeScope(String rawScope) {
        if (!hasText(rawScope)) {
            return SCOPE_MAIN;
        }
        return SCOPE_ADULT.equalsIgnoreCase(rawScope.trim()) ? SCOPE_ADULT : SCOPE_MAIN;
    }

    private static String bucketKeyFor(String userId, String scope) {
        return SCOPE_ADULT.equals(scope) ? userId + ":adult" : userId;
    }

    /** Doc lich su va han muc con lai cua nguoi dung o pham vi mac dinh (main). */
    public synchronized BotHistoryView getHistory(String userId) {
        return getHistory(userId, SCOPE_MAIN);
    }

    /** Doc lich su va han muc con lai cua nguoi dung theo pham vi (main | adult), tu dong cat tin > 48h. */
    public synchronized BotHistoryView getHistory(String userId, String rawScope) {
        String uid = requireUserId(userId);
        String scope = normalizeScope(rawScope);
        String bucketKey = bucketKeyFor(uid, scope);
        pruneExpiredLocked(clock.instant());
        String todayKey = todayKey(clock.instant());
        boolean isMod = isUserMod(uid);
        boolean isVip = isUserVip(uid);
        int dailyLimit = dailyLimitFor(isMod, isVip);
        UserBotRecord record = state.users().getOrDefault(bucketKey, UserBotRecord.empty(todayKey));
        int used = todayKey.equals(record.quotaDate()) ? record.usedToday() : 0;
        int remaining = remainingFor(dailyLimit, used);
        return new BotHistoryView(null, false, null, remaining, dailyLimit, isVip, TTL_HOURS, record.messages());
    }

    /** Xoa rieng lich su hoi thoai cua nguoi dung o pham vi mac dinh (main). */
    public synchronized BotHistoryView clearHistory(String userId) {
        return clearHistory(userId, SCOPE_MAIN);
    }

    /** Xoa rieng lich su hoi thoai theo pham vi (giu nguyen bo dem han muc ngay va khong anh huong pham vi con lai). */
    public synchronized BotHistoryView clearHistory(String userId, String rawScope) {
        String uid = requireUserId(userId);
        String scope = normalizeScope(rawScope);
        String bucketKey = bucketKeyFor(uid, scope);
        Instant now = clock.instant();
        String todayKey = todayKey(now);
        boolean isMod = isUserMod(uid);
        boolean isVip = isUserVip(uid);
        int dailyLimit = dailyLimitFor(isMod, isVip);

        Map<String, UserBotRecord> next = new LinkedHashMap<>(state.users());
        pruneMapInPlace(next, now.minus(TTL_HOURS, ChronoUnit.HOURS), todayKey);
        UserBotRecord existing = next.get(bucketKey);
        int used = (existing != null && todayKey.equals(existing.quotaDate())) ? existing.usedToday() : 0;
        if (used > 0) {
            next.put(bucketKey, new UserBotRecord(List.of(), todayKey, used));
        } else {
            next.remove(bucketKey);
        }
        persistAndSwapLocked(new PersistedBotState(Collections.unmodifiableMap(next)));
        int remaining = remainingFor(dailyLimit, used);
        return new BotHistoryView(null, false, null, remaining, dailyLimit, isVip, TTL_HOURS, List.of());
    }

    /** Kiem tra han muc, goi Gemini Interactions API va chi tru han muc + luu lich su khi co phan hoi hop le. */
    public BotChatResponse chat(String userId, BotChatRequest request) {
        String uid = requireUserId(userId);
        if (request == null || !hasText(request.message())) {
            throw new IllegalArgumentException("Nội dung tin nhắn không được để trống.");
        }
        String scope = normalizeScope(request.scope());
        String bucketKey = bucketKeyFor(uid, scope);
        String userMessageText = sanitizeMessage(request.message());
        List<MovieContextItem> safeContext = sanitizeMovieContext(request.movieContext(), scope);

        boolean isMod = isUserMod(uid);
        boolean isVip = isUserVip(uid);
        int dailyLimit = dailyLimitFor(isMod, isVip);
        List<BotMessage> priorMessages;
        int remainingBeforeCall;

        // Khoa ngan de kiem tra han muc va lay lich su; KHONG tru quota truoc khi Gemini tra loi thanh cong.
        synchronized (this) {
            Instant now = clock.instant();
            String todayKey = todayKey(now);
            pruneExpiredLocked(now);

            UserBotRecord existing = state.users().getOrDefault(bucketKey, UserBotRecord.empty(todayKey));
            int used = todayKey.equals(existing.quotaDate()) ? existing.usedToday() : 0;
            if (dailyLimit > 0 && used >= dailyLimit) {
                throw new BotQuotaExceededException(
                        "Bạn đã hết lượt trò chuyện với trợ lý AI hôm nay (" + dailyLimit
                                + " lượt/ngày). Vui lòng quay lại vào ngày mai"
                                + (isVip ? "." : " hoặc nâng cấp VIP để nhận thêm lượt."),
                        dailyLimit
                );
            }
            priorMessages = existing.messages();
            remainingBeforeCall = remainingFor(dailyLimit, used);
        }

        String resolvedApiKey = resolveGeminiApiKey();
        if (!hasText(resolvedApiKey)) {
            return new BotChatResponse(null, true, ERROR_KEY_MISSING,
                    remainingBeforeCall, dailyLimit, isVip, TTL_HOURS, priorMessages);
        }

        String prompt = buildSafePrompt(priorMessages, safeContext, request.watchedMovies(), userMessageText, scope);
        String reply = callGeminiInteractionsApi(prompt, resolvedApiKey, resolveGeminiModel());
        if (!hasText(reply)) {
            return new BotChatResponse(null, true, ERROR_UPSTREAM,
                    remainingBeforeCall, dailyLimit, isVip, TTL_HOURS, priorMessages);
        }

        String cleanReply = reply.trim();
        List<BotMessage> finalMessages;
        int remainingAfterCharge;
        synchronized (this) {
            Instant now = clock.instant();
            String todayKey = todayKey(now);
            Instant cutoff = now.minus(TTL_HOURS, ChronoUnit.HOURS);

            Map<String, UserBotRecord> next = new LinkedHashMap<>(state.users());
            pruneMapInPlace(next, cutoff, todayKey);

            UserBotRecord existing = next.getOrDefault(bucketKey, UserBotRecord.empty(todayKey));
            int used = todayKey.equals(existing.quotaDate()) ? existing.usedToday() : 0;
            if (dailyLimit > 0 && used >= dailyLimit) {
                throw new BotQuotaExceededException(
                        "Bạn đã hết lượt trò chuyện với trợ lý AI hôm nay (" + dailyLimit
                                + " lượt/ngày). Vui lòng quay lại vào ngày mai"
                                + (isVip ? "." : " hoặc nâng cấp VIP để nhận thêm lượt."),
                        dailyLimit
                );
            }

            List<BotMessage> updatedMsgs = new ArrayList<>(existing.messages());
            updatedMsgs.add(new BotMessage(UUID.randomUUID().toString(), "user", userMessageText, now.toString()));
            updatedMsgs.add(new BotMessage(
                    UUID.randomUUID().toString(),
                    "assistant",
                    cleanReply,
                    now.toString(),
                    sanitizeSavedMovies(request.movies(), scope),
                    sanitizeSavedChips(request.followUpChips()),
                    truncate(hasText(request.sourceQuery()) ? request.sourceQuery() : userMessageText, MAX_SOURCE_QUERY_LEN),
                    request.faq(),
                    sanitizeSource(hasText(request.source()) ? request.source() : "gemini"),
                    truncate(request.errorCode(), MAX_ERROR_CODE_LEN)
            ));
            List<BotMessage> trimmed = trimMessages(updatedMsgs, cutoff);
            int nextUsed = used + 1;
            remainingAfterCharge = remainingFor(dailyLimit, nextUsed);

            next.put(bucketKey, new UserBotRecord(trimmed, todayKey, nextUsed));
            persistAndSwapLocked(new PersistedBotState(Collections.unmodifiableMap(next)));
            finalMessages = trimmed;
        }

        return new BotChatResponse(cleanReply, false, null,
                remainingAfterCharge, dailyLimit, isVip, TTL_HOURS, finalMessages);
    }

    /** Don dep lich su qua 48 gio va bo dem ngay cu theo dinh ky moi gio. */
    @Scheduled(fixedRate = 3_600_000L)
    public synchronized int pruneExpired() {
        return pruneExpiredLocked(clock.instant());
    }

    public int pruneExpired(Instant referenceNow) {
        synchronized (this) {
            return pruneExpiredLocked(referenceNow != null ? referenceNow : clock.instant());
        }
    }

    // ------------------------------------------------------------------ Upstream Gemini GenerateContent API

    String callGeminiInteractionsApi(String inputText, String apiKey, String model) {
        try {
            String safeModel = sanitizeGeminiModel(model);
            URI endpoint = URI.create(GEMINI_API_BASE + safeModel + ":generateContent");
            Map<String, Object> body = Map.of(
                    "contents", List.of(Map.of(
                            "role", "user",
                            "parts", List.of(Map.of("text", inputText))
                    ))
            );
            String jsonBody = mapper.writeValueAsString(body);

            HttpRequest httpRequest = HttpRequest.newBuilder(endpoint)
                    .timeout(UPSTREAM_TIMEOUT)
                    .header("Content-Type", "application/json")
                    .header("x-goog-api-key", apiKey)
                    .POST(HttpRequest.BodyPublishers.ofString(jsonBody, StandardCharsets.UTF_8))
                    .build();

            HttpResponse<String> response = httpClient.send(
                    httpRequest, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            int status = response.statusCode();
            if (status < 200 || status >= 300) {
                log.warn("[bot] Gemini API ({}) tra ma HTTP {} ({})",
                        safeModel, status, sanitizeErrorSummary(response.body(), apiKey));
                return null;
            }
            return parseInteractionsReply(response.body());
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            log.warn("[bot] Loi gian doan khi goi Gemini API.");
            return null;
        } catch (IOException | RuntimeException ex) {
            log.warn("[bot] Khong the goi Gemini API ({})", ex.getClass().getSimpleName());
            return null;
        }
    }

    private static String sanitizeGeminiModel(String rawModel) {
        if (!hasText(rawModel)) {
            return DEFAULT_GEMINI_MODEL;
        }
        String trimmed = rawModel.trim();
        if (trimmed.startsWith("models/")) {
            trimmed = trimmed.substring("models/".length());
        }
        return trimmed.matches("^[a-zA-Z0-9._-]{3,80}$") ? trimmed : DEFAULT_GEMINI_MODEL;
    }

    /** Phan tich phan hoi Gemini Interactions API (steps[]) va cac schema cu (khong crash neu schema doi). */
    String parseInteractionsReply(String rawJson) {
        if (!hasText(rawJson)) {
            return null;
        }
        try {
            JsonNode root = mapper.readTree(rawJson);
            if (root == null || root.isNull()) {
                return null;
            }

            // 1. steps[] (schema Interactions API hien tai: steps[].content[].text, uu tien type == "model_output")
            JsonNode steps = root.path("steps");
            if (steps.isArray()) {
                String extracted = extractFromStepsArray(steps);
                if (hasText(extracted)) return extracted;
            }

            // 2. outputs[] (Interactions API legacy)
            JsonNode outputs = root.path("outputs");
            if (outputs.isArray()) {
                String extracted = extractFromOutputArray(outputs);
                if (hasText(extracted)) return extracted;
            }

            // 3. output (chuoi hoac object)
            JsonNode output = root.path("output");
            String fromOutput = extractTextFromNode(output);
            if (hasText(fromOutput)) return fromOutput;

            // 4. text (chuoi truc tiep)
            JsonNode textNode = root.path("text");
            if (textNode.isString() && hasText(textNode.asString(""))) {
                return textNode.asString("").trim();
            }

            // 5. candidates[0].content.parts[].text (fallback GenerateContent schema)
            JsonNode candidates = root.path("candidates");
            if (candidates.isArray() && !candidates.isEmpty()) {
                String fromCandidate = extractTextFromNode(candidates.get(0).path("content"));
                if (hasText(fromCandidate)) return fromCandidate;
            }

            return null;
        } catch (RuntimeException ex) {
            log.warn("[bot] Khong phan tich duoc JSON phan hoi tu Gemini ({})", ex.getClass().getSimpleName());
            return null;
        }
    }

    private static String extractFromStepsArray(JsonNode steps) {
        // Uu tien step cuoi cung co type == "model_output"
        for (int i = steps.size() - 1; i >= 0; i--) {
            JsonNode step = steps.get(i);
            if (step == null || !step.isObject()) continue;
            String type = step.path("type").asString("").trim().toLowerCase(Locale.ROOT);
            if ("model_output".equals(type)) {
                String text = extractTextFromNode(step);
                if (hasText(text)) return text;
            }
        }
        // Du phong: lay step cuoi co text nhung bo qua thought / user_input
        for (int i = steps.size() - 1; i >= 0; i--) {
            JsonNode step = steps.get(i);
            if (step == null || !step.isObject()) continue;
            String type = step.path("type").asString("").trim().toLowerCase(Locale.ROOT);
            if (isNonOutputType(type)) continue;
            String text = extractTextFromNode(step);
            if (hasText(text)) return text;
        }
        return null;
    }

    private static String extractFromOutputArray(JsonNode outputs) {
        // Uu tien phan tu cuoi cung co text va khong phai suy nghi trung gian
        for (int i = outputs.size() - 1; i >= 0; i--) {
            JsonNode item = outputs.get(i);
            if (item == null || item.isNull()) continue;
            if (item.isObject() && isNonOutputType(item.path("type").asString("").trim().toLowerCase(Locale.ROOT))) {
                continue;
            }
            String text = extractTextFromNode(item);
            if (hasText(text)) {
                return text;
            }
        }
        return null;
    }

    private static boolean isNonOutputType(String lowerType) {
        return "thought".equals(lowerType)
                || "thinking".equals(lowerType)
                || "user_input".equals(lowerType)
                || "input".equals(lowerType)
                || "tool_call".equals(lowerType)
                || "tool_result".equals(lowerType);
    }

    private static String extractTextFromNode(JsonNode node) {
        if (node == null || node.isNull() || node.isMissingNode()) {
            return null;
        }
        if (node.isString()) {
            String val = node.asString("").trim();
            return val.isEmpty() ? null : val;
        }
        if (node.isArray()) {
            StringBuilder sb = new StringBuilder();
            for (JsonNode elem : node) {
                if (elem != null && elem.isObject()
                        && isNonOutputType(elem.path("type").asString("").trim().toLowerCase(Locale.ROOT))) {
                    continue;
                }
                String val = extractTextFromNode(elem);
                if (hasText(val)) {
                    if (!sb.isEmpty()) sb.append('\n');
                    sb.append(val);
                }
            }
            String out = sb.toString().trim();
            return out.isEmpty() ? null : out;
        }
        if (!node.isObject()) {
            return null;
        }
        JsonNode directText = node.path("text");
        if (directText.isString() && hasText(directText.asString(""))) {
            return directText.asString("").trim();
        }
        JsonNode parts = node.path("parts");
        if (parts.isArray()) {
            String joined = joinPartTexts(parts);
            if (hasText(joined)) return joined;
        }
        JsonNode content = node.path("content");
        if (!content.isMissingNode() && !content.isNull()) {
            return extractTextFromNode(content);
        }
        return null;
    }

    private String sanitizeErrorSummary(String rawBody, String apiKey) {
        if (!hasText(rawBody)) {
            return "khong co noi dung loi";
        }
        String candidate = rawBody;
        try {
            JsonNode root = mapper.readTree(rawBody);
            if (root != null && root.isObject()) {
                JsonNode err = root.path("error");
                if (err.isObject()) {
                    String status = err.path("status").asString("").trim();
                    String message = err.path("message").asString("").trim();
                    if (hasText(status) || hasText(message)) {
                        candidate = (status + " " + message).trim();
                    }
                } else if (err.isString() && hasText(err.asString(""))) {
                    candidate = err.asString("").trim();
                } else if (root.path("message").isString() && hasText(root.path("message").asString(""))) {
                    candidate = root.path("message").asString("").trim();
                }
            }
        } catch (RuntimeException ignored) {
            // Khong phai JSON -> dung chuoi da loc ben duoi
        }
        String safe = candidate.replaceAll("[\\p{Cntrl}]", " ").replaceAll("\\s+", " ").trim();
        if (hasText(apiKey)) {
            safe = safe.replace(apiKey, "[da-an]");
        }
        safe = safe.replaceAll("AIza[0-9A-Za-z_\\-]{8,}", "[da-an]");
        if (safe.isEmpty()) {
            return "khong ro chi tiet";
        }
        return safe.length() > MAX_ERROR_SUMMARY_LEN
                ? safe.substring(0, MAX_ERROR_SUMMARY_LEN)
                : safe;
    }

    private static String joinPartTexts(JsonNode parts) {
        StringBuilder sb = new StringBuilder();
        for (JsonNode part : parts) {
            if (part == null || !part.isObject()) continue;
            JsonNode t = part.path("text");
            if (t.isString() && hasText(t.asString(""))) {
                if (!sb.isEmpty()) sb.append('\n');
                sb.append(t.asString("").trim());
            }
        }
        String out = sb.toString().trim();
        return out.isEmpty() ? null : out;
    }

    // ------------------------------------------------------------------ Helpers

    private static String buildSafePrompt(List<BotMessage> priorHistory,
                                          List<MovieContextItem> safeContext,
                                          List<String> watchedMovies,
                                          String latestUserMessage,
                                          String scope) {
        boolean isAdult = SCOPE_ADULT.equals(scope);
        StringBuilder sb = new StringBuilder(640);
        sb.append(isAdult ? ADULT_SYSTEM_PROMPT : SAFE_SYSTEM_PROMPT).append("\n\n");

        if (!isAdult && watchedMovies != null && !watchedMovies.isEmpty()) {
            List<String> cleanWatched = new ArrayList<>();
            for (String title : watchedMovies) {
                if (!hasText(title) || containsAdultMarker(title)) continue;
                cleanWatched.add(truncate(stripSensitiveTokens(title, scope), 100));
                if (cleanWatched.size() >= MAX_WATCHED_MOVIES_IN_PROMPT) break;
            }
            if (!cleanWatched.isEmpty()) {
                sb.append("Phim nguoi dung da tung xem gan day (chi tham khao, khong bat buoc): ")
                        .append(String.join(", ", cleanWatched))
                        .append(".\nNeu phu hop, hay goi mo nhe nhang xem ho muon phim tuong tu hay kieu khac han phim da xem.\n\n");
            }
        }

        if (!safeContext.isEmpty()) {
            sb.append(isAdult ? "Danh sach video 18+ tham khao:\n" : "Danh sach phim cong khai tham khao:\n");
            for (MovieContextItem item : safeContext) {
                sb.append("- ").append(item.title());
                if (hasText(item.year())) sb.append(" (").append(item.year()).append(')');
                if (hasText(item.quality())) sb.append(" [").append(item.quality()).append(']');
                if (hasText(item.rating())) sb.append(" | Diem: ").append(item.rating());
                if (hasText(item.lang())) sb.append(" | ").append(item.lang());
                if (hasText(item.episodeCurrent())) sb.append(" | ").append(item.episodeCurrent());
                if (hasText(item.genres())) sb.append(" - The loai: ").append(item.genres());
                if (hasText(item.reason())) sb.append(" | Ghi chu: ").append(item.reason());
                if (hasText(item.slug())) sb.append(" (slug: ").append(item.slug()).append(')');
                sb.append('\n');
            }
            sb.append('\n');
        }

        // Lay cac tin nhan gan nhat de giu mach hoi thoai ma khong gui PII
        int priorCount = priorHistory != null ? priorHistory.size() : 0;
        int startIdx = Math.max(0, priorCount - MAX_RECENT_HISTORY_IN_PROMPT);
        if (startIdx < priorCount) {
            sb.append("Lich su hoi thoai gan day:\n");
            for (int i = startIdx; i < priorCount; i++) {
                BotMessage msg = priorHistory.get(i);
                sb.append("assistant".equals(msg.role()) ? "Tro ly: " : "Nguoi dung: ")
                        .append(stripSensitiveTokens(msg.content(), scope))
                        .append('\n');
            }
            sb.append('\n');
        }

        sb.append("Cau hoi moi cua nguoi dung: ").append(stripSensitiveTokens(latestUserMessage, scope));
        return sb.toString();
    }

    private static List<MovieContextItem> sanitizeMovieContext(List<MovieContextItem> raw, String scope) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        boolean isAdult = SCOPE_ADULT.equals(scope);
        List<MovieContextItem> safe = new ArrayList<>();
        for (MovieContextItem item : raw) {
            if (item == null || !hasText(item.title())) continue;
            if (!isAdult) {
                if (containsAdultMarker(item.slug())
                        || containsAdultMarker(item.provider())
                        || containsAdultMarker(item.url())
                        || containsAdultMarker(item.title())
                        || containsAdultMarker(item.genres())
                        || containsAdultMarker(item.reason())) {
                    continue;
                }
            }
            String safeUrl = isAdult && hasText(item.url()) && item.url().trim().startsWith("/phim18/")
                    ? truncate(item.url(), 200)
                    : null;
            safe.add(new MovieContextItem(
                    truncate(item.title(), 160),
                    truncate(item.slug(), 120),
                    truncate(item.provider(), 32),
                    truncate(item.year(), 16),
                    truncate(item.genres(), 120),
                    truncate(item.quality(), 32),
                    truncate(item.rating(), 16),
                    truncate(item.lang(), 48),
                    truncate(item.episodeCurrent(), 48),
                    truncate(item.reason(), 120),
                    safeUrl
            ));
            if (safe.size() >= MAX_MOVIE_CONTEXT_ITEMS) break;
        }
        return List.copyOf(safe);
    }

    private static List<Map<String, Object>> sanitizeSavedMovies(List<Map<String, Object>> raw, String scope) {
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        List<Map<String, Object>> safe = new ArrayList<>();
        for (Map<String, Object> item : raw) {
            if (item == null || item.isEmpty()) continue;
            Object slugObj = item.get("slug");
            Object nameObj = item.get("name");
            Object hrefObj = item.get("href");
            if (!(slugObj instanceof String slug) || !hasText(slug)) continue;
            if (!(nameObj instanceof String name) || !hasText(name)) continue;
            if (!(hrefObj instanceof String href) || !isAllowedSavedHref(href, scope)) continue;

            Map<String, Object> clean = new LinkedHashMap<>();
            for (String key : ALLOWED_MOVIE_KEYS) {
                Object val = item.get(key);
                if (val == null) continue;
                if (val instanceof String s) {
                    int maxLen = ("href".equals(key) || "posterUrl".equals(key)) ? 500 : 240;
                    clean.put(key, truncate(s, maxLen));
                } else if (val instanceof Number || val instanceof Boolean) {
                    clean.put(key, val);
                }
            }
            if (!clean.isEmpty()) {
                safe.add(Collections.unmodifiableMap(clean));
            }
            if (safe.size() >= MAX_SAVED_MOVIES) break;
        }
        return safe.isEmpty() ? null : List.copyOf(safe);
    }

    private static boolean isAllowedSavedHref(String rawHref, String scope) {
        String trimmed = rawHref.trim();
        if (SCOPE_ADULT.equals(scope)) {
            return trimmed.startsWith("/phim18/xem/") || trimmed.startsWith("/phim18/clip-ngan?slug=");
        }
        if (SCOPE_MAIN.equals(scope)) {
            return trimmed.startsWith("/phim/") && !trimmed.startsWith("/phim18");
        }
        return (trimmed.startsWith("/phim/") && !trimmed.startsWith("/phim18"))
                || trimmed.startsWith("/phim18/xem/")
                || trimmed.startsWith("/phim18/clip-ngan?slug=");
    }

    private static List<String> sanitizeSavedChips(List<String> raw) {
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        List<String> safe = new ArrayList<>();
        for (String chip : raw) {
            String clean = truncate(chip, MAX_CHIP_LEN);
            if (clean != null && !safe.contains(clean)) {
                safe.add(clean);
            }
            if (safe.size() >= MAX_SAVED_CHIPS) break;
        }
        return safe.isEmpty() ? null : List.copyOf(safe);
    }

    private static String sanitizeSource(String raw) {
        if (!hasText(raw)) return null;
        String lower = raw.trim().toLowerCase(Locale.ROOT);
        if ("gemini".equals(lower) || "catalog".equals(lower)) {
            return lower;
        }
        return null;
    }

    private static boolean containsAdultMarker(String raw) {
        if (!hasText(raw)) return false;
        String lower = raw.toLowerCase(Locale.ROOT);
        return lower.contains("/phim18") || lower.contains("phim18") || lower.contains("18+");
    }

    private static String stripSensitiveTokens(String raw, String scope) {
        if (!hasText(raw)) return "";
        String cleaned = SCOPE_ADULT.equals(scope) ? raw : raw.replace("/phim18", "[da an]");
        return cleaned
                .replaceAll("[\\p{Cntrl}&&[^\\n\\t]]", " ")
                .trim();
    }

    private static String sanitizeMessage(String raw) {
        String clean = raw.replaceAll("[\\p{Cntrl}&&[^\\n\\t]]", " ").trim();
        if (clean.isEmpty()) {
            throw new IllegalArgumentException("Nội dung tin nhắn không được để trống.");
        }
        return clean.length() > MAX_USER_MESSAGE_LEN ? clean.substring(0, MAX_USER_MESSAGE_LEN) : clean;
    }

    private static String truncate(String raw, int maxLen) {
        if (!hasText(raw)) return null;
        String trimmed = raw.trim();
        return trimmed.length() > maxLen ? trimmed.substring(0, maxLen) : trimmed;
    }

    private int pruneExpiredLocked(Instant now) {
        Instant cutoff = now.minus(TTL_HOURS, ChronoUnit.HOURS);
        String todayKey = todayKey(now);
        Map<String, UserBotRecord> current = state.users();
        if (current.isEmpty()) {
            return 0;
        }
        Map<String, UserBotRecord> next = new LinkedHashMap<>(current);
        int removedMessages = pruneMapInPlace(next, cutoff, todayKey);
        if (removedMessages > 0 || next.size() != current.size()) {
            persistAndSwapLocked(new PersistedBotState(Collections.unmodifiableMap(next)));
        }
        return removedMessages;
    }

    private static int pruneMapInPlace(Map<String, UserBotRecord> map, Instant cutoff, String todayKey) {
        int removedMessages = 0;
        List<String> keys = new ArrayList<>(map.keySet());
        for (String uid : keys) {
            UserBotRecord rec = map.get(uid);
            if (rec == null) {
                map.remove(uid);
                continue;
            }
            List<BotMessage> active = new ArrayList<>();
            for (BotMessage m : rec.messages()) {
                if (isExpired(m, cutoff)) {
                    removedMessages++;
                } else {
                    active.add(m);
                }
            }
            List<BotMessage> trimmed = trimMessages(active, cutoff);
            if (trimmed.size() < active.size()) {
                removedMessages += (active.size() - trimmed.size());
            }
            boolean isToday = todayKey.equals(rec.quotaDate());
            int used = isToday ? rec.usedToday() : 0;
            String quotaDate = isToday ? rec.quotaDate() : todayKey;

            if (trimmed.isEmpty() && used == 0) {
                map.remove(uid);
            } else if (trimmed.size() != rec.messages().size() || !isToday) {
                map.put(uid, new UserBotRecord(trimmed, quotaDate, used));
            }
        }
        return removedMessages;
    }

    private static List<BotMessage> trimMessages(List<BotMessage> raw, Instant cutoff) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        List<BotMessage> active = new ArrayList<>(raw.size());
        for (BotMessage m : raw) {
            if (m != null && !isExpired(m, cutoff)) {
                active.add(m);
            }
        }
        if (active.size() > MAX_MESSAGES_PER_USER) {
            active = new ArrayList<>(active.subList(active.size() - MAX_MESSAGES_PER_USER, active.size()));
        }
        return List.copyOf(active);
    }

    private static boolean isExpired(BotMessage msg, Instant cutoff) {
        if (msg == null || !hasText(msg.createdAt())) {
            return true;
        }
        try {
            return Instant.parse(msg.createdAt().trim()).isBefore(cutoff);
        } catch (RuntimeException ex) {
            return true;
        }
    }

    private static String todayKey(Instant instant) {
        return LocalDate.ofInstant(instant, QUOTA_ZONE).toString();
    }

    private static int remainingFor(int dailyLimit, int used) {
        return dailyLimit <= 0 ? -1 : Math.max(0, dailyLimit - used);
    }

    private int dailyLimitFor(boolean isMod, boolean isVip) {
        TierPermissions perms = viewerPermissions != null
                ? viewerPermissions.resolve(isMod, isVip)
                : ViewerPermissionsMatrix.defaults().forTier(isMod, isVip);
        return perms.aiBotDailyQuota();
    }

    private String resolveGeminiApiKey() {
        SettingsService settings = settingsProvider != null ? settingsProvider.getIfAvailable() : null;
        if (settings != null) {
            String fromSettings = settings.geminiApiKey();
            if (hasText(fromSettings)) {
                return fromSettings.trim();
            }
        }
        return geminiApiKey;
    }

    private String resolveGeminiModel() {
        SettingsService settings = settingsProvider != null ? settingsProvider.getIfAvailable() : null;
        if (settings != null) {
            String fromSettings = settings.geminiModel();
            if (hasText(fromSettings)) {
                return fromSettings.trim();
            }
        }
        return geminiModel;
    }

    private boolean isUserVip(String userId) {
        AdminUsersService users = adminUsersProvider != null ? adminUsersProvider.getIfAvailable() : null;
        return users != null && users.isUserIdVipActive(userId);
    }

    private boolean isUserMod(String userId) {
        AdminUsersService users = adminUsersProvider != null ? adminUsersProvider.getIfAvailable() : null;
        return users != null && users.isUserIdMod(userId);
    }

    void setViewerPermissions(ViewerPermissionsService viewerPermissions) {
        this.viewerPermissions = viewerPermissions;
    }

    private PersistedBotState loadFromDiskOrEmpty() {
        if (!Files.exists(historyFile)) {
            return PersistedBotState.empty();
        }
        try {
            PersistedBotState loaded = mapper.readValue(historyFile.toFile(), PersistedBotState.class);
            return loaded == null ? PersistedBotState.empty() : loaded;
        } catch (RuntimeException ex) {
            log.warn("[bot] Tep lich su {} hong ({}), khoi tao trang thai rong.",
                    historyFile.getFileName(), ex.getClass().getSimpleName());
            return PersistedBotState.empty();
        }
    }

    @Autowired(required = false)
    private AppDbStore appDbStore;

    @PostConstruct
    synchronized void initFromAppDb() {
        if (appDbStore == null || !appDbStore.isEnabled()) return;
        appDbStore.loadOrImportJson("bot-history.json", "bot", historyFile).ifPresent(json -> {
            try {
                PersistedBotState loaded = mapper.readValue(json, PersistedBotState.class);
                if (loaded != null) this.state = loaded;
            } catch (RuntimeException ex) {
                log.warn("[bot] Loi doc JSON tu PostgreSQL: {}", ex.getMessage());
            }
        });
    }

    private void persistAndSwapLocked(PersistedBotState next) {
        String json = mapper.writerWithDefaultPrettyPrinter().writeValueAsString(next);
        if (appDbStore != null && appDbStore.isEnabled()) {
            appDbStore.putDocumentJson("bot-history.json", "bot", json);
            this.state = next;
            return;
        }
        try {
            AtomicFiles.writeString(historyFile, json);
            this.state = next;
        } catch (IOException ex) {
            throw new IllegalStateException("Không lưu được lịch sử trợ lý AI xuống ổ đĩa.", ex);
        }
    }

    private static String requireUserId(String userId) {
        if (!hasText(userId)) {
            throw new IllegalArgumentException("Thiếu mã tài khoản người dùng.");
        }
        return userId.trim();
    }

    private static boolean hasText(String s) {
        return s != null && !s.isBlank();
    }
}
