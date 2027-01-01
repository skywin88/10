package com.rapphim.warehouse.service.storage;

import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.HashOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * Kiem thu AppRedisService: dirty counter increment/drain bang Lua atomic,
 * rate-limit Lua script va fallback an toan khi Redis tat/loi.
 */
class AppRedisServiceTest {

    @Test
    void disabledTraVeFallbackAnToan() {
        AppRedisService svc = AppRedisService.disabled();
        assertFalse(svc.isEnabled());
        assertFalse(svc.incrementHash(AppRedisService.KEY_MOVIE_VIEWS_DIRTY, "kkphim:phim-1", 1L));
        assertTrue(svc.drainHashDeltas(AppRedisService.KEY_MOVIE_VIEWS_DIRTY).isEmpty());
        assertTrue(svc.checkRateLimit("1.2.3.4", 60, Duration.ofMinutes(1)).isEmpty());
        assertTrue(svc.getCache("top10").isEmpty());
        // Khong nem exception
        svc.setCache("top10", "{}", Duration.ofSeconds(30));
        svc.evictCache("top10");
    }

    @Test
    @SuppressWarnings("unchecked")
    void drainHashDeltasDungLuaAtomicTraVeDuDelta() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.execute(any(RedisScript.class), eq(List.of(AppRedisService.KEY_MOVIE_VIEWS_DIRTY))))
                .thenReturn(List.of("kkphim:a", "5", "kkphim:b", "3"));

        AppRedisService svc = new AppRedisService(redis);
        Map<String, Long> drained = svc.drainHashDeltas(AppRedisService.KEY_MOVIE_VIEWS_DIRTY);

        assertEquals(5L, drained.get("kkphim:a"));
        assertEquals(3L, drained.get("kkphim:b"));
        verify(redis, times(1)).execute(any(RedisScript.class), eq(List.of(AppRedisService.KEY_MOVIE_VIEWS_DIRTY)));
    }

    @Test
    @SuppressWarnings("unchecked")
    void checkRateLimitDungLuaAtomicVaChanKhiVuotNguong() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.execute(any(RedisScript.class), eq(List.of("app:rate:1.2.3.4")), eq("60")))
                .thenReturn(1L, 2L, 3L);

        AppRedisService svc = new AppRedisService(redis);
        Duration win = Duration.ofSeconds(60);

        assertEquals(Optional.of(false), svc.checkRateLimit("1.2.3.4", 2, win));
        assertEquals(Optional.of(false), svc.checkRateLimit("1.2.3.4", 2, win));
        assertEquals(Optional.of(true), svc.checkRateLimit("1.2.3.4", 2, win));
        verify(redis, times(3)).execute(any(RedisScript.class), eq(List.of("app:rate:1.2.3.4")), eq("60"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void loiRedisTuFallbackKhongLamSapRequest() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        HashOperations<String, Object, Object> hashOps = mock(HashOperations.class);
        when(redis.opsForHash()).thenReturn(hashOps);
        when(redis.execute(any(RedisScript.class), anyList(), any()))
                .thenThrow(new RuntimeException("OOM command not allowed"));
        when(hashOps.increment(anyString(), any(), anyLong())).thenThrow(new RuntimeException("Connection reset"));

        AppRedisService svc = new AppRedisService(redis);
        assertFalse(svc.incrementHash(AppRedisService.KEY_MOVIE_VIEWS_DIRTY, "k", 1L));
        assertTrue(svc.checkRateLimit("1.2.3.4", 10, Duration.ofSeconds(60)).isEmpty());
    }
}
