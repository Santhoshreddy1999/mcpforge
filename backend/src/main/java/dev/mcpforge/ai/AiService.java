package dev.mcpforge.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.ai.AiDtos.AiGenerationDto;
import dev.mcpforge.ai.AiDtos.AssistRequest;
import dev.mcpforge.ai.AiDtos.Message;
import dev.mcpforge.ai.AiDtos.SpecRequest;
import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.client.GeneratorClient;
import dev.mcpforge.client.ServiceErrorException;
import dev.mcpforge.client.ServiceUnavailableException;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.common.pagination.PageQuery;
import dev.mcpforge.common.pagination.PageResponse;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.manifest.ManifestAssembler;
import dev.mcpforge.org.OrganizationMember;
import dev.mcpforge.org.OrganizationMemberRepository;
import dev.mcpforge.project.EffectiveRoles;
import dev.mcpforge.project.Project;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import dev.mcpforge.tool.ApprovalPolicy;
import dev.mcpforge.tool.ApprovalStatus;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Collectors;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;

/**
 * Proxy to the generator's AI endpoints. Every call is stored in {@code ai_generations} (input
 * truncated to 20,000 characters) and audited. Drafts are never saved as project content; write
 * tools in drafts are marked {@code pending}.
 */
@Service
public class AiService {

    static final Set<String> TASKS = Set.of("chat", "explain", "generate_tool", "generate_schema",
            "suggest_integrations", "review", "find_bugs", "generate_tests", "explain_error", "improve_description",
            "security", "docs");
    static final Duration PROVIDER_CACHE = Duration.ofMinutes(1);
    static final int MAX_STORED_REPLY = 50_000;

    private record Context(UUID organizationId, UUID projectId, Project project) {
    }

    private record CachedProviders(JsonNode providers, Instant fetchedAt) {
    }

    private final GeneratorClient generator;
    private final AiGenerationRepository generations;
    private final ProjectAccessService access;
    private final OrganizationMemberRepository members;
    private final ManifestAssembler assembler;
    private final AuditService audit;
    private final Clock clock;
    private final AtomicReference<CachedProviders> providers = new AtomicReference<>();

    public AiService(GeneratorClient generator, AiGenerationRepository generations, ProjectAccessService access,
                     OrganizationMemberRepository members, ManifestAssembler assembler, AuditService audit,
                     Clock clock) {
        this.generator = generator;
        this.generations = generations;
        this.access = access;
        this.members = members;
        this.assembler = assembler;
        this.audit = audit;
        this.clock = clock;
    }

    public JsonNode providers() {
        CurrentPrincipal.require();
        return cachedProviders();
    }

    /** Provider list for system info; empty when the generator is unreachable. */
    public JsonNode providersOrEmpty() {
        try {
            return cachedProviders();
        } catch (ServiceUnavailableException | ServiceErrorException e) {
            return Json.array();
        }
    }

    private JsonNode cachedProviders() {
        CachedProviders cached = providers.get();
        Instant now = clock.instant();
        if (cached != null && cached.fetchedAt().plus(PROVIDER_CACHE).isAfter(now)) {
            return cached.providers();
        }
        JsonNode list = generator.aiProviders();
        JsonNode value = list != null && list.isArray() ? list : Json.array();
        providers.set(new CachedProviders(value, now));
        return value;
    }

    public JsonNode spec(SpecRequest request) {
        AuthPrincipal principal = CurrentPrincipal.require();
        Context ctx = context(principal, request.projectId(), ProjectRole.EDITOR);
        ObjectNode body = Json.object();
        body.put("description", request.description());
        putIfPresent(body, "language", request.language() != null ? request.language()
                : ctx.project() == null ? null : ctx.project().getLanguage());
        putIfPresent(body, "provider", request.provider());
        putIfPresent(body, "model", request.model());
        if (ctx.project() != null) {
            body.set("manifest", assembler.assemble(ctx.project()));
        }
        long started = System.nanoTime();
        JsonNode response;
        try {
            response = generator.aiSpec(body);
        } catch (ServiceErrorException | ServiceUnavailableException e) {
            recordFailure(ctx, principal, "spec", request.provider(), request.model(), request.description(), e,
                    started, "ai.spec");
            throw e;
        }
        int duration = elapsed(started);
        ObjectNode manifest = response.path("manifest").isObject()
                ? markWriteToolsPending(((ObjectNode) response.get("manifest")).deepCopy()) : Json.object();
        ObjectNode output = Json.object();
        output.set("manifest", manifest);
        output.put("rationale", response.path("rationale").asText(""));
        output.set("warnings", response.path("warnings").isArray() ? response.get("warnings") : Json.array());
        AiGeneration generation = generations.save(new AiGeneration(ctx.organizationId(), ctx.projectId(),
                principal.userId(), "spec", Json.text(response, "provider"), Json.text(response, "model"),
                request.description(), output, "SUCCESS", null, tokens(response, "inputTokens"),
                tokens(response, "outputTokens"), duration));
        audit.recordIndependently(AuditRecord.of("ai.spec").project(ctx.organizationId(), ctx.projectId())
                .target("ai_generation", generation.getId())
                .meta("provider", generation.getProvider())
                .meta("model", generation.getModel())
                .meta("durationMs", duration));
        ObjectNode result = Json.object();
        result.set("manifest", manifest);
        result.put("rationale", response.path("rationale").asText(""));
        result.set("warnings", response.path("warnings").isArray() ? response.get("warnings") : Json.array());
        result.set("lint", response.path("lint").isObject() ? response.get("lint") : Json.object());
        result.put("provider", generation.getProvider());
        result.put("model", generation.getModel());
        result.set("steps", response.path("steps").isArray() ? response.get("steps") : Json.array());
        result.put("generationId", generation.getId().toString());
        return result;
    }

    public JsonNode assist(AssistRequest request) {
        AuthPrincipal principal = CurrentPrincipal.require();
        if (!TASKS.contains(request.task())) {
            throw ApiException.validation("task", "unknown task; allowed: " + String.join(", ", TASKS.stream()
                    .sorted().toList()));
        }
        Context ctx = context(principal, request.projectId(), ProjectRole.VIEWER);
        ObjectNode body = Json.object();
        body.put("task", request.task());
        ArrayNode messages = body.putArray("messages");
        for (Message m : request.messages()) {
            ObjectNode message = messages.addObject();
            message.put("role", m.role());
            message.put("content", m.content());
        }
        if (ctx.project() != null) {
            body.set("manifest", assembler.assemble(ctx.project()));
        }
        putIfPresent(body, "toolName", request.toolName());
        if (request.context() != null) {
            ObjectNode context = body.putObject("context");
            putIfPresent(context, "code", request.context().code());
            putIfPresent(context, "error", request.context().error());
            if (request.context().schema() != null && !request.context().schema().isNull()) {
                context.set("schema", request.context().schema());
            }
        }
        putIfPresent(body, "provider", request.provider());
        putIfPresent(body, "model", request.model());
        String input = request.messages().stream().map(m -> m.role() + ": " + m.content())
                .collect(Collectors.joining("\n\n"));
        String kind = "assist:" + request.task();
        long started = System.nanoTime();
        JsonNode response;
        try {
            response = generator.aiAssist(body);
        } catch (ServiceErrorException | ServiceUnavailableException e) {
            recordFailure(ctx, principal, kind, request.provider(), request.model(), input, e, started, "ai.assist");
            throw e;
        }
        int duration = elapsed(started);
        JsonNode data = response.path("data");
        ObjectNode safeData = null;
        if (data.isObject()) {
            safeData = ((ObjectNode) data).deepCopy();
            if (safeData.path("tool").isObject()) {
                markPending((ObjectNode) safeData.get("tool"));
            }
        }
        String reply = response.path("reply").asText("");
        ObjectNode output = Json.object();
        output.put("reply", reply.length() > MAX_STORED_REPLY ? reply.substring(0, MAX_STORED_REPLY) : reply);
        if (safeData != null) {
            output.set("data", safeData);
        }
        AiGeneration generation = generations.save(new AiGeneration(ctx.organizationId(), ctx.projectId(),
                principal.userId(), kind, Json.text(response, "provider"), Json.text(response, "model"), input,
                output, "SUCCESS", null, tokens(response, "inputTokens"), tokens(response, "outputTokens"),
                duration));
        audit.recordIndependently(AuditRecord.of("ai.assist").project(ctx.organizationId(), ctx.projectId())
                .target("ai_generation", generation.getId())
                .meta("task", request.task())
                .meta("provider", generation.getProvider())
                .meta("model", generation.getModel())
                .meta("durationMs", duration));
        ObjectNode result = Json.object();
        result.put("reply", reply);
        if (safeData != null) {
            result.set("data", safeData);
        }
        result.put("provider", generation.getProvider());
        result.put("model", generation.getModel());
        result.put("generationId", generation.getId().toString());
        return result;
    }

    public PageResponse<AiGenerationDto> history(UUID projectId, Integer page, Integer size) {
        AuthPrincipal principal = CurrentPrincipal.require();
        PageQuery query = PageQuery.of(page, size, null, Map.of(), Sort.by(Sort.Direction.DESC, "createdAt"));
        Specification<AiGeneration> spec;
        if (projectId != null) {
            access.require(projectId, ProjectRole.VIEWER);
            spec = (root, q, cb) -> cb.equal(root.get("projectId"), projectId);
        } else if (principal.isUser()) {
            UUID userId = principal.userId();
            spec = (root, q, cb) -> cb.equal(root.get("userId"), userId);
        } else if (principal.apiKeyProjectId() != null) {
            access.require(principal.apiKeyProjectId(), ProjectRole.VIEWER);
            UUID boundProject = principal.apiKeyProjectId();
            spec = (root, q, cb) -> cb.equal(root.get("projectId"), boundProject);
        } else {
            if (EffectiveRoles.forScopes(principal.scopes()) == null) {
                throw ApiException.forbidden("API key scopes do not allow reading AI history");
            }
            UUID organizationId = principal.apiKeyOrganizationId();
            spec = (root, q, cb) -> cb.equal(root.get("organizationId"), organizationId);
        }
        Page<AiGeneration> result = generations.findAll(spec, query.pageable());
        return PageResponse.of(result, AiGenerationDto::of);
    }

    private Context context(AuthPrincipal principal, UUID projectId, ProjectRole role) {
        if (projectId != null) {
            ProjectAccess pa = access.require(projectId, role);
            return new Context(pa.organizationId(), projectId, pa.project());
        }
        if (principal.isApiKey()) {
            if (EffectiveRoles.forScopes(principal.scopes()) == null) {
                throw ApiException.forbidden("API key scopes do not allow using the AI assistant");
            }
            return new Context(principal.apiKeyOrganizationId(), null, null);
        }
        UUID organizationId = members.findByUserIdOrderByCreatedAtAsc(principal.userId()).stream().findFirst()
                .map(OrganizationMember::getOrganizationId)
                .orElseThrow(() -> ApiException.forbidden("Join an organization to use the AI assistant"));
        return new Context(organizationId, null, null);
    }

    private void recordFailure(Context ctx, AuthPrincipal principal, String kind, String provider, String model,
                               String input, RuntimeException error, long started, String action) {
        int duration = elapsed(started);
        String message = error.getMessage() == null ? error.getClass().getSimpleName() : error.getMessage();
        AiGeneration generation = generations.save(new AiGeneration(ctx.organizationId(), ctx.projectId(),
                principal.userId(), kind, provider, model, input, Json.object(), "ERROR", message, null, null,
                duration));
        audit.recordIndependently(AuditRecord.of(action).project(ctx.organizationId(), ctx.projectId())
                .target("ai_generation", generation.getId())
                .outcome(AuditRecord.Outcome.FAILURE)
                .meta("provider", provider)
                .meta("error", message));
    }

    /** Draft write tools always start as {@code pending}, whatever the model produced. */
    static ObjectNode markWriteToolsPending(ObjectNode manifest) {
        for (JsonNode tool : manifest.path("tools")) {
            if (tool.isObject()) {
                markPending((ObjectNode) tool);
            }
        }
        return manifest;
    }

    private static void markPending(ObjectNode tool) {
        tool.remove("approval");
        if (ApprovalPolicy.requiresApproval(ApprovalPolicy.operation(tool))) {
            tool.putObject("approval").put("status", ApprovalStatus.PENDING.wire());
        }
    }

    private static Integer tokens(JsonNode response, String field) {
        JsonNode usage = response.path("usage");
        return usage.path(field).isNumber() ? usage.get(field).asInt() : null;
    }

    private static int elapsed(long started) {
        return (int) Duration.ofNanos(System.nanoTime() - started).toMillis();
    }

    private static void putIfPresent(ObjectNode node, String field, String value) {
        if (value != null && !value.isBlank()) {
            node.put(field, value);
        }
    }
}
