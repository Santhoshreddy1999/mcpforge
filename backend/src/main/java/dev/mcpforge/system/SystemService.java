package dev.mcpforge.system;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.ai.AiService;
import dev.mcpforge.client.GeneratorClient;
import dev.mcpforge.client.RuntimeClient;
import dev.mcpforge.client.ServiceErrorException;
import dev.mcpforge.client.ServiceUnavailableException;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.config.McpforgeProperties;
import jakarta.annotation.PreDestroy;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.info.BuildProperties;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Dependency health (database, Redis, generator, runtime) and platform information. */
@Service
public class SystemService {

    private static final Logger log = LoggerFactory.getLogger(SystemService.class);
    static final Duration CHECK_TIMEOUT = Duration.ofSeconds(3);
    static final Duration HEALTH_CACHE = Duration.ofSeconds(5);

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ComponentHealth(String status, Long latencyMs, String version, String error) {

        boolean up() {
            return "UP".equals(status);
        }
    }

    public record SystemHealth(String status, Map<String, ComponentHealth> components) {
    }

    private record Cached(SystemHealth health, Instant at) {
    }

    private final JdbcTemplate jdbc;
    private final StringRedisTemplate redis;
    private final GeneratorClient generator;
    private final RuntimeClient runtime;
    private final AiService ai;
    private final McpforgeProperties properties;
    private final String version;
    private final Clock clock;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final AtomicReference<Cached> cached = new AtomicReference<>();

    public SystemService(JdbcTemplate jdbc, StringRedisTemplate redis, GeneratorClient generator,
                         RuntimeClient runtime, AiService ai, McpforgeProperties properties,
                         ObjectProvider<BuildProperties> buildProperties, Clock clock) {
        this.jdbc = jdbc;
        this.redis = redis;
        this.generator = generator;
        this.runtime = runtime;
        this.ai = ai;
        this.properties = properties;
        BuildProperties build = buildProperties.getIfAvailable();
        this.version = build != null ? build.getVersion() : "dev";
        this.clock = clock;
    }

    @PreDestroy
    void shutdown() {
        executor.shutdownNow();
    }

    public SystemHealth health() {
        Instant now = clock.instant();
        Cached current = cached.get();
        if (current != null && current.at().plus(HEALTH_CACHE).isAfter(now)) {
            return current.health();
        }
        CompletableFuture<ComponentHealth> database = check(() -> {
            jdbc.queryForObject("SELECT 1", Integer.class);
            return null;
        });
        CompletableFuture<ComponentHealth> cache = check(() -> {
            String pong = redis.execute((RedisCallback<String>) connection -> connection.ping());
            if (pong == null) {
                throw new IllegalStateException("no PING reply");
            }
            return null;
        });
        CompletableFuture<ComponentHealth> gen = check(() -> Json.text(generator.health(), "version"));
        CompletableFuture<ComponentHealth> run = check(() -> Json.text(runtime.health(), "version"));
        Map<String, ComponentHealth> components = new LinkedHashMap<>();
        components.put("database", await(database));
        components.put("redis", await(cache));
        components.put("generator", await(gen));
        components.put("runtime", await(run));
        boolean allUp = components.values().stream().allMatch(ComponentHealth::up);
        SystemHealth health = new SystemHealth(allUp ? "UP" : "DEGRADED", components);
        cached.set(new Cached(health, now));
        return health;
    }

    public ObjectNode info() {
        ObjectNode info = Json.object();
        info.put("version", version);
        CompletableFuture<JsonNode> generatorHealth = CompletableFuture.supplyAsync(generator::health, executor);
        CompletableFuture<JsonNode> runtimeHealth = CompletableFuture.supplyAsync(runtime::health, executor);
        CompletableFuture<JsonNode> providers = CompletableFuture.supplyAsync(ai::providersOrEmpty, executor);

        ObjectNode gen = info.putObject("generator");
        JsonNode generatorState = awaitNode(generatorHealth);
        gen.put("status", generatorState == null ? "DOWN" : "UP");
        gen.put("version", generatorState == null ? null : Json.text(generatorState, "version"));

        ObjectNode run = info.putObject("runtime");
        JsonNode runtimeState = awaitNode(runtimeHealth);
        run.put("status", runtimeState == null ? "DOWN" : "UP");
        run.put("driver", runtimeState == null ? null : Json.text(runtimeState, "driver"));
        if (runtimeState != null && runtimeState.path("docker").isObject()) {
            ObjectNode docker = run.putObject("docker");
            docker.put("available", runtimeState.path("docker").path("available").asBoolean(false));
            docker.put("version", Json.text(runtimeState.get("docker"), "version"));
        }
        JsonNode providerList = awaitNode(providers);
        info.set("ai", providerList == null ? Json.array() : providerList);
        ObjectNode features = info.putObject("features");
        features.put("registration", properties.registrationEnabled());
        features.put("privateNetworks", properties.allowPrivateNetworks());
        return info;
    }

    private CompletableFuture<ComponentHealth> check(Supplier<String> probe) {
        return CompletableFuture.supplyAsync(() -> {
            long started = System.nanoTime();
            try {
                String reportedVersion = probe.get();
                return new ComponentHealth("UP", elapsedMs(started), reportedVersion, null);
            } catch (RuntimeException e) {
                log.debug("Health check failed: {}", e.toString());
                return new ComponentHealth("DOWN", elapsedMs(started), null, describe(e));
            }
        }, executor);
    }

    private static ComponentHealth await(CompletableFuture<ComponentHealth> future) {
        try {
            return future.get(CHECK_TIMEOUT.toMillis(), TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return new ComponentHealth("DOWN", null, null, "interrupted");
        } catch (Exception e) {
            future.cancel(true);
            return new ComponentHealth("DOWN", CHECK_TIMEOUT.toMillis(), null, "timed out");
        }
    }

    private static JsonNode awaitNode(CompletableFuture<JsonNode> future) {
        try {
            return future.get(CHECK_TIMEOUT.toMillis(), TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } catch (Exception e) {
            future.cancel(true);
            return null;
        }
    }

    private static long elapsedMs(long started) {
        return Duration.ofNanos(System.nanoTime() - started).toMillis();
    }

    /** Failure category only: the endpoint is public and messages would reveal internal addresses. */
    static String describe(RuntimeException e) {
        if (e instanceof ServiceUnavailableException) {
            return "unreachable";
        }
        if (e instanceof ServiceErrorException error) {
            return "error (HTTP " + error.status() + ")";
        }
        if (e instanceof DataAccessException) {
            return e instanceof DataAccessResourceFailureException ? "unreachable" : "error";
        }
        return "error";
    }
}
