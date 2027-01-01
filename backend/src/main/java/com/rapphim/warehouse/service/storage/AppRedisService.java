package com.rapphim.warehouse.service.storage;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Dich vu Redis dung chung toan site (bo dem dirty counter, rate-limit phan tan va cache nong).
 * Tai su dung {@code adultStringRedisTemplate} khi co san; moi loi mang/OOM deu duoc bat gon
 * de fallback an toan ve RAM/DB ma khong bao gio lam sap request cua nguoi xem.
 */
@Component
public class AppRedisService {

    private static final Logger log = LoggerFactory.getLogger(AppRedisService.class);

    public static final String KEY_MOVIE_VIEWS_DIRTY = "app:views:movie:dirty";
    public static final String KEY_AUDIO_EPISODE_DIRTY = "app:audio:episode:dirty";
    public static final String KEY_AUDIO_CHANNEL_DIRTY = "app:audio:channel:dirty";
    public static final String KEY_ANALYTICS_DAILY_DIRTY = "app:analytics:daily:dirty";
    public static final String KEY_ANALYTICS_DEVICE_DIRTY = "app:analytics:device:dirty";
    public static final String KEY_ANALYTICS_REF_DIRTY = "app:analytics:ref:dirty";

    private static final String PREFIX_RATE = "app:rate:";
    private static final String PREFIX_CACHE = "app:cache:";

    private static final DefaultRedisScript<Long> RATE_LIMIT_LUA_SCRIPT = new DefaultRedisScript<>(
            """
            local c = redis.call('INCR', KEYS[1])
            if c == 1 or redis.call('TTL', KEYS[1]) < 0 then
              redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
            end
            return c
            """,
            Long.class
    );

    @SuppressWarnings("rawtypes")
    private static final DefaultRedisScript<List> DRAIN_HASH_LUA_SCRIPT = new DefaultRedisScript<>(
            """
            local entries = redis.call('HGETALL', KEYS[1])
            if #entries > 0 then
              redis.call('DEL', KEYS[1])
            end
            return entries
            """,
            List.class
    );

    private final StringRedisTemplate redis;

    @Autowired
    public AppRedisService(
            @Qualifier("adultStringRedisTemplate") ObjectProvider<StringRedisTemplate> redisProvider
    ) {
        this.redis = redisProvider != null ? redisProvider.getIfAvailable() : null;
    }

    public AppRedisService(StringRedisTemplate redis) {
        this.redis = redis;
    }

    public static AppRedisService disabled() {
        return new AppRedisService((StringRedisTemplate) null);
    }

    public boolean isEnabled() {
        return redis != null;
    }

    /** Tang bo dem hash (khong dat TTL de tranh volatile-lru xoa mat truoc khi flush). */
    public boolean incrementHash(String hashKey, String field, long delta) {
        if (redis == null || field == null || field.isBlank() || delta == 0L) {
            return false;
        }
        try {
            redis.opsForHash().increment(hashKey, field, delta);
            return true;
        } catch (RuntimeException ex) {
            log.warn("[app-redis] Khong tang duoc hash '{}'/'{}': {}", hashKey, field, ex.getMessage());
            return false;
        }
    }

    /**
     * Rut va xoa toan bo bo dem dirty trong 1 Lua script nguyen tu
     * de khong bao gio mat luot tang moi den song song luc dang flush.
     */
    public Map<String, Long> drainHashDeltas(String hashKey) {
        if (redis == null) {
            return Map.of();
        }
        try {
            List<?> entries = redis.execute(DRAIN_HASH_LUA_SCRIPT, List.of(hashKey));
            if (entries == null || entries.isEmpty()) {
                return Map.of();
            }
            Map<String, Long> drained = new HashMap<>(entries.size() / 2);
            for (int i = 0; i + 1 < entries.size(); i += 2) {
                String field = String.valueOf(entries.get(i));
                long val = parseLongSafe(entries.get(i + 1));
                if (val == 0L) {
                    continue;
                }
                drained.put(field, val);
            }
            return drained;
        } catch (RuntimeException ex) {
            log.warn("[app-redis] Khong rut duoc dirty hash '{}': {}", hashKey, ex.getMessage());
            return Map.of();
        }
    }

    /**
     * Rate-limit fixed-window nguyen tu tren Redis (INCR + EXPIRE trong 1 Lua script, tu sua key cu thieu TTL).
     * Tra {@code Optional.empty()} khi Redis tat/loi de caller fallback sang ConcurrentHashMap cuc bo.
     */
    public Optional<Boolean> checkRateLimit(String bucketKey, int maxRequests, Duration window) {
        if (redis == null || bucketKey == null || bucketKey.isBlank()) {
            return Optional.empty();
        }
        String key = PREFIX_RATE + bucketKey;
        long ttlSeconds = (window != null && !window.isZero() && !window.isNegative())
                ? Math.max(1L, window.toSeconds())
                : 60L;
        try {
            Long count = redis.execute(RATE_LIMIT_LUA_SCRIPT, List.of(key), String.valueOf(ttlSeconds));
            if (count == null) {
                return Optional.empty();
            }
            return Optional.of(count > maxRequests);
        } catch (RuntimeException ex) {
            log.warn("[app-redis] Rate-limit fallback RAM cho '{}': {}", bucketKey, ex.getMessage());
            return Optional.empty();
        }
    }

    public Optional<String> getCache(String cacheKey) {
        if (redis == null || cacheKey == null || cacheKey.isBlank()) {
            return Optional.empty();
        }
        try {
            return Optional.ofNullable(redis.opsForValue().get(PREFIX_CACHE + cacheKey));
        } catch (RuntimeException ex) {
            log.warn("[app-redis] Loi doc cache '{}': {}", cacheKey, ex.getMessage());
            return Optional.empty();
        }
    }

    public void setCache(String cacheKey, String value, Duration ttl) {
        if (redis == null || cacheKey == null || cacheKey.isBlank() || value == null) {
            return;
        }
        try {
            if (ttl != null && !ttl.isZero() && !ttl.isNegative()) {
                redis.opsForValue().set(PREFIX_CACHE + cacheKey, value, ttl);
            } else {
                redis.opsForValue().set(PREFIX_CACHE + cacheKey, value, Duration.ofSeconds(60));
            }
        } catch (RuntimeException ex) {
            log.warn("[app-redis] Loi ghi cache '{}': {}", cacheKey, ex.getMessage());
        }
    }

    public void evictCache(String cacheKey) {
        if (redis == null || cacheKey == null || cacheKey.isBlank()) {
            return;
        }
        try {
            redis.delete(PREFIX_CACHE + cacheKey);
        } catch (RuntimeException ex) {
            log.warn("[app-redis] Loi xoa cache '{}': {}", cacheKey, ex.getMessage());
        }
    }

    private static long parseLongSafe(Object raw) {
        if (raw == null) return 0L;
        if (raw instanceof Number n) return n.longValue();
        try {
            return Long.parseLong(String.valueOf(raw).trim());
        } catch (NumberFormatException ex) {
            return 0L;
        }
    }
}
