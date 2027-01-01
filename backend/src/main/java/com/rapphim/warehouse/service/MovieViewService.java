package com.rapphim.warehouse.service;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.rapphim.warehouse.adult.AdultCreatorPersonas;
import com.rapphim.warehouse.adult.model.AdultDomainModels.SocialProfileRecord;
import com.rapphim.warehouse.adult.repo.AdultWarehouseStore;
import com.rapphim.warehouse.common.AtomicFiles;
import com.rapphim.warehouse.common.PageMeta;
import com.rapphim.warehouse.common.PageResponse;
import com.rapphim.warehouse.config.AdminProperties;
import com.rapphim.warehouse.dto.ListType;
import com.rapphim.warehouse.dto.MovieDetail;
import com.rapphim.warehouse.dto.MovieQuery;
import com.rapphim.warehouse.dto.MovieSummary;
import com.rapphim.warehouse.dto.ProviderType;
import com.rapphim.warehouse.dto.Taxonomy;
import com.rapphim.warehouse.dto.TrendingMovieItem;
import com.rapphim.warehouse.provider.ProviderSupport;
import com.rapphim.warehouse.service.AdminStateService.MovieOverride;
import com.rapphim.warehouse.service.AdminStateService.PublicSitePayload;
import com.rapphim.warehouse.service.ViewerAuthService.ViewerAccount;
import com.rapphim.warehouse.service.admin.AdminStudioModels.FeaturedTop10Config;
import com.rapphim.warehouse.service.admin.AdminStudioModels.Top10PinItem;
import com.rapphim.warehouse.service.admin.AdminStudioService;
import com.rapphim.warehouse.service.admin.AdminUsersService;
import com.rapphim.warehouse.service.admin.AdminUsersService.ViewerProfileExtras;
import com.rapphim.warehouse.service.storage.AppDbStore;
import com.rapphim.warehouse.service.storage.AppDbStore.MovieViewRow;
import com.rapphim.warehouse.service.storage.AppRedisService;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.springframework.scheduling.annotation.Scheduled;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.Base64;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.HashMap;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Lazy;
import org.springframework.data.redis.core.StringRedisTemplate;

/**
 * Theo doi luot xem noi bo theo phim va tinh bang xep hang xem nhieu (trending),
 * luu nguyen tu vao {@code movie-views.json} canh tep cau hinh nguon phim.
 */
@Service
public class MovieViewService {

    private static final Logger log = LoggerFactory.getLogger(MovieViewService.class);

    public static final int MAX_TRACKED_MOVIES = 2000;
    public static final int DAILY_RETENTION_DAYS = 14;
    private static final ZoneId VN_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final long PRESENCE_TTL_MS = TimeUnit.SECONDS.toMillis(90);
    private static final Duration PRESENCE_REDIS_EXPIRE = Duration.ofSeconds(120);
    private static final String PRESENCE_INDEX_KEY = "movie:presence";
    private static final String PRESENCE_MOVIE_PREFIX = "movie:presence:";
    private static final int MAX_PRESENCE_MOVIES = 500;
    private static final int MAX_PRESENCE_VIEWERS_PER_MOVIE = 2000;
    private static final int MAX_TRENDING_LIMIT = 48;
    private static final int MAX_RECENT_VIEWS_CACHE = 10_000;
    private static final long VIEW_COOLDOWN_MS = TimeUnit.MINUTES.toMillis(10);
    private static final String SITE_VIEWER_WATCH_FILE = "site-viewer-watch-hours.json";
    private static final int MIN_WATCH_DELTA_SEC = 1;
    private static final int MAX_WATCH_DELTA_SEC = 45;
    private static final long MIN_WATCH_TICK_GAP_MS = 5_000L;
    private static final long WATCH_FLUSH_INTERVAL_MS = 15_000L;
    private static final int WATCH_RETENTION_DAYS = 400;
    private static final int MAX_WATCH_TICK_ENTRIES = 50_000;
    private static final int MAX_VIEWER_RANK_LIMIT = 100;
    private static final String COLOR_TOP1 = "#ef4444";
    private static final String COLOR_TOP2 = "#3b82f6";
    private static final String COLOR_TOP3 = "#22c55e";

    private final AdminProperties adminProperties;
    private final ObjectMapper mapper;
    private final MovieService movieService;
    private final AdminStateService adminStateService;
    private final ObjectProvider<AdminStudioService> studioProvider;
    private final ConcurrentHashMap<String, Long> recentViews = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, ConcurrentHashMap<String, Long>> inMemoryPresence = new ConcurrentHashMap<>();
    private final Cache<Top10CacheKey, Top10Response> top10Cache = Caffeine.newBuilder()
            .maximumSize(4)
            .expireAfterWrite(Duration.ofSeconds(60))
            .recordStats()
            .build();
    private final Cache<Object, Object> trendingCache = Caffeine.newBuilder()
            .maximumSize(16)
            .expireAfterWrite(Duration.ofSeconds(20))
            .build();
    private final ExecutorService top10Executor = Executors.newFixedThreadPool(4, r -> {
        Thread t = new Thread(r, "top10-resolve");
        t.setDaemon(true);
        return t;
    });

    private volatile PersistedMovieViews state;

    @Autowired(required = false)
    private AppDbStore appDbStore;

    @Autowired(required = false)
    private AppRedisService appRedis;

    @Autowired(required = false)
    @Qualifier("adultStringRedisTemplate")
    private ObjectProvider<StringRedisTemplate> presenceRedisProvider;

    @Autowired(required = false)
    @Lazy
    private ObjectProvider<ViewerAuthService> viewerAuthProvider;

    @Autowired(required = false)
    @Lazy
    private ObjectProvider<AdminUsersService> adminUsersProvider;

    @Autowired(required = false)
    @Lazy
    private ObjectProvider<AdultWarehouseStore> adultStoreProvider;

    private final java.util.concurrent.atomic.AtomicBoolean viewsDirty = new java.util.concurrent.atomic.AtomicBoolean(false);
    private final Object viewerWatchLock = new Object();
    private final ConcurrentHashMap<String, Long> lastViewerTickMs = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, ConcurrentHashMap<String, Long>> viewerWatchDaily = new ConcurrentHashMap<>();
    private final AtomicBoolean viewerWatchDirty = new AtomicBoolean(false);
    private final AtomicLong lastViewerWatchFlushMs = new AtomicLong(0L);
    private volatile boolean viewerWatchLoaded = false;

    public MovieViewService(AdminProperties adminProperties,
                            ObjectMapper mapper,
                            MovieService movieService,
                            AdminStateService adminStateService) {
        this(adminProperties, mapper, movieService, adminStateService, null);
    }

    @Autowired
    public MovieViewService(AdminProperties adminProperties,
                            ObjectMapper mapper,
                            MovieService movieService,
                            AdminStateService adminStateService,
                            ObjectProvider<AdminStudioService> studioProvider) {
        this.adminProperties = adminProperties;
        this.mapper = mapper;
        this.movieService = movieService;
        this.adminStateService = adminStateService;
        this.studioProvider = studioProvider;
        this.state = loadOrDefault();
    }

    /**
     * Ghi nhan mot luot xem cho phim, chong F5 trung lap trong 10 phut theo IP + nguon + slug.
     */
    public long recordView(String slug, String provider, MovieSummary snapshot, String clientIp) {
        if (slug == null || slug.isBlank()) {
            throw new IllegalArgumentException("Thiếu slug phim để ghi nhận lượt xem.");
        }
        String cleanSlug = slug.trim();
        String cleanProvider = normalizeProvider(provider);
        String cleanIp = normalizeClientIp(clientIp);
        String movieKey = cleanProvider + ":" + cleanSlug;
        String cooldownKey = cleanIp + ":" + movieKey;
        long now = System.currentTimeMillis();

        // Kiem tra nhanh cooldown truoc khi goi sang MovieService
        Long recentSeen = recentViews.get(cooldownKey);
        if (recentSeen != null && now - recentSeen < VIEW_COOLDOWN_MS) {
            TrackedMovie current = state.movies().get(movieKey);
            return current != null ? current.totalViews() : 0L;
        }

        MovieSummary resolvedMovie = sanitizeSnapshotImages(snapshot);
        if (resolvedMovie == null) {
            TrackedMovie existing = state.movies().get(movieKey);
            if (existing != null && existing.movie() != null) {
                resolvedMovie = sanitizeSnapshotImages(existing.movie());
            } else {
                resolvedMovie = sanitizeSnapshotImages(fetchSummarySafely(cleanProvider, cleanSlug));
            }
        }

        synchronized (this) {
            Long lockedSeen = recentViews.get(cooldownKey);
            if (lockedSeen != null && now - lockedSeen < VIEW_COOLDOWN_MS) {
                TrackedMovie current = state.movies().get(movieKey);
                return current != null ? current.totalViews() : 0L;
            }

            if (recentViews.size() >= MAX_RECENT_VIEWS_CACHE) {
                recentViews.entrySet().removeIf(entry -> now - entry.getValue() >= VIEW_COOLDOWN_MS);
            }

            LocalDate today = LocalDate.now(VN_ZONE);
            String todayKey = today.toString();
            TrackedMovie existing = state.movies().get(movieKey);

            Map<String, Long> nextDaily = pruneDailyCounts(
                    existing != null ? existing.dailyCounts() : Map.of(), today);
            nextDaily.merge(todayKey, 1L, Long::sum);

            long nextTotal = (existing != null ? existing.totalViews() : 0L) + 1L;
            MovieSummary finalMovie = resolvedMovie != null
                    ? resolvedMovie
                    : (existing != null ? existing.movie() : null);

            TrackedMovie updated = new TrackedMovie(
                    movieKey,
                    cleanProvider,
                    cleanSlug,
                    finalMovie,
                    nextTotal,
                    Collections.unmodifiableMap(nextDaily),
                    now
            );

            Map<String, TrackedMovie> nextMovies = new LinkedHashMap<>(state.movies());
            nextMovies.put(movieKey, updated);
            pruneExcessMovies(nextMovies);

            if (appRedis != null && appRedis.isEnabled()) {
                // Ghi dem nhanh vao Redis (khong chan DB moi luot xem), flush dinh ky 30s xuong PostgreSQL.
                boolean queued = appRedis.incrementHash(AppRedisService.KEY_MOVIE_VIEWS_DIRTY, movieKey, 1L);
                this.state = new PersistedMovieViews(Collections.unmodifiableMap(nextMovies));
                if (queued) {
                    viewsDirty.set(true);
                } else if (!persistAndSwap(this.state)) {
                    viewsDirty.set(true);
                }
            } else {
                persistAndSwap(new PersistedMovieViews(Collections.unmodifiableMap(nextMovies)));
            }
            recentViews.put(cooldownKey, now);
            trendingCache.invalidateAll();
            return nextTotal;
        }
    }

    /**
     * Tra ve danh sach phim xep hang theo luot xem noi bo, bo sung phim moi neu chua du so luong.
     */
    public List<TrendingMovieItem> trending(String type, String window, int limit) {
        return trending(type, window, limit, false);
    }

    /**
     * Tra ve danh sach phim xep hang theo luot xem noi bo. Khi {@code window=today} va
     * {@code strict=true}, chi tra phim co {@code periodViews > 0} (khong bu phim 0 luot xem).
     */
    @SuppressWarnings("unchecked")
    public List<TrendingMovieItem> trending(String type, String window, int limit, boolean strict) {
        int safeLimit = Math.min(MAX_TRENDING_LIMIT, Math.max(1, limit));
        String normType = normalizeType(type);
        String normWindow = normalizeWindow(window);
        LocalDate today = LocalDate.now(VN_ZONE);
        long configVer = adminStateService != null ? adminStateService.configVersion() : 0L;
        TrendingCacheKey key = new TrendingCacheKey(normType, normWindow, safeLimit, configVer, today, strict);
        return (List<TrendingMovieItem>) Objects.requireNonNull(
                trendingCache.get(key, k -> computeTrending(normType, normWindow, safeLimit, today, strict)));
    }

    private List<TrendingMovieItem> computeTrending(String normType,
                                                    String normWindow,
                                                    int safeLimit,
                                                    LocalDate today,
                                                    boolean strict) {
        Map<String, MovieOverride> overrides = loadOverridesSafely();
        boolean strictToday = strict && "today".equals(normWindow);

        List<TrackedRanked> tracked = new ArrayList<>();
        for (TrackedMovie entry : state.movies().values()) {
            if (entry.movie() == null) {
                continue;
            }
            if (isHidden(overrides, entry.key())) {
                continue;
            }
            if (!matchesType(entry.movie().type(), normType)) {
                continue;
            }
            long periodViews = computePeriodViews(entry, normWindow, today);
            if (strictToday && periodViews <= 0L) {
                continue;
            }
            tracked.add(new TrackedRanked(entry, periodViews));
        }

        tracked.sort(Comparator
                .comparingLong(TrackedRanked::periodViews).reversed()
                .thenComparing(Comparator.comparingLong((TrackedRanked r) -> r.entry().totalViews()).reversed())
                .thenComparing(Comparator.comparingLong((TrackedRanked r) -> r.entry().lastViewedAtMs()).reversed()));

        List<RankedCandidate> combined = new ArrayList<>(safeLimit);
        Set<String> includedKeys = new HashSet<>();
        for (TrackedRanked item : tracked) {
            if (combined.size() >= safeLimit) {
                break;
            }
            TrackedMovie entry = item.entry();
            combined.add(new RankedCandidate(
                    entry.totalViews(),
                    item.periodViews(),
                    isFeatured(overrides, entry.key()),
                    entry.movie()
            ));
            includedKeys.add(entry.key());
        }

        if (!strictToday && combined.size() < safeLimit) {
            appendFallbackCandidates(normType, safeLimit, overrides, includedKeys, combined);
        }

        List<TrendingMovieItem> result = new ArrayList<>(combined.size());
        for (int i = 0; i < combined.size(); i++) {
            RankedCandidate candidate = combined.get(i);
            result.add(new TrendingMovieItem(
                    i + 1,
                    candidate.views(),
                    candidate.periodViews(),
                    candidate.featured(),
                    candidate.movie()
            ));
        }
        return List.copyOf(result);
    }

    /**
     * Ghi nhan heartbeat xem truc tiep (TTL 90s) tren Redis ZSET, fallback bo nho co tran.
     */
    public long recordHeartbeat(String provider, String slug, String viewerKey) {
        if (slug == null || slug.isBlank() || viewerKey == null || viewerKey.isBlank()) {
            return 0L;
        }
        String cleanProvider = normalizeProvider(provider);
        String cleanSlug = slug.trim();
        String movieKey = cleanProvider + ":" + cleanSlug;
        String cleanViewer = viewerKey.trim();
        long now = System.currentTimeMillis();
        long cutoff = now - PRESENCE_TTL_MS;

        StringRedisTemplate redis = presenceRedis();
        if (redis != null) {
            try {
                String zsetKey = PRESENCE_MOVIE_PREFIX + movieKey;
                redis.opsForZSet().add(zsetKey, cleanViewer, now);
                redis.opsForZSet().removeRangeByScore(zsetKey, Double.NEGATIVE_INFINITY, cutoff);
                redis.expire(zsetKey, PRESENCE_REDIS_EXPIRE);
                redis.opsForZSet().add(PRESENCE_INDEX_KEY, movieKey, now);
                redis.opsForZSet().removeRangeByScore(PRESENCE_INDEX_KEY, Double.NEGATIVE_INFINITY, cutoff);
                redis.expire(PRESENCE_INDEX_KEY, PRESENCE_REDIS_EXPIRE);
                Long count = redis.opsForZSet().zCard(zsetKey);
                return count != null ? count : 0L;
            } catch (RuntimeException ex) {
                log.debug("[movie-views] Presence Redis loi ghi heartbeat {}: {}", movieKey, ex.getMessage());
            }
        }

        return recordHeartbeatInMemory(movieKey, cleanViewer, now, cutoff);
    }

    /**
     * Lay so luong nguoi dang xem truc tiep cua mot phim trong cua so TTL 90s.
     */
    public long getActiveWatchers(String provider, String slug) {
        if (slug == null || slug.isBlank()) {
            return 0L;
        }
        String movieKey = normalizeProvider(provider) + ":" + slug.trim();
        long cutoff = System.currentTimeMillis() - PRESENCE_TTL_MS;

        StringRedisTemplate redis = presenceRedis();
        if (redis != null) {
            try {
                String zsetKey = PRESENCE_MOVIE_PREFIX + movieKey;
                redis.opsForZSet().removeRangeByScore(zsetKey, Double.NEGATIVE_INFINITY, cutoff);
                Long count = redis.opsForZSet().zCard(zsetKey);
                return count != null ? count : 0L;
            } catch (RuntimeException ex) {
                log.debug("[movie-views] Presence Redis loi doc watchers {}: {}", movieKey, ex.getMessage());
            }
        }

        ConcurrentHashMap<String, Long> viewers = inMemoryPresence.get(movieKey);
        if (viewers == null) {
            return 0L;
        }
        viewers.entrySet().removeIf(e -> e.getValue() == null || e.getValue() <= cutoff);
        if (viewers.isEmpty()) {
            inMemoryPresence.remove(movieKey, viewers);
            return 0L;
        }
        return viewers.size();
    }

    /**
     * Tra ve danh sach phim dang co nguoi xem truc tiep (chi phim co activeWatchers > 0),
     * sap xep giam dan theo so nguoi xem.
     */
    public List<LiveMovieItem> getLiveMovies(int limit) {
        int safeLimit = Math.min(MAX_TRENDING_LIMIT, Math.max(1, limit));
        long cutoff = System.currentTimeMillis() - PRESENCE_TTL_MS;
        Map<String, Long> activeCounts = collectActivePresenceCounts(safeLimit, cutoff);
        if (activeCounts.isEmpty()) {
            return List.of();
        }

        Map<String, MovieOverride> overrides = loadOverridesSafely();
        List<LiveCandidate> candidates = new ArrayList<>();
        for (Map.Entry<String, Long> entry : activeCounts.entrySet()) {
            String movieKey = entry.getKey();
            long watchers = entry.getValue() != null ? entry.getValue() : 0L;
            if (watchers <= 0L || isHidden(overrides, movieKey)) {
                continue;
            }
            TrackedMovie tracked = state.movies().get(movieKey);
            MovieSummary summary = tracked != null ? tracked.movie() : null;
            if (summary == null) {
                int colon = movieKey.indexOf(':');
                if (colon > 0 && colon < movieKey.length() - 1) {
                    summary = fetchSummarySafely(
                            normalizeProvider(movieKey.substring(0, colon)),
                            movieKey.substring(colon + 1));
                }
            }
            if (summary == null) {
                continue;
            }
            candidates.add(new LiveCandidate(
                    watchers,
                    tracked != null ? tracked.totalViews() : 0L,
                    tracked != null ? tracked.lastViewedAtMs() : 0L,
                    summary
            ));
        }

        if (candidates.isEmpty()) {
            return List.of();
        }
        candidates.sort(Comparator
                .comparingLong(LiveCandidate::activeWatchers).reversed()
                .thenComparing(Comparator.comparingLong(LiveCandidate::totalViews).reversed())
                .thenComparing(Comparator.comparingLong(LiveCandidate::lastViewedAtMs).reversed()));

        int resultSize = Math.min(safeLimit, candidates.size());
        List<LiveMovieItem> result = new ArrayList<>(resultSize);
        for (int i = 0; i < resultSize; i++) {
            LiveCandidate c = candidates.get(i);
            result.add(new LiveMovieItem(i + 1, c.activeWatchers(), c.totalViews(), c.movie()));
        }
        return List.copyOf(result);
    }

    private StringRedisTemplate presenceRedis() {
        if (presenceRedisProvider != null) {
            return presenceRedisProvider.getIfAvailable();
        }
        return null;
    }

    private long recordHeartbeatInMemory(String movieKey, String viewerKey, long now, long cutoff) {
        if (inMemoryPresence.size() >= MAX_PRESENCE_MOVIES && !inMemoryPresence.containsKey(movieKey)) {
            pruneInMemoryPresence(cutoff);
            if (inMemoryPresence.size() >= MAX_PRESENCE_MOVIES) {
                evictOldestPresenceMovie();
            }
        }
        ConcurrentHashMap<String, Long> viewers = inMemoryPresence.computeIfAbsent(
                movieKey, k -> new ConcurrentHashMap<>());
        if (viewers.size() >= MAX_PRESENCE_VIEWERS_PER_MOVIE && !viewers.containsKey(viewerKey)) {
            viewers.entrySet().removeIf(e -> e.getValue() == null || e.getValue() <= cutoff);
            if (viewers.size() >= MAX_PRESENCE_VIEWERS_PER_MOVIE) {
                return viewers.size();
            }
        }
        viewers.put(viewerKey, now);
        viewers.entrySet().removeIf(e -> e.getValue() == null || e.getValue() <= cutoff);
        return viewers.size();
    }

    private void pruneInMemoryPresence(long cutoff) {
        inMemoryPresence.forEach((key, viewers) -> {
            viewers.entrySet().removeIf(e -> e.getValue() == null || e.getValue() <= cutoff);
            if (viewers.isEmpty()) {
                inMemoryPresence.remove(key, viewers);
            }
        });
    }

    private void evictOldestPresenceMovie() {
        String oldestKey = null;
        long oldestTs = Long.MAX_VALUE;
        for (Map.Entry<String, ConcurrentHashMap<String, Long>> entry : inMemoryPresence.entrySet()) {
            long maxTs = 0L;
            for (Long ts : entry.getValue().values()) {
                if (ts != null && ts > maxTs) {
                    maxTs = ts;
                }
            }
            if (maxTs < oldestTs) {
                oldestTs = maxTs;
                oldestKey = entry.getKey();
            }
        }
        if (oldestKey != null) {
            inMemoryPresence.remove(oldestKey);
        }
    }

    private Map<String, Long> collectActivePresenceCounts(int safeLimit, long cutoff) {
        StringRedisTemplate redis = presenceRedis();
        if (redis != null) {
            try {
                redis.opsForZSet().removeRangeByScore(PRESENCE_INDEX_KEY, Double.NEGATIVE_INFINITY, cutoff);
                long scanLimit = Math.max(safeLimit * 3L, 48L);
                Set<String> keys = redis.opsForZSet().reverseRange(PRESENCE_INDEX_KEY, 0, scanLimit - 1);
                if (keys == null || keys.isEmpty()) {
                    return Map.of();
                }
                Map<String, Long> counts = new LinkedHashMap<>();
                for (String movieKey : keys) {
                    if (movieKey == null || movieKey.isBlank()) {
                        continue;
                    }
                    String zsetKey = PRESENCE_MOVIE_PREFIX + movieKey;
                    redis.opsForZSet().removeRangeByScore(zsetKey, Double.NEGATIVE_INFINITY, cutoff);
                    Long count = redis.opsForZSet().zCard(zsetKey);
                    if (count != null && count > 0L) {
                        counts.put(movieKey, count);
                    } else {
                        redis.opsForZSet().remove(PRESENCE_INDEX_KEY, movieKey);
                    }
                }
                return counts;
            } catch (RuntimeException ex) {
                log.debug("[movie-views] Presence Redis loi doc danh sach live: {}", ex.getMessage());
            }
        }

        pruneInMemoryPresence(cutoff);
        if (inMemoryPresence.isEmpty()) {
            return Map.of();
        }
        Map<String, Long> counts = new LinkedHashMap<>();
        inMemoryPresence.forEach((movieKey, viewers) -> {
            long size = viewers.size();
            if (size > 0L) {
                counts.put(movieKey, size);
            }
        });
        return counts;
    }

    public record LiveMovieItem(int rank, long activeWatchers, long totalViews, MovieSummary movie) {}

    public record SiteViewerWatchRankView(
            int rank,
            String tier,
            String color,
            String userId,
            String handle,
            String displayName,
            String avatarUrl,
            long watchSeconds,
            double watchHours,
            boolean vipActive,
            String communityRole
    ) {}

    private record SiteViewerWatchFile(Map<String, Map<String, Long>> dailySeconds) {}

    /**
     * Ghi nhan so giay xem that cua mot nguoi xem trang chinh tu heartbeat (co chong gian lan).
     */
    public void recordViewerWatchSeconds(String userId, int deltaSeconds) {
        if (!isEligibleViewerId(userId)) {
            return;
        }
        String cleanUserId = userId.trim();
        int clampedDelta = Math.min(MAX_WATCH_DELTA_SEC, Math.max(MIN_WATCH_DELTA_SEC, deltaSeconds));
        long now = System.currentTimeMillis();

        if (lastViewerTickMs.size() >= MAX_WATCH_TICK_ENTRIES) {
            lastViewerTickMs.entrySet().removeIf(e -> e.getValue() == null || now - e.getValue() > 60_000L);
        }
        boolean[] accepted = {false};
        lastViewerTickMs.compute(cleanUserId, (k, prev) -> {
            if (prev != null && now - prev < MIN_WATCH_TICK_GAP_MS) {
                return prev;
            }
            accepted[0] = true;
            return now;
        });
        if (!accepted[0]) {
            return;
        }

        ensureViewerWatchLoaded();
        String todayKey = LocalDate.now(VN_ZONE).toString();
        viewerWatchDaily
                .computeIfAbsent(todayKey, k -> new ConcurrentHashMap<>())
                .merge(cleanUserId, (long) clampedDelta, Long::sum);
        viewerWatchDirty.set(true);

        long lastFlush = lastViewerWatchFlushMs.get();
        if (now - lastFlush >= WATCH_FLUSH_INTERVAL_MS
                && lastViewerWatchFlushMs.compareAndSet(lastFlush, now)) {
            flushViewerWatchHoursIfDirty();
        }
    }

    /**
     * Tra ve bang xep hang nguoi xem nhieu gio nhat tren trang chinh (du lieu that tu heartbeat).
     */
    public List<SiteViewerWatchRankView> getTopViewersByWatchHours(String window, int limit) {
        ensureViewerWatchLoaded();
        int safeLimit = Math.min(MAX_VIEWER_RANK_LIMIT, Math.max(1, limit));
        String normWindow = normalizeWatchWindow(window);
        LocalDate today = LocalDate.now(VN_ZONE);
        LocalDate minDate = switch (normWindow) {
            case "day" -> today;
            case "week" -> today.minusDays(6);
            case "month" -> today.minusDays(29);
            default -> null;
        };

        Map<String, Long> totals = new HashMap<>();
        for (Map.Entry<String, ConcurrentHashMap<String, Long>> dayEntry : viewerWatchDaily.entrySet()) {
            if (minDate != null) {
                LocalDate bucketDate = parseLocalDateSafe(dayEntry.getKey());
                if (bucketDate == null || bucketDate.isBefore(minDate) || bucketDate.isAfter(today)) {
                    continue;
                }
            }
            ConcurrentHashMap<String, Long> dayUsers = dayEntry.getValue();
            if (dayUsers == null || dayUsers.isEmpty()) {
                continue;
            }
            for (Map.Entry<String, Long> ue : dayUsers.entrySet()) {
                long sec = ue.getValue() != null ? ue.getValue() : 0L;
                if (sec > 0L && isEligibleViewerId(ue.getKey())) {
                    totals.merge(ue.getKey(), sec, Long::sum);
                }
            }
        }
        if (totals.isEmpty()) {
            return List.of();
        }

        List<Map.Entry<String, Long>> sorted = new ArrayList<>(totals.entrySet());
        sorted.sort(Comparator.<Map.Entry<String, Long>>comparingLong(Map.Entry::getValue).reversed()
                .thenComparing(Map.Entry::getKey));

        ViewerAuthService auth = viewerAuthProvider != null ? viewerAuthProvider.getIfAvailable() : null;
        Map<String, ViewerAccount> accountById = new HashMap<>();
        if (auth != null) {
            for (ViewerAccount acc : auth.snapshotAccounts()) {
                if (acc != null && acc.id() != null && !acc.id().isBlank()) {
                    accountById.put(acc.id(), acc);
                }
            }
        }
        AdminUsersService adminUsers = adminUsersProvider != null ? adminUsersProvider.getIfAvailable() : null;
        Map<String, String> handleByUser = new HashMap<>();
        AdultWarehouseStore adultStore = adultStoreProvider != null ? adultStoreProvider.getIfAvailable() : null;
        if (adultStore != null) {
            try {
                for (SocialProfileRecord sp : adultStore.snapshot().socialProfiles()) {
                    if (sp != null && sp.userId() != null && sp.handle() != null && !sp.handle().isBlank()) {
                        handleByUser.put(sp.userId(), sp.handle().trim());
                    }
                }
            } catch (RuntimeException ex) {
                log.debug("[movie-views] Bo qua loi doc socialProfiles: {}", ex.getMessage());
            }
        }

        int resultSize = Math.min(sorted.size(), safeLimit);
        List<SiteViewerWatchRankView> result = new ArrayList<>(resultSize);
        for (int i = 0; i < resultSize; i++) {
            Map.Entry<String, Long> item = sorted.get(i);
            String uid = item.getKey();
            long watchSeconds = Math.max(0L, item.getValue());
            double watchHours = Math.round((watchSeconds / 3600.0) * 100.0) / 100.0;
            int rank = i + 1;
            String tier = rank == 1 ? "top1" : (rank == 2 ? "top2" : (rank == 3 ? "top3" : "normal"));
            String color = rank == 1 ? COLOR_TOP1 : (rank == 2 ? COLOR_TOP2 : (rank == 3 ? COLOR_TOP3 : null));

            ViewerAccount acc = accountById.get(uid);
            String handle = handleByUser.get(uid);
            String displayName = acc != null && acc.displayName() != null && !acc.displayName().isBlank()
                    ? acc.displayName()
                    : (handle != null ? "@" + handle : "Thành viên");
            String avatarUrl = acc != null ? acc.resolvedAvatarUrl() : "";
            ViewerProfileExtras extras = adminUsers != null ? adminUsers.resolveProfileExtras(uid) : null;
            boolean vipActive = extras != null && extras.vipActive();
            String communityRole = extras != null && extras.communityRole() != null ? extras.communityRole() : "";

            result.add(new SiteViewerWatchRankView(
                    rank, tier, color, uid, handle, displayName, avatarUrl,
                    watchSeconds, watchHours, vipActive, communityRole
            ));
        }
        return List.copyOf(result);
    }

    private Path siteViewerWatchFile() {
        Path sourcesPath = Path.of(adminProperties.sourcesFile()).toAbsolutePath();
        Path parent = sourcesPath.getParent();
        return (parent != null ? parent : Path.of("data").toAbsolutePath()).resolve(SITE_VIEWER_WATCH_FILE);
    }

    private void ensureViewerWatchLoaded() {
        if (viewerWatchLoaded) {
            return;
        }
        synchronized (viewerWatchLock) {
            if (viewerWatchLoaded) {
                return;
            }
            Path file = siteViewerWatchFile();
            if (Files.exists(file)) {
                try {
                    SiteViewerWatchFile parsed = mapper.readValue(file.toFile(), SiteViewerWatchFile.class);
                    if (parsed != null && parsed.dailySeconds() != null) {
                        for (Map.Entry<String, Map<String, Long>> dayEntry : parsed.dailySeconds().entrySet()) {
                            String dateKey = dayEntry.getKey();
                            if (parseLocalDateSafe(dateKey) == null || dayEntry.getValue() == null) {
                                continue;
                            }
                            ConcurrentHashMap<String, Long> map = new ConcurrentHashMap<>();
                            for (Map.Entry<String, Long> ue : dayEntry.getValue().entrySet()) {
                                if (isEligibleViewerId(ue.getKey()) && ue.getValue() != null && ue.getValue() > 0L) {
                                    map.put(ue.getKey().trim(), ue.getValue());
                                }
                            }
                            if (!map.isEmpty()) {
                                viewerWatchDaily.put(dateKey, map);
                            }
                        }
                        pruneOldViewerWatchDays();
                    }
                } catch (RuntimeException ex) {
                    log.warn("[movie-views] Doc tep {} loi ({}), bat dau rong.", file, ex.getMessage());
                }
            }
            viewerWatchLoaded = true;
        }
    }

    @Scheduled(fixedDelay = 30_000L, initialDelay = 30_000L)
    @PreDestroy
    public void flushViewerWatchHoursIfDirty() {
        if (!viewerWatchDirty.getAndSet(false)) {
            return;
        }
        synchronized (viewerWatchLock) {
            pruneOldViewerWatchDays();
            Map<String, Map<String, Long>> snapshot = new LinkedHashMap<>();
            for (Map.Entry<String, ConcurrentHashMap<String, Long>> e : viewerWatchDaily.entrySet()) {
                if (e.getValue() != null && !e.getValue().isEmpty()) {
                    snapshot.put(e.getKey(), new LinkedHashMap<>(e.getValue()));
                }
            }
            try {
                String json = mapper.writeValueAsString(new SiteViewerWatchFile(snapshot));
                AtomicFiles.writeString(siteViewerWatchFile(), json);
                lastViewerWatchFlushMs.set(System.currentTimeMillis());
            } catch (IOException | RuntimeException ex) {
                viewerWatchDirty.set(true);
                log.warn("[movie-views] Ghi tep site-viewer-watch-hours.json loi: {}", ex.getMessage());
            }
        }
    }

    private void pruneOldViewerWatchDays() {
        LocalDate cutoff = LocalDate.now(VN_ZONE).minusDays(WATCH_RETENTION_DAYS);
        viewerWatchDaily.entrySet().removeIf(entry -> {
            LocalDate d = parseLocalDateSafe(entry.getKey());
            return d == null || d.isBefore(cutoff) || entry.getValue() == null || entry.getValue().isEmpty();
        });
    }

    private static boolean isEligibleViewerId(String userId) {
        if (userId == null || userId.isBlank()) {
            return false;
        }
        String trimmed = userId.trim();
        String lower = trimmed.toLowerCase(Locale.ROOT);
        if (lower.startsWith("guest") || lower.startsWith("anon")
                || lower.startsWith("ip:") || lower.startsWith("s:")) {
            return false;
        }
        return !AdultCreatorPersonas.isPersonaId(trimmed)
                && !AdultCreatorPersonas.isSystemUploaderId(trimmed);
    }

    private static String normalizeWatchWindow(String raw) {
        if (raw == null || raw.isBlank()) {
            return "all";
        }
        return switch (raw.trim().toLowerCase(Locale.ROOT)) {
            case "day", "today", "24h" -> "day";
            case "week", "7d" -> "week";
            case "month", "30d" -> "month";
            default -> "all";
        };
    }

    private static LocalDate parseLocalDateSafe(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return LocalDate.parse(raw.trim());
        } catch (RuntimeException ex) {
            return null;
        }
    }

    /** Tra ve ban chup cac phim da theo doi luot xem (khong goi nguon ngoai). */
    public List<TrackedMovie> snapshotTrackedMovies() {
        return List.copyOf(state.movies().values());
    }

    /**
     * Truy van danh sach phim co luot xem cao nhat trong kho, loc chat che theo
     * loai phim, the loai, quoc gia, nam phat hanh va nguon du lieu.
     */
    @SuppressWarnings("unchecked")
    public PageResponse<MovieSummary> queryMostViewed(String type,
                                                      String category,
                                                      String country,
                                                      Integer year,
                                                      String provider,
                                                      int page,
                                                      int limit) {
        int safePage = Math.max(1, page);
        int safeLimit = Math.min(MovieQuery.MAX_LIMIT, Math.max(1, limit));
        String normProvider = (provider == null || provider.isBlank() || "all".equalsIgnoreCase(provider.trim()))
                ? null
                : provider.trim().toLowerCase(Locale.ROOT);
        String normType = normalizeFilterType(type);
        String normCategory = normalizeTaxonomySlug(category);
        String normCountry = normalizeTaxonomySlug(country);
        long configVer = adminStateService != null ? adminStateService.configVersion() : 0L;
        MostViewedCacheKey key = new MostViewedCacheKey(
                normType, normCategory, normCountry, year, normProvider, safePage, safeLimit, configVer);
        return (PageResponse<MovieSummary>) Objects.requireNonNull(trendingCache.get(key,
                k -> computeMostViewed(normType, normCategory, normCountry, year, normProvider, safePage, safeLimit)));
    }

    private PageResponse<MovieSummary> computeMostViewed(String normType,
                                                         String normCategory,
                                                         String normCountry,
                                                         Integer year,
                                                         String normProvider,
                                                         int safePage,
                                                         int safeLimit) {
        Map<String, MovieOverride> overrides = loadOverridesSafely();

        List<TrackedMovie> matched = new ArrayList<>();
        for (TrackedMovie entry : state.movies().values()) {
            MovieSummary movie = entry.movie();
            if (movie == null || isHidden(overrides, entry.key())) {
                continue;
            }
            if (normProvider != null && !normProvider.equals(normalizeProvider(entry.provider()))) {
                continue;
            }
            if (!matchesFilterType(movie, normType)) {
                continue;
            }
            if (normCategory != null && !matchesTaxonomy(movie.categories(), normCategory)) {
                continue;
            }
            if (normCountry != null && !matchesTaxonomy(movie.countries(), normCountry)) {
                continue;
            }
            if (year != null && !year.equals(movie.year())) {
                continue;
            }
            matched.add(entry);
        }

        matched.sort(Comparator
                .comparingLong(TrackedMovie::totalViews).reversed()
                .thenComparing(Comparator.comparingLong(TrackedMovie::lastViewedAtMs).reversed()));

        List<MovieSummary> orderedAll = new ArrayList<>(matched.size() + safeLimit);
        Set<String> seenKeys = new HashSet<>();
        for (TrackedMovie tm : matched) {
            if (tm.movie() != null && seenKeys.add(tm.key())) {
                orderedAll.add(tm.movie());
            }
        }

        String responseProvider = normProvider != null ? normProvider : "kkphim";
        long reportedTotal = orderedAll.size();

        // Bo sung phim khop 100% bo loc tu MovieService neu luot xem thuc te trong kho chua lap day trang.
        int needed = safePage * safeLimit;
        if (orderedAll.size() < needed && movieService != null) {
            try {
                PageResponse<MovieSummary> fill = fetchFilteredFillPage(
                        responseProvider, normType, normCategory, normCountry, year, safePage, safeLimit);
                if (fill != null) {
                    if (fill.meta() != null && fill.meta().totalItems() > reportedTotal) {
                        reportedTotal = fill.meta().totalItems();
                    }
                    List<MovieSummary> verifiedFill = movieService.verifyMatchesFilter(
                            fill.items(), normCategory, normCountry, year, normType);
                    for (MovieSummary item : verifiedFill) {
                        if (item == null || item.slug() == null || item.slug().isBlank()) continue;
                        String itemProv = normalizeProvider(item.provider());
                        String k = itemProv + ":" + item.slug().trim();
                        if (!isHidden(overrides, k) && seenKeys.add(k)) {
                            orderedAll.add(item);
                        }
                    }
                }
            } catch (RuntimeException ex) {
                log.debug("[movie-views] Bo qua loi backfill most_viewed: {}", ex.getMessage());
            }
        }

        int from = (safePage - 1) * safeLimit;
        List<MovieSummary> pageItems = from >= orderedAll.size()
                ? List.of()
                : List.copyOf(orderedAll.subList(from, Math.min(from + safeLimit, orderedAll.size())));
        return PageResponse.of(pageItems, PageMeta.of(safePage, safeLimit, Math.max(reportedTotal, orderedAll.size())), responseProvider);
    }

    private PageResponse<MovieSummary> fetchFilteredFillPage(String provider,
                                                             String normType,
                                                             String normCategory,
                                                             String normCountry,
                                                             Integer year,
                                                             int page,
                                                             int limit) {
        MovieQuery q = new MovieQuery(page, limit, normCategory, normCountry, year, "modified.time", "desc");
        if (normType != null && !"all".equals(normType) && !"latest".equals(normType)) {
            return movieService.listByType(provider, com.rapphim.warehouse.dto.ListType.from(normType), q);
        }
        if (normCategory != null) {
            return movieService.listByCategory(provider, normCategory, q);
        }
        if (normCountry != null) {
            return movieService.listByCountry(provider, normCountry, q);
        }
        if (year != null) {
            return movieService.listByYear(provider, year, q);
        }
        return movieService.latest(provider, q);
    }

    /**
     * Hop nhat danh sach Top 10 Bo Phim Hay Nhat tu cau hinh ghim trong Studio
     * va tu dong bu luot xem thuc te neu che do la hybrid_auto.
     */
    @PreDestroy
    void shutdownTop10Executor() {
        top10Executor.shutdownNow();
    }

    /**
     * Giai quyet danh sach Top 10 Bo Phim Hay Nhat ket hop pin thu cong + tu dong tu trending,
     * duoc cache 60s theo cau hinh Studio va configVersion.
     */
    public Top10Response resolveTop10() {
        AdminStudioService studioSvc = studioProvider != null ? studioProvider.getIfAvailable() : null;
        FeaturedTop10Config cfg = studioSvc != null && studioSvc.publicStudio() != null && studioSvc.publicStudio().top10() != null
                ? studioSvc.publicStudio().top10()
                : FeaturedTop10Config.defaults();
        if (!cfg.enabled()) {
            return new Top10Response(false, cfg.title(), cfg.subtitle(), cfg.fillMode(), List.of());
        }
        long configVer = adminStateService != null ? adminStateService.configVersion() : 0L;
        return Objects.requireNonNull(top10Cache.get(
                new Top10CacheKey(cfg, configVer),
                k -> computeTop10(cfg)));
    }

    private Top10Response computeTop10(FeaturedTop10Config cfg) {
        Map<String, MovieOverride> overrides = loadOverridesSafely();
        List<Top10ResolvedItem> resolved = new ArrayList<>(10);
        Set<String> seenKeys = new HashSet<>();

        List<Top10PinItem> pins = cfg.items() != null
                ? cfg.items().stream().filter(Top10PinItem::enabled).sorted(Comparator.comparingInt(Top10PinItem::rank)).toList()
                : List.of();

        List<Top10PinItem> activePins = new ArrayList<>();
        for (Top10PinItem pin : pins) {
            if (activePins.size() >= 10) break;
            String normProv = normalizeProvider(pin.provider());
            String cleanSlug = pin.slug().trim();
            String key = normProv + ":" + cleanSlug;
            if (!seenKeys.add(key) || isHidden(overrides, key)) continue;
            activePins.add(pin);
        }

        Map<String, CompletableFuture<MovieSummary>> missingLookups = new LinkedHashMap<>();
        for (Top10PinItem pin : activePins) {
            String normProv = normalizeProvider(pin.provider());
            String cleanSlug = pin.slug().trim();
            String key = normProv + ":" + cleanSlug;
            TrackedMovie tracked = state.movies().get(key);
            if (tracked == null || tracked.movie() == null) {
                missingLookups.put(key, CompletableFuture.supplyAsync(
                        () -> fetchSummarySafely(normProv, cleanSlug), top10Executor));
            }
        }

        for (Top10PinItem pin : activePins) {
            String normProv = normalizeProvider(pin.provider());
            String cleanSlug = pin.slug().trim();
            String key = normProv + ":" + cleanSlug;
            TrackedMovie tracked = state.movies().get(key);
            MovieSummary summary = (tracked != null && tracked.movie() != null)
                    ? tracked.movie()
                    : missingLookups.get(key).join();
            if (summary == null) continue;

            resolved.add(new Top10ResolvedItem(
                    resolved.size() + 1,
                    true,
                    pin.customNote(),
                    tracked != null ? tracked.totalViews() : 0L,
                    summary
            ));
        }

        if (!"pinned_only".equals(cfg.fillMode()) && resolved.size() < 10) {
            List<TrendingMovieItem> pool = trending("all", "all", 24);
            for (TrendingMovieItem item : pool) {
                if (resolved.size() >= 10) break;
                if (item.movie() == null || item.movie().slug() == null) continue;
                String p = normalizeProvider(item.movie().provider());
                String key = p + ":" + item.movie().slug().trim();
                if (!seenKeys.add(key) || isHidden(overrides, key)) continue;
                resolved.add(new Top10ResolvedItem(
                        resolved.size() + 1,
                        false,
                        "",
                        item.views(),
                        item.movie()
                ));
            }
        }

        return new Top10Response(true, cfg.title(), cfg.subtitle(), cfg.fillMode(), List.copyOf(resolved));
    }

    public record Top10ResolvedItem(int rank, boolean pinned, String note, long views, MovieSummary movie) {}

    public record Top10Response(boolean enabled, String title, String subtitle, String fillMode, List<Top10ResolvedItem> items) {}

    // ------------------------------------------------------------------ fallback & xep hang

    private void appendFallbackCandidates(String normType,
                                          int limit,
                                          Map<String, MovieOverride> overrides,
                                          Set<String> includedKeys,
                                          List<RankedCandidate> combined) {
        PageResponse<MovieSummary> fallbackPage = fetchFallbackSafely(normType, limit);
        if (fallbackPage == null || fallbackPage.items() == null || fallbackPage.items().isEmpty()) {
            return;
        }

        List<MovieSummary> candidates = new ArrayList<>();
        for (MovieSummary item : fallbackPage.items()) {
            if (item == null || item.slug() == null || item.slug().isBlank()) {
                continue;
            }
            String key = normalizeProvider(item.provider()) + ":" + item.slug().trim();
            if (includedKeys.contains(key) || isHidden(overrides, key)) {
                continue;
            }
            if (!matchesType(item.type(), normType)) {
                continue;
            }
            candidates.add(item);
        }

        candidates.sort((a, b) -> {
            String keyA = normalizeProvider(a.provider()) + ":" + a.slug().trim();
            String keyB = normalizeProvider(b.provider()) + ":" + b.slug().trim();
            int featCmp = Boolean.compare(isFeatured(overrides, keyB), isFeatured(overrides, keyA));
            if (featCmp != 0) {
                return featCmp;
            }
            double scoreA = a.tmdb() != null && a.tmdb().voteAverage() != null ? a.tmdb().voteAverage() : -1.0;
            double scoreB = b.tmdb() != null && b.tmdb().voteAverage() != null ? b.tmdb().voteAverage() : -1.0;
            return Double.compare(scoreB, scoreA);
        });

        for (MovieSummary item : candidates) {
            if (combined.size() >= limit) {
                break;
            }
            String key = normalizeProvider(item.provider()) + ":" + item.slug().trim();
            if (includedKeys.add(key)) {
                combined.add(new RankedCandidate(0L, 0L, isFeatured(overrides, key), item));
            }
        }
    }

    private MovieSummary fetchSummarySafely(String provider, String slug) {
        try {
            MovieDetail detail = movieService.findBySlug(provider, slug);
            return detail != null ? MovieSummary.from(detail) : null;
        } catch (RuntimeException ex) {
            log.debug("[movie-views] Khong lay duoc chi tiet {}:{} ({})", provider, slug, ex.getMessage());
            return null;
        }
    }

    private PageResponse<MovieSummary> fetchFallbackSafely(String normType, int limit) {
        try {
            if ("all".equals(normType)) {
                return movieService.latest("kkphim", MovieQuery.of(1, limit));
            }
            return movieService.listByType("kkphim", ListType.from(normType), MovieQuery.of(1, limit));
        } catch (RuntimeException ex) {
            log.warn("[movie-views] Loi goi nguon du phong cho trending ({}): {}", normType, ex.getMessage());
            return null;
        }
    }

    private Map<String, MovieOverride> loadOverridesSafely() {
        try {
            PublicSitePayload payload = adminStateService.publicSitePayload();
            return payload != null && payload.movieOverrides() != null ? payload.movieOverrides() : Map.of();
        } catch (RuntimeException ex) {
            log.debug("[movie-views] Khong doc duoc movieOverrides: {}", ex.getMessage());
            return Map.of();
        }
    }

    // ------------------------------------------------------------------ luu tru nguyen tu

    private Path stateFile() {
        Path sourcesPath = Path.of(adminProperties.sourcesFile()).toAbsolutePath();
        Path parent = sourcesPath.getParent();
        return (parent != null ? parent : Path.of("data").toAbsolutePath()).resolve("movie-views.json");
    }

    public synchronized void reloadFromDisk() {
        this.recentViews.clear();
        trendingCache.invalidateAll();
        this.state = loadOrDefault();
    }

    /** Xoa sach toan bo luot xem phim va ghi trang thai rong xuong dia. */
    public synchronized void resetAllViews() {
        this.recentViews.clear();
        top10Cache.invalidateAll();
        trendingCache.invalidateAll();
        persistAndSwap(PersistedMovieViews.defaults());
    }

    /**
     * Xoa cac ban ghi luot xem cu cua mot nguon khong con nam trong tap slug hop le.
     * Ho tro gom nhom cac bi danh cu cua kho phim ngan (phimngan, meophim.com-s6, phim-ngan).
     */
    public synchronized int purgeStaleByProvider(String provider, Set<String> validSlugs) {
        if (provider == null || provider.isBlank()) {
            return 0;
        }
        String targetProvider = normalizeProvider(provider);
        Set<String> normalizedValid = new HashSet<>();
        if (validSlugs != null) {
            for (String s : validSlugs) {
                if (s != null && !s.isBlank()) {
                    normalizedValid.add(s.trim().toLowerCase(Locale.ROOT));
                }
            }
        }

        Map<String, TrackedMovie> current = state.movies();
        if (current.isEmpty()) {
            return 0;
        }
        Map<String, TrackedMovie> nextMovies = new LinkedHashMap<>(current.size());
        int removed = 0;
        for (Map.Entry<String, TrackedMovie> entry : current.entrySet()) {
            TrackedMovie tm = entry.getValue();
            if (tm == null) {
                continue;
            }
            if (matchesPurgeProvider(tm.provider(), targetProvider)) {
                String cleanSlug = tm.slug() == null ? "" : tm.slug().trim().toLowerCase(Locale.ROOT);
                if (!normalizedValid.contains(cleanSlug)) {
                    removed++;
                    continue;
                }
            }
            nextMovies.put(entry.getKey(), tm);
        }
        if (removed > 0) {
            top10Cache.invalidateAll();
            trendingCache.invalidateAll();
            persistAndSwap(new PersistedMovieViews(Collections.unmodifiableMap(nextMovies)));
        }
        return removed;
    }

    private static boolean matchesPurgeProvider(String entryProvider, String targetProvider) {
        String normEntry = normalizeProvider(entryProvider);
        if (isShortDramaProviderAlias(targetProvider)) {
            return isShortDramaProviderAlias(normEntry);
        }
        return normEntry.equals(targetProvider);
    }

    private static boolean isShortDramaProviderAlias(String normProvider) {
        return "phimngan".equals(normProvider)
                || "meophim.com-s6".equals(normProvider)
                || "phim-ngan".equals(normProvider);
    }

    private PersistedMovieViews loadOrDefault() {
        Path path = stateFile();
        if (!Files.exists(path)) {
            return PersistedMovieViews.defaults();
        }
        try {
            PersistedMovieViews loaded = mapper.readValue(path.toFile(), PersistedMovieViews.class);
            return loaded == null ? PersistedMovieViews.defaults() : loaded.normalized();
        } catch (RuntimeException ex) {
            log.warn("[movie-views] Tep {} hong ({}), dung trang thai rong.", path, ex.getMessage());
            return PersistedMovieViews.defaults();
        }
    }

    @PostConstruct
    public synchronized void initFromAppDb() {
        if (appDbStore == null || !appDbStore.isEnabled()) return;
        List<MovieViewRow> rows = appDbStore.loadMovieViews();
        if (!rows.isEmpty() || appDbStore.isImported("movie-views.json")) {
            Map<String, TrackedMovie> map = new LinkedHashMap<>(rows.size());
            for (MovieViewRow row : rows) {
                try {
                    TrackedMovie m = mapper.readValue(row.payloadJson(), TrackedMovie.class);
                    if (m != null) map.put(row.movieKey(), m);
                } catch (RuntimeException ex) {
                    log.warn("[movie-views] Bo qua dong loi trong PG '{}': {}", row.movieKey(), ex.getMessage());
                }
            }
            this.state = new PersistedMovieViews(Collections.unmodifiableMap(map));
            trendingCache.invalidateAll();
            log.info("[movie-views] Da nap {} phim tu PostgreSQL (schema app).", map.size());
        } else {
            writeMovieViewsToDb(this.state);
            appDbStore.recordImport("movie-views.json",
                    AppDbStore.sha256Hex(mapper.writeValueAsString(this.state)),
                    this.state.movies().size());
            log.info("[movie-views] Da import {} phim tu JSON sang PostgreSQL.", this.state.movies().size());
        }
    }

    private void writeMovieViewsToDb(PersistedMovieViews target) {
        List<MovieViewRow> rows = new ArrayList<>(target.movies().size());
        for (Map.Entry<String, TrackedMovie> entry : target.movies().entrySet()) {
            TrackedMovie m = entry.getValue();
            if (entry.getKey() == null || m == null) continue;
            rows.add(new MovieViewRow(entry.getKey(), m.totalViews(), mapper.writeValueAsString(m)));
        }
        appDbStore.saveMovieViews(rows);
    }

    @Scheduled(fixedDelay = 30_000L, initialDelay = 30_000L)
    public synchronized void flushDirtyViewsIfNeeded() {
        boolean hasRedis = appRedis != null && appRedis.isEnabled();
        Map<String, Long> drained = hasRedis
                ? appRedis.drainHashDeltas(AppRedisService.KEY_MOVIE_VIEWS_DIRTY)
                : Map.of();
        boolean wasDirty = viewsDirty.getAndSet(false);
        if (!wasDirty && drained.isEmpty()) {
            return;
        }
        // Chi cong delta tu Redis khi instance nay chua tu cap nhat RAM (tranh nhan doi don node)
        PersistedMovieViews target = (!wasDirty && !drained.isEmpty())
                ? applyRedisDeltas(this.state, drained)
                : this.state;
        if (!persistAndSwap(target)) {
            this.state = target;
            viewsDirty.set(true);
        }
        if (!wasDirty && !drained.isEmpty()) {
            trendingCache.invalidateAll();
        }
    }

    private PersistedMovieViews applyRedisDeltas(PersistedMovieViews current, Map<String, Long> deltas) {
        Map<String, TrackedMovie> nextMovies = new LinkedHashMap<>(current.movies());
        LocalDate today = LocalDate.now(VN_ZONE);
        String todayKey = today.toString();
        long now = System.currentTimeMillis();
        boolean changed = false;
        for (Map.Entry<String, Long> entry : deltas.entrySet()) {
            String movieKey = entry.getKey();
            long delta = entry.getValue() != null ? entry.getValue() : 0L;
            if (movieKey == null || movieKey.isBlank() || delta <= 0L) continue;
            TrackedMovie existing = nextMovies.get(movieKey);
            if (existing == null) {
                int colon = movieKey.indexOf(':');
                if (colon <= 0 || colon >= movieKey.length() - 1) continue;
                String prov = normalizeProvider(movieKey.substring(0, colon));
                String slug = movieKey.substring(colon + 1).trim();
                if (slug.isBlank()) continue;
                nextMovies.put(movieKey, new TrackedMovie(
                        movieKey, prov, slug, null, delta, Map.of(todayKey, delta), now));
            } else {
                Map<String, Long> nextDaily = pruneDailyCounts(existing.dailyCounts(), today);
                nextDaily.merge(todayKey, delta, Long::sum);
                nextMovies.put(movieKey, new TrackedMovie(
                        existing.key(), existing.provider(), existing.slug(), existing.movie(),
                        existing.totalViews() + delta, Collections.unmodifiableMap(nextDaily), now));
            }
            changed = true;
        }
        if (!changed) {
            return current;
        }
        pruneExcessMovies(nextMovies);
        return new PersistedMovieViews(Collections.unmodifiableMap(nextMovies));
    }

    private boolean persistAndSwap(PersistedMovieViews next) {
        if (appDbStore != null && appDbStore.isEnabled()) {
            try {
                writeMovieViewsToDb(next);
                this.state = next;
                return true;
            } catch (RuntimeException ex) {
                log.warn("[movie-views] Khong ghi duoc luot xem vao PostgreSQL: {}", ex.getMessage());
                return false;
            }
        }
        try {
            writeToDisk(next);
            this.state = next;
            return true;
        } catch (IOException ex) {
            log.warn("[movie-views] Khong ghi duoc tep luot xem: {}", ex.getMessage());
            return false;
        }
    }

    private void writeToDisk(PersistedMovieViews target) throws IOException {
        Path file = stateFile();
        Path dir = file.getParent();
        if (dir != null) {
            Files.createDirectories(dir);
        }
        Path temp = Files.createTempFile(dir, "movie-views", ".tmp");
        try {
            mapper.writeValue(temp.toFile(), target);
            try {
                Files.move(temp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException ex) {
                Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING);
            }
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    // ------------------------------------------------------------------ helpers

    private static Map<String, Long> pruneDailyCounts(Map<String, Long> existing, LocalDate today) {
        LocalDate cutoff = today.minusDays(DAILY_RETENTION_DAYS - 1L);
        Map<String, Long> cleaned = new LinkedHashMap<>();
        if (existing != null) {
            for (Map.Entry<String, Long> entry : existing.entrySet()) {
                if (entry.getKey() == null || entry.getValue() == null || entry.getValue() <= 0) {
                    continue;
                }
                try {
                    LocalDate date = LocalDate.parse(entry.getKey());
                    if (!date.isBefore(cutoff)) {
                        cleaned.put(entry.getKey(), entry.getValue());
                    }
                } catch (RuntimeException ignored) {
                    // Bo qua khoa ngay hong dinh dang
                }
            }
        }
        return cleaned;
    }

    private static void pruneExcessMovies(Map<String, TrackedMovie> movies) {
        if (movies.size() <= MAX_TRACKED_MOVIES) {
            return;
        }
        List<TrackedMovie> sorted = new ArrayList<>(movies.values());
        sorted.sort(Comparator
                .comparingLong(TrackedMovie::totalViews)
                .thenComparingLong(TrackedMovie::lastViewedAtMs));
        int toRemove = movies.size() - MAX_TRACKED_MOVIES;
        for (int i = 0; i < toRemove; i++) {
            movies.remove(sorted.get(i).key());
        }
    }

    private static long computePeriodViews(TrackedMovie entry, String window, LocalDate today) {
        if ("all".equals(window)) {
            return entry.totalViews();
        }
        if ("today".equals(window)) {
            return entry.dailyCounts().getOrDefault(today.toString(), 0L);
        }
        // "week": 7 ngay gan nhat tinh ca hom nay (Asia/Ho_Chi_Minh)
        LocalDate weekStart = today.minusDays(6);
        long sum = 0L;
        for (Map.Entry<String, Long> day : entry.dailyCounts().entrySet()) {
            if (day.getValue() == null || day.getValue() <= 0) {
                continue;
            }
            try {
                LocalDate date = LocalDate.parse(day.getKey());
                if (!date.isBefore(weekStart) && !date.isAfter(today)) {
                    sum += day.getValue();
                }
            } catch (RuntimeException ignored) {
                // Bo qua khoa ngay hong dinh dang
            }
        }
        return sum;
    }

    private static boolean matchesType(String movieType, String requestedType) {
        if ("all".equals(requestedType)) {
            return true;
        }
        if (movieType == null || movieType.isBlank()) {
            return false;
        }
        String norm = movieType.trim().toLowerCase(Locale.ROOT);
        return switch (requestedType) {
            case "phim-bo" -> "series".equals(norm) || "phim-bo".equals(norm);
            case "phim-le" -> "single".equals(norm) || "phim-le".equals(norm);
            case "hoat-hinh" -> "hoathinh".equals(norm) || "hoat-hinh".equals(norm);
            case "tv-shows" -> "tvshows".equals(norm) || "tv-shows".equals(norm);
            default -> true;
        };
    }

    private static boolean isHidden(Map<String, MovieOverride> overrides, String key) {
        MovieOverride ov = overrides.get(key);
        return ov != null && ov.hidden();
    }

    private static boolean isFeatured(Map<String, MovieOverride> overrides, String key) {
        MovieOverride ov = overrides.get(key);
        return ov != null && ov.featured();
    }

    private static MovieSummary sanitizeSnapshotImages(MovieSummary m) {
        if (m == null) {
            return null;
        }
        String cleanPoster = unwrapOpaqueImageUrl(m.posterUrl());
        String cleanThumb = unwrapOpaqueImageUrl(m.thumbUrl());
        if (Objects.equals(cleanPoster, m.posterUrl()) && Objects.equals(cleanThumb, m.thumbUrl())) {
            return m;
        }
        return new MovieSummary(
                m.id(), m.slug(), m.name(), m.originName(),
                cleanPoster, cleanThumb,
                m.year(), m.type(), m.quality(), m.lang(), m.time(), m.episodeCurrent(),
                m.categories(), m.countries(), m.tmdb(), m.imdb(), m.provider(), m.modifiedAt()
        );
    }

    /** Go bo lop /api/img/<base64url>.<sig> de khong luu chu ky HMAC tam thoi xuong movie-views.json. */
    private static String unwrapOpaqueImageUrl(String raw) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        if (!trimmed.startsWith("/api/img/")) {
            return raw;
        }
        String token = trimmed.substring("/api/img/".length());
        int qIdx = token.indexOf('?');
        if (qIdx >= 0) {
            token = token.substring(0, qIdx);
        }
        int dotIdx = token.indexOf('.');
        String payload = dotIdx > 0 ? token.substring(0, dotIdx) : token;
        if (payload.isEmpty()) {
            return raw;
        }
        try {
            String decoded = new String(Base64.getUrlDecoder().decode(payload), StandardCharsets.UTF_8);
            int pipeIdx = decoded.indexOf('|');
            if (pipeIdx > 0 && decoded.substring(0, pipeIdx).chars().allMatch(Character::isDigit)) {
                decoded = decoded.substring(pipeIdx + 1);
            }
            URI uri = URI.create(decoded);
            String scheme = uri.getScheme();
            if (scheme != null && ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))) {
                return uri.toString();
            }
            return raw;
        } catch (RuntimeException ex) {
            return raw;
        }
    }

    private static String normalizeProvider(String raw) {
        return (raw == null || raw.isBlank()) ? "kkphim" : raw.trim().toLowerCase(Locale.ROOT);
    }

    private static String normalizeClientIp(String raw) {
        return (raw == null || raw.isBlank()) ? "local" : raw.trim();
    }

    private static boolean matchesFilterType(MovieSummary movie, String normType) {
        if ("all".equals(normType)) {
            return true;
        }
        return switch (normType) {
            case "phim-vietsub" -> containsLangToken(movie.lang(), "vietsub");
            case "phim-thuyet-minh" -> containsLangToken(movie.lang(), "thuyet-minh");
            case "phim-long-tieng" -> containsLangToken(movie.lang(), "long-tieng");
            default -> matchesType(movie.type(), normType);
        };
    }

    private static boolean containsLangToken(String lang, String token) {
        String slug = ProviderSupport.slugify(lang);
        return slug != null && slug.contains(token);
    }

    private static boolean matchesTaxonomy(List<Taxonomy> list, String expectedSlug) {
        if (list == null || list.isEmpty()) {
            return false;
        }
        for (Taxonomy t : list) {
            if (t == null) continue;
            String slug = normalizeTaxonomySlug(t.slug());
            if (slug == null) {
                slug = normalizeTaxonomySlug(t.name());
            }
            if (expectedSlug.equals(slug)) {
                return true;
            }
        }
        return false;
    }

    private static String normalizeTaxonomySlug(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String slug = ProviderSupport.slugify(raw);
        return (slug == null || "all".equals(slug)) ? null : slug;
    }

    private static String normalizeFilterType(String raw) {
        if (raw == null || raw.isBlank()) {
            return "all";
        }
        String norm = raw.trim().toLowerCase(Locale.ROOT);
        return switch (norm) {
            case "phim-bo", "series" -> "phim-bo";
            case "phim-le", "single" -> "phim-le";
            case "hoat-hinh", "hoathinh" -> "hoat-hinh";
            case "tv-shows", "tvshows" -> "tv-shows";
            case "phim-vietsub" -> "phim-vietsub";
            case "phim-thuyet-minh" -> "phim-thuyet-minh";
            case "phim-long-tieng" -> "phim-long-tieng";
            default -> "all";
        };
    }

    private static String normalizeType(String raw) {
        if (raw == null || raw.isBlank()) {
            return "all";
        }
        String norm = raw.trim().toLowerCase(Locale.ROOT);
        return switch (norm) {
            case "phim-bo", "series" -> "phim-bo";
            case "phim-le", "single" -> "phim-le";
            case "hoat-hinh", "hoathinh" -> "hoat-hinh";
            case "tv-shows", "tvshows" -> "tv-shows";
            default -> "all";
        };
    }

    private static String normalizeWindow(String raw) {
        if (raw == null || raw.isBlank()) {
            return "all";
        }
        return switch (raw.trim().toLowerCase(Locale.ROOT)) {
            case "today" -> "today";
            case "week" -> "week";
            default -> "all";
        };
    }

    // ------------------------------------------------------------------ records

    private record Top10CacheKey(FeaturedTop10Config config, long configVersion) {}

    private record TrendingCacheKey(String type, String window, int limit, long configVersion, LocalDate day,
                                    boolean strict) {}

    private record LiveCandidate(long activeWatchers, long totalViews, long lastViewedAtMs, MovieSummary movie) {}

    private record MostViewedCacheKey(String type, String category, String country, Integer year,
                                      String provider, int page, int limit, long configVersion) {}

    private record TrackedRanked(TrackedMovie entry, long periodViews) {}

    private record RankedCandidate(long views, long periodViews, boolean featured, MovieSummary movie) {}

    public record TrackedMovie(
            String key,
            String provider,
            String slug,
            MovieSummary movie,
            long totalViews,
            Map<String, Long> dailyCounts,
            long lastViewedAtMs
    ) {
        TrackedMovie normalized() {
            Map<String, Long> cleanDaily = new LinkedHashMap<>();
            if (dailyCounts != null) {
                for (Map.Entry<String, Long> entry : dailyCounts.entrySet()) {
                    if (entry.getKey() != null && entry.getValue() != null && entry.getValue() > 0) {
                        cleanDaily.put(entry.getKey(), entry.getValue());
                    }
                }
            }
            String cleanProvider = normalizeProvider(provider);
            String cleanSlug = slug == null ? "" : slug.trim();
            String cleanKey = (key == null || key.isBlank()) ? (cleanProvider + ":" + cleanSlug) : key;
            return new TrackedMovie(
                    cleanKey,
                    cleanProvider,
                    cleanSlug,
                    sanitizeSnapshotImages(movie),
                    Math.max(0L, totalViews),
                    Collections.unmodifiableMap(cleanDaily),
                    Math.max(0L, lastViewedAtMs)
            );
        }
    }

    public record PersistedMovieViews(Map<String, TrackedMovie> movies) {
        static PersistedMovieViews defaults() {
            return new PersistedMovieViews(Map.of());
        }

        PersistedMovieViews normalized() {
            Map<String, TrackedMovie> clean = new LinkedHashMap<>();
            if (movies != null) {
                for (Map.Entry<String, TrackedMovie> entry : movies.entrySet()) {
                    if (entry.getKey() != null && entry.getValue() != null) {
                        TrackedMovie normalized = entry.getValue().normalized();
                        if (!normalized.slug().isBlank()) {
                            clean.put(normalized.key(), normalized);
                        }
                    }
                }
            }
            return new PersistedMovieViews(Collections.unmodifiableMap(clean));
        }
    }
}
