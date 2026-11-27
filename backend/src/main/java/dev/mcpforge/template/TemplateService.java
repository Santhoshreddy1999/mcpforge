package dev.mcpforge.template;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.client.GeneratorClient;
import dev.mcpforge.client.ServiceUnavailableException;
import dev.mcpforge.common.errors.ApiException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * Proxies the generator's template catalog with a 5 minute cache. When the generator is down,
 * a stale cached copy is served if one exists.
 */
@Service
public class TemplateService {

    static final Duration TTL = Duration.ofMinutes(5);
    private static final Logger log = LoggerFactory.getLogger(TemplateService.class);
    private static final String LIST_KEY = "\u0000list";

    private record Entry(JsonNode value, Instant fetchedAt) {
    }

    private final GeneratorClient generator;
    private final Clock clock;
    private final Map<String, Entry> cache = new ConcurrentHashMap<>();

    public TemplateService(GeneratorClient generator, Clock clock) {
        this.generator = generator;
        this.clock = clock;
    }

    public JsonNode list() {
        return cached(LIST_KEY, generator::templates);
    }

    public JsonNode get(String templateId) {
        if (templateId == null || !templateId.matches("^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")) {
            throw ApiException.notFound("Template");
        }
        return cached(templateId, () -> generator.template(templateId));
    }

    /** The template's manifest as a fresh copy (callers may modify it). */
    public ObjectNode manifest(String templateId) {
        JsonNode manifest = get(templateId).path("manifest");
        if (!manifest.isObject()) {
            throw ApiException.unprocessable("template_invalid", "Template '" + templateId + "' has no manifest");
        }
        return ((ObjectNode) manifest).deepCopy();
    }

    public void evictAll() {
        cache.clear();
    }

    private JsonNode cached(String key, java.util.function.Supplier<JsonNode> loader) {
        Instant now = clock.instant();
        Entry entry = cache.get(key);
        if (entry != null && entry.fetchedAt().plus(TTL).isAfter(now)) {
            return entry.value();
        }
        try {
            JsonNode value = loader.get();
            cache.put(key, new Entry(value, now));
            return value;
        } catch (ServiceUnavailableException e) {
            if (entry != null) {
                log.warn("Generator unavailable; serving cached template data ({})", e.getMessage());
                return entry.value();
            }
            throw e;
        }
    }
}
