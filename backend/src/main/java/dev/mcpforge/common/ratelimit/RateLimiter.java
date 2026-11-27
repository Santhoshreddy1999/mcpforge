package dev.mcpforge.common.ratelimit;

import java.time.Duration;

/** Fixed-window counter: at most {@code limit} hits per {@code window} and key. */
public interface RateLimiter {

    record Decision(boolean allowed, int limit, long remaining, long retryAfterSeconds) {
    }

    Decision hit(String key, int limit, Duration window);
}
