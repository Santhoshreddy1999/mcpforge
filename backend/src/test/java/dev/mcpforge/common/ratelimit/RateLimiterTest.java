package dev.mcpforge.common.ratelimit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;

class RateLimiterTest {

    private static final Duration MINUTE = Duration.ofMinutes(1);

    /** A clock that tests can move forward. */
    static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant start) {
            this.now = start;
        }

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }

    @Test
    void inMemoryLimiterAllowsUpToTheLimitPerWindow() {
        MutableClock clock = new MutableClock(Instant.parse("2026-11-27T10:00:10Z"));
        InMemoryRateLimiter limiter = new InMemoryRateLimiter(clock);

        for (int i = 1; i <= 3; i++) {
            RateLimiter.Decision decision = limiter.hit("ip:1", 3, MINUTE);
            assertThat(decision.allowed()).isTrue();
            assertThat(decision.remaining()).isEqualTo(3 - i);
        }
        RateLimiter.Decision rejected = limiter.hit("ip:1", 3, MINUTE);
        assertThat(rejected.allowed()).isFalse();
        assertThat(rejected.remaining()).isZero();
        assertThat(rejected.retryAfterSeconds()).isEqualTo(50);

        assertThat(limiter.hit("ip:2", 3, MINUTE).allowed()).as("keys are independent").isTrue();

        clock.advance(Duration.ofSeconds(50));
        assertThat(limiter.hit("ip:1", 3, MINUTE).allowed()).as("new window").isTrue();
    }

    @Test
    void redisLimiterFallsBackToMemoryWhenRedisFails() {
        MutableClock clock = new MutableClock(Instant.parse("2026-11-27T10:00:00Z"));
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.execute(any(RedisScript.class), anyList(), anyString()))
                .thenThrow(new RedisConnectionFailureException("down"));
        RedisRateLimiter limiter = new RedisRateLimiter(redis, new InMemoryRateLimiter(clock), "rl:", clock);

        assertThat(limiter.hit("auth:1", 2, MINUTE).allowed()).isTrue();
        assertThat(limiter.hit("auth:1", 2, MINUTE).allowed()).isTrue();
        assertThat(limiter.hit("auth:1", 2, MINUTE).allowed()).as("still enforced in memory").isFalse();
        verify(redis, times(1)).execute(any(RedisScript.class), anyList(), anyString());

        clock.advance(RedisRateLimiter.BACKOFF.plusSeconds(1));
        limiter.hit("auth:1", 2, MINUTE);
        verify(redis, times(2)).execute(any(RedisScript.class), anyList(), anyString());
    }

    @Test
    @SuppressWarnings("unchecked")
    void redisLimiterUsesTheSharedCounter() {
        MutableClock clock = new MutableClock(Instant.parse("2026-11-27T10:00:30Z"));
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.execute(any(RedisScript.class), anyList(), anyString())).thenReturn(1L, 2L, 3L);
        RedisRateLimiter limiter = new RedisRateLimiter(redis, new InMemoryRateLimiter(clock), "rl:", clock);

        assertThat(limiter.hit("api:x", 2, MINUTE).remaining()).isEqualTo(1);
        assertThat(limiter.hit("api:x", 2, MINUTE).allowed()).isTrue();
        RateLimiter.Decision third = limiter.hit("api:x", 2, MINUTE);
        assertThat(third.allowed()).isFalse();
        assertThat(third.retryAfterSeconds()).isEqualTo(30);
    }
}
