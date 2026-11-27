package dev.mcpforge.common.ratelimit;

import java.time.Clock;
import java.time.Duration;
import java.util.concurrent.ConcurrentHashMap;

/** Per-instance fallback used when Redis is unavailable. */
public class InMemoryRateLimiter implements RateLimiter {

    private static final int MAX_KEYS = 100_000;

    private record Window(long index, int count) {
    }

    private final ConcurrentHashMap<String, Window> windows = new ConcurrentHashMap<>();
    private final Clock clock;

    public InMemoryRateLimiter(Clock clock) {
        this.clock = clock;
    }

    @Override
    public Decision hit(String key, int limit, Duration window) {
        long windowMillis = window.toMillis();
        long now = clock.millis();
        long index = now / windowMillis;
        if (windows.size() > MAX_KEYS) {
            windows.entrySet().removeIf(e -> e.getValue().index() < index);
        }
        Window updated = windows.compute(key, (k, current) ->
                current == null || current.index() != index ? new Window(index, 1)
                        : new Window(index, current.count() + 1));
        long retryAfter = Math.max(1, ((index + 1) * windowMillis - now + 999) / 1000);
        return new Decision(updated.count() <= limit, limit, Math.max(0, limit - updated.count()), retryAfter);
    }
}
