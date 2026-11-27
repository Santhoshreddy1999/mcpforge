package dev.mcpforge.common.ratelimit;

import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.data.redis.core.script.RedisScript;

/**
 * Redis fixed window ({@code INCR} + {@code PEXPIRE} on first hit, keyed by window index) shared
 * by all backend instances. When Redis fails, requests are counted in memory and Redis is not
 * retried for {@link #BACKOFF} to keep latency low.
 */
public class RedisRateLimiter implements RateLimiter {

    private static final Logger log = LoggerFactory.getLogger(RedisRateLimiter.class);
    static final Duration BACKOFF = Duration.ofSeconds(30);

    private static final RedisScript<Long> SCRIPT = new DefaultRedisScript<>("""
            local count = redis.call('INCR', KEYS[1])
            if count == 1 then
              redis.call('PEXPIRE', KEYS[1], ARGV[1])
            end
            return count
            """, Long.class);

    private final StringRedisTemplate redis;
    private final RateLimiter fallback;
    private final String keyPrefix;
    private final Clock clock;
    private final AtomicLong redisDisabledUntil = new AtomicLong();

    public RedisRateLimiter(StringRedisTemplate redis, RateLimiter fallback, String keyPrefix, Clock clock) {
        this.redis = redis;
        this.fallback = fallback;
        this.keyPrefix = keyPrefix;
        this.clock = clock;
    }

    @Override
    public Decision hit(String key, int limit, Duration window) {
        long now = clock.millis();
        if (now < redisDisabledUntil.get()) {
            return fallback.hit(key, limit, window);
        }
        long windowMillis = window.toMillis();
        long index = now / windowMillis;
        try {
            Long count = redis.execute(SCRIPT, List.of(keyPrefix + key + ":" + index),
                    Long.toString(windowMillis + 1000));
            long c = count == null ? 1 : count;
            long retryAfter = Math.max(1, ((index + 1) * windowMillis - now + 999) / 1000);
            return new Decision(c <= limit, limit, Math.max(0, limit - c), retryAfter);
        } catch (RuntimeException e) {
            if (redisDisabledUntil.getAndSet(now + BACKOFF.toMillis()) < now) {
                log.warn("Redis rate limiting unavailable ({}); using in-memory limits for {}s",
                        e.getClass().getSimpleName(), BACKOFF.toSeconds());
            }
            return fallback.hit(key, limit, window);
        }
    }
}
