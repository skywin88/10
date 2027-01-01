package com.rapphim.warehouse.adult;

import com.rapphim.warehouse.adult.config.AdultProperties;
import com.rapphim.warehouse.adult.discovery.AdultDiscoveryService;
import com.rapphim.warehouse.adult.discovery.AdultDiscoveryService.CategoryCountView;
import com.rapphim.warehouse.adult.discovery.AdultDiscoveryService.CursorPageView;
import com.rapphim.warehouse.adult.discovery.AdultDiscoveryService.PublicVideoView;
import com.rapphim.warehouse.adult.discovery.AdultDiscoveryService.RecentSearchTerm;
import com.rapphim.warehouse.adult.model.AdultDomainModels.AdultDailyStatRecord;
import com.rapphim.warehouse.adult.model.AdultDomainModels.AdultVideoRecord;
import com.rapphim.warehouse.adult.model.AdultDomainModels.BannedTermRecord;
import com.rapphim.warehouse.adult.repo.AdultWarehouseStore;
import com.rapphim.warehouse.adult.settings.AdultSettingsService;
import com.rapphim.warehouse.adult.settings.AdultSettingsService.AdultSettingsPatch;
import com.rapphim.warehouse.config.AdminProperties;
import com.rapphim.warehouse.service.ViewerAuthService;
import com.rapphim.warehouse.service.ViewerAuthService.ViewerAccount;
import com.rapphim.warehouse.service.admin.AdminUsersService;
import com.rapphim.warehouse.service.admin.AdminUsersService.ViewerProfileExtras;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.redis.core.HashOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ZSetOperations;
import tools.jackson.databind.ObjectMapper;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

/**
 * Kiem thu toi uu cache catalog 18+: cache thu tu phan trang, TTL activeWatchers,
 * loai bo video vua an khoi slice da cache, va tra cuu O(1) resolveProfileExtras.
 */
class AdultCatalogPerformanceCacheTest {

    @TempDir
    Path tempDir;

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    @SuppressWarnings("unchecked")
    void catalogCachesOrderAndActiveWatchersAndFiltersUnpublishedSlice() throws Exception {
        Path dir = tempDir.resolve("adult-cache");
        Files.createDirectories(dir);
        AdultProperties adultProps = new AdultProperties(
                false, "catalog-cache-secret-32-chars-min!", "", "", "/phimhay",
                AdultProperties.Postgres.defaults(),
                AdultProperties.Redis.defaults(),
                AdultProperties.R2.defaults()
        );
        AdultWarehouseStore store = new AdultWarehouseStore(dir.resolve("adult-warehouse.json"), mapper);
        AdultSettingsService settings = new AdultSettingsService(
                dir.resolve("adult-settings.json"), mapper, adultProps);
        settings.updateSettings(new AdultSettingsPatch(
                true, true, true, true, null, null, null, null, null, null, null, null, null,
                null, null, null, null, null, null, null, null, null, null,
                null, null, null, null, null, null, null
        ));

        long v1 = seedVideo(store, "video-1", "2026-01-01T10:00:00Z", "PUBLISHED");
        long v2 = seedVideo(store, "video-2", "2026-01-02T10:00:00Z", "PUBLISHED");
        long v3 = seedVideo(store, "video-3", "2026-01-03T10:00:00Z", "PUBLISHED");
        String today = LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh")).toString();
        String yesterday = LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh")).minusDays(1).toString();
        store.write(m -> {
            m.dailyStats.add(new AdultDailyStatRecord(yesterday, v1, 50L, 0L, 0L, 0L, 0L));
            m.dailyStats.add(new AdultDailyStatRecord(today, v2, 10L, 0L, 0L, 0L, 0L));
            return null;
        });

        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        ZSetOperations<String, String> zset = mock(ZSetOperations.class);
        HashOperations<String, Object, Object> hash = mock(HashOperations.class);
        given(redis.opsForZSet()).willReturn(zset);
        given(redis.opsForHash()).willReturn(hash);
        given(zset.reverseRangeWithScores(anyString(), anyLong(), anyLong())).willReturn(Set.of());
        given(hash.entries(anyString())).willReturn(Map.of());

        AdultDiscoveryService discovery = new AdultDiscoveryService(
                store, settings, null, null, providerOf(() -> redis));
        try {
            CursorPageView<PublicVideoView> p1 = discovery.catalog(null, null, "new", null, null, 2);
            assertThat(p1.total()).isEqualTo(3L);
            assertThat(p1.hasMore()).isTrue();
            assertThat(p1.nextCursor()).isEqualTo("2");
            assertThat(p1.items()).extracting(PublicVideoView::id).containsExactly(v3, v2);

            // Trang 2 phai tai su dung cache activeWatchers (khong goi Redis ZREVRANGE them)
            CursorPageView<PublicVideoView> p2 = discovery.catalog(null, null, "new", null, p1.nextCursor(), 2);
            assertThat(p2.hasMore()).isFalse();
            assertThat(p2.items()).extracting(PublicVideoView::id).containsExactly(v1);
            verify(zset, times(1)).reverseRangeWithScores("adult:presence", 0, 49);

            // sort=views_week xep theo tong luot xem 7 ngay
            CursorPageView<PublicVideoView> week = discovery.catalog(null, null, "views_week", null, null, 3);
            assertThat(week.items()).extracting(PublicVideoView::id).containsExactly(v1, v2, v3);

            // Chuyen trang thai video sang PENDING_REVIEW (tong so ban ghi khong doi) -> khong duoc lo ra slice
            store.write(m -> {
                for (int i = 0; i < m.videos.size(); i++) {
                    AdultVideoRecord cur = m.videos.get(i);
                    if (cur.id() == v2) {
                        m.videos.set(i, new AdultVideoRecord(
                                cur.id(), cur.slug(), cur.type(), cur.title(), cur.description(),
                                cur.categorySlug(), cur.tags(), cur.uploaderUserId(), cur.sourceKind(),
                                "PENDING_REVIEW",
                                cur.durationSec(), cur.width(), cur.height(), cur.orientation(),
                                cur.fileSizeBytes(), cur.sha256Hash(), cur.rawKey(),
                                cur.privateHlsPrefix(), cur.publicHlsPrefix(), cur.posterUrl(),
                                cur.thumbUrl(), cur.previewUrl(), cur.hlsMasterUrl(), cur.customPoster(),
                                cur.candidatePosterKeys(), cur.segmentCount(), cur.privateToken(),
                                cur.uploadId(), cur.autoSubmitted(), cur.consentAdult18(),
                                cur.consentParticipants(), cur.consentRights(), cur.consentTerms(),
                                cur.moderationReason(), cur.moderationNotes(), cur.r2Fingerprint(),
                                cur.viewCount(), cur.likeCount(), cur.dislikeCount(), cur.commentCount(),
                                cur.publishedAt(), cur.createdAt(), cur.updatedAt(), cur.episodes(),
                                cur.visibility()
                        ));
                    }
                }
                return null;
            });
            // Chuyen trang thai video sang PENDING_REVIEW -> store.version() tang lam invalidate cache ngay lap tuc
            // nen trang 1 (limit=2) tra du [v3, v1] thay vi [v3] tu slice cu bi loc
            CursorPageView<PublicVideoView> afterHide = discovery.catalog(null, null, "new", null, null, 2);
            assertThat(afterHide.total()).isEqualTo(2L);
            assertThat(afterHide.items()).extracting(PublicVideoView::id).containsExactly(v3, v1);

            // Heartbeat lam thay doi so nguoi xem (0 -> 1) -> xoa cache activeWatchers
            given(zset.zCard("adult:presence:" + v3)).willReturn(1L);
            discovery.heartbeat(v3, "viewer-a");
            discovery.catalog(null, null, "new", null, null, 1);
            verify(zset, times(2)).reverseRangeWithScores("adult:presence", 0, 49);
        } finally {
            discovery.shutdown();
        }
    }

    @Test
    void adminUsersResolveProfileExtrasReadsFromIndexedCache() {
        AdminProperties props = new AdminProperties(
                null,
                tempDir.resolve("custom-sources.json").toString(),
                Duration.ofSeconds(5),
                Duration.ofSeconds(10)
        );
        ViewerAuthService auth = mock(ViewerAuthService.class);
        given(auth.snapshotAccounts()).willReturn(List.of());
        AdminUsersService users = new AdminUsersService(props, mapper, auth);

        assertThat(users.resolveProfileExtras("")).isEqualTo(ViewerProfileExtras.defaults());
        assertThat(users.resolveProfileExtras("missing")).isEqualTo(ViewerProfileExtras.defaults());

        ViewerAccount acc = new ViewerAccount(
                "uid-1", "u1@example.com", "User One", "blue", "hash", "2026-01-01T00:00:00Z");
        users.onViewerRegistered(acc, "127.0.0.1", "TestUA", "VN");
        users.grantVipByDays("uid-1", 30, "test", "admin");

        ViewerProfileExtras extras = users.resolveProfileExtras("uid-1");
        assertThat(extras.vipActive()).isTrue();
        assertThat(extras.tier()).isEqualTo("vip");
    }

    @Test
    void categoryInferenceCountsRecentSearchesAndVersionedCache() throws Exception {
        Path dir = tempDir.resolve("adult-discovery-extra");
        Files.createDirectories(dir);
        AdultProperties adultProps = new AdultProperties(
                false, "catalog-cache-secret-32-chars-min!", "", "", "/phimhay",
                AdultProperties.Postgres.defaults(),
                AdultProperties.Redis.defaults(),
                AdultProperties.R2.defaults()
        );
        AdultWarehouseStore store = new AdultWarehouseStore(dir.resolve("adult-warehouse.json"), mapper);
        AdultSettingsService settings = new AdultSettingsService(
                dir.resolve("adult-settings.json"), mapper, adultProps);
        settings.updateSettings(new AdultSettingsPatch(
                true, true, true, true, null, null, null, null, null, null, null, null, null,
                null, null, null, null, null, null, null, null, null, null,
                null, null, null, null, null, null, null
        ));

        long inferredId = store.write(m -> {
            long id = m.nextVideoId++;
            m.videos.add(new AdultVideoRecord(
                    id, "phim-chau-au-moi", "MOVIE_18", "Phim Châu Âu đặc sắc", "Desc", "", List.of(),
                    "uid-1", "r2_sync", "PUBLISHED",
                    600, 1920, 1080, "16:9", 1024L, null,
                    "", "", "adult-public/movie/phim-chau-au-moi/",
                    "poster.jpg", "", "", "index.m3u8",
                    false, List.of(), 1, "tok-" + id, "", true,
                    true, true, true, true, "", "", "",
                    0L, 0L, 0L, 0L, "2026-01-05T10:00:00Z", "2026-01-05T10:00:00Z", "2026-01-05T10:00:00Z", List.of(), "PUBLIC"
            ));
            long hId = m.nextVideoId++;
            m.videos.add(new AdultVideoRecord(
                    hId, "hentai-hoc-duong", "HENTAI", "Hentai 2D", "Desc", "hentai", List.of(),
                    "uid-1", "r2_sync", "PUBLISHED",
                    600, 1920, 1080, "16:9", 1024L, null,
                    "", "", "adult-public/hentai/hentai-hoc-duong/",
                    "poster.jpg", "", "", "index.m3u8",
                    false, List.of(), 1, "tok-" + hId, "", true,
                    true, true, true, true, "", "", "",
                    0L, 0L, 0L, 0L, "2026-01-06T10:00:00Z", "2026-01-06T10:00:00Z", "2026-01-06T10:00:00Z", List.of(), "PUBLIC"
            ));
            m.bannedTerms.add(new BannedTermRecord(m.nextTermId++, "tu-cam", "plain", "block", "admin", "2026-01-01T00:00:00Z"));
            return id;
        });

        AdultDiscoveryService discovery = new AdultDiscoveryService(store, settings, null, null, null);
        try {
            // Suy luan danh muc tu tieu de/slug cho video rong categorySlug & tags
            CursorPageView<PublicVideoView> chauAu = discovery.catalog(null, "chau-au", "new", null, null, 10);
            assertThat(chauAu.items()).extracting(PublicVideoView::id).containsExactly(inferredId);

            // Category counts ton trong includeHentai va settings.hentaiEnabled
            List<CategoryCountView> withHentai = discovery.listCategoryCounts(true);
            assertThat(withHentai).anyMatch(c -> "chau-au".equals(c.slug()) && c.count() == 1L);
            assertThat(withHentai).anyMatch(c -> "hentai".equals(c.slug()) && c.count() == 1L);
            List<CategoryCountView> withoutHentai = discovery.listCategoryCounts(false);
            assertThat(withoutHentai).noneMatch(c -> "hentai".equals(c.slug()));

            // Recent search: bo qua blank, 1 ky tu, tu cam; dedupe khong dau/hoa thuong; gioi han 200
            discovery.catalog(null, null, "new", "Châu Âu", null, 10);
            discovery.recordRecentSearch("chau au");
            discovery.recordRecentSearch("a");
            discovery.recordRecentSearch("   ");
            discovery.recordRecentSearch("tu-cam");
            List<RecentSearchTerm> recent = discovery.listRecentSearches(10);
            assertThat(recent).hasSize(1);
            assertThat(recent.get(0).count()).isEqualTo(2L);

            for (int i = 0; i < 210; i++) {
                discovery.recordRecentSearch("keyword-" + i);
            }
            assertThat(discovery.listRecentSearches(50)).hasSize(50);

            // Store version tang khi sua tai cho (khong doi so luong video) -> cache bi invalidate
            long beforeVer = store.version();
            store.write(m -> {
                for (int i = 0; i < m.videos.size(); i++) {
                    AdultVideoRecord cur = m.videos.get(i);
                    if (cur.id() == inferredId) {
                        m.videos.set(i, new AdultVideoRecord(
                                cur.id(), cur.slug(), cur.type(), "Da doi ten khac", cur.description(),
                                "", List.of(), cur.uploaderUserId(), cur.sourceKind(), cur.status(),
                                cur.durationSec(), cur.width(), cur.height(), cur.orientation(),
                                cur.fileSizeBytes(), cur.sha256Hash(), cur.rawKey(), cur.privateHlsPrefix(),
                                cur.publicHlsPrefix(), cur.posterUrl(), cur.thumbUrl(), cur.previewUrl(),
                                cur.hlsMasterUrl(), cur.customPoster(), cur.candidatePosterKeys(), cur.segmentCount(),
                                cur.privateToken(), cur.uploadId(), cur.autoSubmitted(), cur.consentAdult18(),
                                cur.consentParticipants(), cur.consentRights(), cur.consentTerms(),
                                cur.moderationReason(), cur.moderationNotes(), cur.r2Fingerprint(),
                                cur.viewCount(), cur.likeCount(), cur.dislikeCount(), cur.commentCount(),
                                cur.publishedAt(), cur.createdAt(), cur.updatedAt(), cur.episodes(), cur.visibility()
                        ));
                    }
                }
                return null;
            });
            assertThat(store.version()).isGreaterThan(beforeVer);
            // Tim theo tu khoa moi phai thay ngay lap tuc
            assertThat(discovery.catalog(null, null, "new", "doi ten", null, 10).items())
                    .extracting(PublicVideoView::id).containsExactly(inferredId);
        } finally {
            discovery.shutdown();
        }
    }

    private static long seedVideo(AdultWarehouseStore store, String slug, String publishedAt, String status) {
        return store.write(m -> {
            long id = m.nextVideoId++;
            String prefix = "adult-public/movie/" + slug + "/";
            AdultVideoRecord rec = new AdultVideoRecord(
                    id, slug, "MOVIE_18", "Title " + slug, "Desc", "phim-18", List.of("tag"),
                    "uid-1", "r2_sync", status,
                    600, 1920, 1080, "16:9", 1024L, null,
                    "", "", prefix,
                    prefix + "poster.jpg", "", "", prefix + "index.m3u8",
                    false, List.of(), 1, "tok-" + id, "", true,
                    true, true, true, true, "", "", "",
                    0L, 0L, 0L, 0L, publishedAt, publishedAt, publishedAt, List.of(), "PUBLIC"
            );
            m.videos.add(rec);
            return id;
        });
    }

    private static <T> ObjectProvider<T> providerOf(Supplier<T> supplier) {
        return new ObjectProvider<>() {
            @Override public T getObject() { return supplier.get(); }
            @Override public T getObject(Object... args) { return supplier.get(); }
            @Override public T getIfAvailable() { return supplier.get(); }
            @Override public T getIfUnique() { return supplier.get(); }
        };
    }
}
