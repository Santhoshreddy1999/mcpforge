package dev.mcpforge.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.client.GeneratorClient;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.errors.FieldErrorDto;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.common.net.SsrfGuard;
import dev.mcpforge.common.redaction.Redactor;
import dev.mcpforge.environment.EnvironmentResolver;
import dev.mcpforge.manifest.EnvContract;
import dev.mcpforge.manifest.EnvContract.EnvVar;
import dev.mcpforge.manifest.EnvRequirement;
import dev.mcpforge.manifest.EnvRequirementService;
import dev.mcpforge.manifest.ManifestChecks;
import dev.mcpforge.manifest.ManifestKeyOrder;
import dev.mcpforge.manifest.ManifestService;
import dev.mcpforge.project.Project;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import dev.mcpforge.resource.Resource;
import dev.mcpforge.resource.ResourceRepository;
import dev.mcpforge.resource.ResourceService;
import dev.mcpforge.resource.ResourceService.ResourceDto;
import dev.mcpforge.tool.Tool;
import dev.mcpforge.tool.ToolDtos.ToolDto;
import dev.mcpforge.tool.ToolRepository;
import dev.mcpforge.tool.ToolService;
import dev.mcpforge.tool.ToolViews;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Integrations (connections to APIs, databases, files and LLMs), connection tests and
 * introspection through the generator, and the OpenAPI import preview/apply flow.
 */
@Service
public class IntegrationService {

    public record UsedBy(List<String> tools, List<String> resources) {

        boolean isEmpty() {
            return tools.isEmpty() && resources.isEmpty();
        }
    }

    public record IntegrationDto(UUID id, UUID projectId, String key, String type, String name, String description,
                                 boolean readOnly, ObjectNode config, String status, String statusMessage,
                                 Instant lastTestedAt, JsonNode schemaSnapshot, Instant introspectedAt,
                                 UsedBy usedBy, List<EnvRequirement> requiredEnv, Instant createdAt,
                                 Instant updatedAt) {
    }

    public record ApplyResult(IntegrationDto integration, List<ToolDto> tools, List<ResourceDto> resources) {
    }

    private final IntegrationRepository integrations;
    private final DatabaseConnectionRepository databaseConnections;
    private final IntegrationProjection projection;
    private final ToolRepository tools;
    private final ResourceRepository resources;
    private final ToolService toolService;
    private final ResourceService resourceService;
    private final ToolViews toolViews;
    private final ProjectAccessService access;
    private final ManifestChecks checks;
    private final ManifestService manifests;
    private final EnvRequirementService envRequirements;
    private final EnvironmentResolver environmentResolver;
    private final GeneratorClient generator;
    private final SsrfGuard ssrfGuard;
    private final Redactor redactor;
    private final AuditService audit;
    private final Clock clock;
    private final TransactionTemplate tx;

    public IntegrationService(IntegrationRepository integrations, DatabaseConnectionRepository databaseConnections,
                              IntegrationProjection projection, ToolRepository tools, ResourceRepository resources,
                              ToolService toolService, ResourceService resourceService, ToolViews toolViews,
                              ProjectAccessService access, ManifestChecks checks, ManifestService manifests,
                              EnvRequirementService envRequirements, EnvironmentResolver environmentResolver,
                              GeneratorClient generator, SsrfGuard ssrfGuard, Redactor redactor, AuditService audit,
                              Clock clock, PlatformTransactionManager transactionManager) {
        this.integrations = integrations;
        this.databaseConnections = databaseConnections;
        this.projection = projection;
        this.tools = tools;
        this.resources = resources;
        this.toolService = toolService;
        this.resourceService = resourceService;
        this.toolViews = toolViews;
        this.access = access;
        this.checks = checks;
        this.manifests = manifests;
        this.envRequirements = envRequirements;
        this.environmentResolver = environmentResolver;
        this.generator = generator;
        this.ssrfGuard = ssrfGuard;
        this.redactor = redactor;
        this.audit = audit;
        this.clock = clock;
        this.tx = new TransactionTemplate(transactionManager);
    }

    @Transactional(readOnly = true)
    public List<IntegrationDto> list(UUID projectId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.VIEWER);
        List<Tool> projectTools = tools.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId);
        List<Resource> projectResources = resources.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId);
        return integrations.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId).stream()
                .map(i -> view(pa.project(), i, projectTools, projectResources)).toList();
    }

    @Transactional(readOnly = true)
    public IntegrationDto get(UUID projectId, UUID integrationId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.VIEWER);
        return view(pa.project(), find(projectId, integrationId));
    }

    @Transactional
    public IntegrationDto create(UUID projectId, ObjectNode body) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        ObjectNode spec = validated(body);
        String key = spec.path("id").asText();
        if (integrations.existsByProjectIdAndKey(projectId, key)) {
            throw duplicateKey(key);
        }
        Integration integration = insert(pa, spec, integrations.maxPosition(projectId) + 1);
        audit.record(AuditRecord.of("integration.create").project(pa.organizationId(), projectId)
                .target("integration", integration.getId())
                .meta("key", key)
                .meta("type", integration.getType()));
        return view(pa.project(), integration);
    }

    @Transactional
    public IntegrationDto update(UUID projectId, UUID integrationId, ObjectNode body) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Integration integration = find(projectId, integrationId);
        ObjectNode spec = validated(body);
        String newKey = spec.path("id").asText();
        if (!newKey.equals(integration.getKey())) {
            UsedBy usedBy = usedBy(projectId, integration.getKey());
            if (!usedBy.isEmpty()) {
                throw ApiException.conflict("Integration '" + integration.getKey() + "' is referenced by tools or "
                        + "resources; update them before renaming it").withExtension("usedBy", usedBy);
            }
            if (integrations.existsByProjectIdAndKey(projectId, newKey)) {
                throw duplicateKey(newKey);
            }
        }
        if (!newKey.isEmpty() && !spec.path("type").asText("rest").equals(integration.getType())
                && !usedBy(projectId, integration.getKey()).isEmpty()) {
            throw ApiException.conflict("The type of an integration that is in use cannot change");
        }
        boolean wasReadOnly = integration.isReadOnly();
        boolean changed = !integration.getConfig().equals(spec);
        integration.applyConfig(spec);
        boolean writeEnabled = requireWritePermission(pa, integration, wasReadOnly);
        if (changed) {
            integration.recordTest(Integration.Status.UNVERIFIED, null, integration.getLastTestedAt());
            projection.sync(integration);
            pa.project().touch();
            integrations.flush();
            audit.record(AuditRecord.of("integration.update").project(pa.organizationId(), projectId)
                    .target("integration", integrationId)
                    .meta("key", integration.getKey()));
            if (writeEnabled) {
                manifests.auditWriteEnabled(pa.project(), List.of(integration.getKey()));
            }
        }
        return view(pa.project(), integration);
    }

    @Transactional
    public void delete(UUID projectId, UUID integrationId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Integration integration = find(projectId, integrationId);
        UsedBy usedBy = usedBy(projectId, integration.getKey());
        if (!usedBy.isEmpty()) {
            throw ApiException.conflict("Integration '" + integration.getKey() + "' is still used by "
                    + String.join(", ", concat(usedBy.tools(), usedBy.resources()))).withExtension("usedBy", usedBy);
        }
        integrations.delete(integration);
        pa.project().touch();
        integrations.flush();
        audit.record(AuditRecord.of("integration.delete").project(pa.organizationId(), projectId)
                .target("integration", integrationId)
                .meta("key", integration.getKey()));
    }

    /** Tests the connection with the environment's credentials; the result is stored on the integration. */
    public JsonNode test(UUID projectId, UUID integrationId, String environment) {
        ProjectAccess pa = access.require(projectId, ProjectRole.OPERATOR);
        Integration integration = find(projectId, integrationId);
        String env = environmentOrDefault(environment);
        ObjectNode config = integration.getConfig().deepCopy();
        Map<String, String> values = environmentResolver.resolveOnly(pa.project(), env, contract(config));
        guardRestTarget(config, values);
        ObjectNode request = Json.object();
        request.set("integration", config);
        ObjectNode envNode = request.putObject("env");
        values.forEach(envNode::put);
        request.put("allowPrivateNetworks", ssrfGuard.allowPrivateNetworks());
        JsonNode result = generator.testIntegration(request);
        boolean ok = result.path("ok").asBoolean(false);
        String message = redactor.redact(result.path("message").asText(""));
        tx.executeWithoutResult(status -> {
            integrations.findById(integrationId).ifPresent(i -> i.recordTest(ok ? Integration.Status.OK
                    : Integration.Status.ERROR, truncate(message, 2000), clock.instant()));
            audit.record(AuditRecord.of("integration.test").project(pa.organizationId(), projectId)
                    .target("integration", integrationId)
                    .meta("key", integration.getKey())
                    .meta("environment", env)
                    .meta("ok", ok));
        });
        return result;
    }

    /** Read-only introspection of a database integration; stores the schema snapshot. */
    public JsonNode introspect(UUID projectId, UUID integrationId, String environment, String schema) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Integration integration = find(projectId, integrationId);
        String engine = integration.getType();
        if (!engine.equals("postgres") && !engine.equals("mysql") && !engine.equals("mongodb")) {
            throw ApiException.unprocessable(ErrorCodes.VALIDATION_FAILED,
                    "Introspection is supported for postgres, mysql and mongodb integrations");
        }
        String env = environmentOrDefault(environment);
        String variable = integration.getKey().toUpperCase(Locale.ROOT) + (engine.equals("mongodb") ? "_URI" : "_DSN");
        Map<String, String> values = environmentResolver.resolveOnly(pa.project(), env,
                contract(integration.getConfig()));
        String dsn = values.get(variable);
        if (dsn == null || dsn.isBlank()) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, ErrorCodes.MISSING_CREDENTIALS,
                    "Add a credential for " + variable + " (environment '" + env + "') to introspect this database")
                    .withExtension("missing", List.of(variable));
        }
        ObjectNode request = Json.object();
        request.put("engine", engine);
        request.put("dsn", dsn);
        request.put("integrationKey", integration.getKey());
        String effectiveSchema = schema != null && !schema.isBlank() ? schema
                : Json.text(integration.getConfig(), "defaultSchema");
        if (effectiveSchema != null) {
            request.put("schema", effectiveSchema);
        }
        if (engine.equals("mongodb")) {
            request.put("database", Json.text(integration.getConfig(), "database"));
        }
        request.put("allowPrivateNetworks", ssrfGuard.allowPrivateNetworks());
        JsonNode result = generator.introspect(request);
        JsonNode snapshot = result.path("snapshot");
        tx.executeWithoutResult(status -> {
            Integration current = integrations.findById(integrationId).orElseThrow(
                    () -> ApiException.notFound("Integration"));
            DatabaseConnection connection = databaseConnections.findById(integrationId).orElseGet(() -> {
                projection.sync(current);
                return databaseConnections.findById(integrationId).orElseThrow();
            });
            if (snapshot.isObject()) {
                connection.storeSnapshot(snapshot, clock.instant());
            }
            current.recordTest(Integration.Status.OK, "Introspection succeeded", clock.instant());
            audit.record(AuditRecord.of("integration.introspect").project(pa.organizationId(), projectId)
                    .target("integration", integrationId)
                    .meta("key", current.getKey())
                    .meta("environment", env)
                    .meta("tables", snapshot.path("tables").size()));
        });
        ObjectNode preview = Json.object();
        preview.set("integration", integration.getConfig().deepCopy());
        preview.set("tools", arrayOrEmpty(result.get("tools")));
        preview.set("resources", arrayOrEmpty(result.get("resources")));
        preview.set("warnings", arrayOrEmpty(result.get("warnings")));
        preview.set("snapshot", snapshot.isMissingNode() ? Json.object() : snapshot);
        return preview;
    }

    /** OpenAPI import preview; nothing is stored. */
    public JsonNode importOpenApi(UUID projectId, ObjectNode body) {
        access.require(projectId, ProjectRole.EDITOR);
        String url = Json.text(body, "url");
        String spec = Json.text(body, "spec");
        if ((url == null || url.isBlank()) == (spec == null || spec.isBlank())) {
            throw ApiException.validation("Exactly one of url or spec is required");
        }
        if (url != null && !url.isBlank()) {
            ssrfGuard.check(url);
        }
        ObjectNode request = Json.object();
        if (url != null && !url.isBlank()) {
            request.put("url", url);
        } else {
            request.put("spec", spec);
        }
        for (String field : List.of("integrationKey", "baseUrl")) {
            String value = Json.text(body, field);
            if (value != null && !value.isBlank()) {
                request.put(field, value);
            }
        }
        Integer maxTools = Json.integer(body, "maxTools");
        if (maxTools != null) {
            if (maxTools < 1 || maxTools > 500) {
                throw ApiException.validation("maxTools", "must be between 1 and 500");
            }
            request.put("maxTools", maxTools);
        }
        request.put("allowPrivateNetworks", ssrfGuard.allowPrivateNetworks());
        return generator.importOpenApi(request);
    }

    /** Stores an accepted import preview (all-or-nothing); write tools start pending. */
    @Transactional
    public ApplyResult importApply(UUID projectId, ObjectNode body) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Integration integration = null;
        boolean createdIntegration = false;
        JsonNode integrationBody = body.get("integration");
        if (integrationBody != null && integrationBody.isObject()) {
            ObjectNode spec = validated((ObjectNode) integrationBody);
            integration = integrations.findByProjectIdAndKey(projectId, spec.path("id").asText()).orElse(null);
            if (integration == null) {
                integration = insert(pa, spec, integrations.maxPosition(projectId) + 1);
                createdIntegration = true;
            }
        }
        List<ObjectNode> toolSpecs = new ArrayList<>();
        List<FieldErrorDto> conflicts = new ArrayList<>();
        Set<String> names = new HashSet<>();
        JsonNode toolBodies = body.path("tools");
        for (int i = 0; i < toolBodies.size(); i++) {
            if (!toolBodies.get(i).isObject()) {
                throw ApiException.validation("tools[" + i + "]", "must be a ToolSpec object");
            }
            ObjectNode spec = toolService.validated((ObjectNode) toolBodies.get(i), "tools[" + i + "]");
            String name = spec.path("name").asText();
            if (!names.add(name) || tools.existsByProjectIdAndName(projectId, name)) {
                conflicts.add(new FieldErrorDto("tools[" + i + "].name", "tool '" + name + "' already exists"));
            }
            toolSpecs.add(spec);
        }
        List<ObjectNode> resourceSpecs = new ArrayList<>();
        JsonNode resourceBodies = body.path("resources");
        for (int i = 0; i < resourceBodies.size(); i++) {
            if (!resourceBodies.get(i).isObject()) {
                throw ApiException.validation("resources[" + i + "]", "must be a ResourceSpec object");
            }
            ObjectNode spec = resourceService.validated((ObjectNode) resourceBodies.get(i), "resources[" + i + "]");
            try {
                resourceService.requireUnique(projectId, spec, null);
            } catch (ApiException e) {
                conflicts.add(new FieldErrorDto("resources[" + i + "]", e.detail()));
            }
            resourceSpecs.add(spec);
        }
        if (!conflicts.isEmpty()) {
            throw ApiException.conflict("Some imported items already exist").withErrors(conflicts);
        }
        int toolPosition = tools.maxPosition(projectId) + 1;
        List<Tool> createdTools = new ArrayList<>();
        for (ObjectNode spec : toolSpecs) {
            createdTools.add(toolService.insert(pa.project(), spec, toolPosition++, "Imported"));
        }
        int resourcePosition = resources.maxPosition(projectId) + 1;
        List<Resource> createdResources = new ArrayList<>();
        for (ObjectNode spec : resourceSpecs) {
            createdResources.add(resourceService.insert(pa.project(), spec, resourcePosition++));
        }
        pa.project().touch();
        integrations.flush();
        if (createdIntegration) {
            audit.record(AuditRecord.of("integration.create").project(pa.organizationId(), projectId)
                    .target("integration", integration.getId())
                    .meta("key", integration.getKey())
                    .meta("type", integration.getType())
                    .meta("source", "import"));
        }
        audit.record(AuditRecord.of("import.apply").project(pa.organizationId(), projectId)
                .target("project", projectId)
                .meta("integration", integration == null ? null : integration.getKey())
                .meta("tools", createdTools.stream().map(Tool::getName).toList())
                .meta("resources", createdResources.stream().map(Resource::getName).toList()));
        return new ApplyResult(integration == null ? null : view(pa.project(), integration),
                toolViews.views(createdTools), createdResources.stream().map(ResourceDto::of).toList());
    }

    private Integration insert(ProjectAccess pa, ObjectNode spec, int position) {
        Integration integration = new Integration(pa.projectId());
        integration.applyConfig(spec);
        integration.setPosition(position);
        boolean writeEnabled = requireWritePermission(pa, integration, true);
        integrations.save(integration);
        projection.sync(integration);
        pa.project().touch();
        integrations.flush();
        if (writeEnabled) {
            manifests.auditWriteEnabled(pa.project(), List.of(integration.getKey()));
        }
        return integration;
    }

    /** Returns true when this change turns writes on for a database integration (requires ADMIN). */
    private static boolean requireWritePermission(ProjectAccess pa, Integration integration, boolean wasReadOnly) {
        if (integration.isDatabase() && !integration.isReadOnly() && wasReadOnly) {
            if (pa.role() != ProjectRole.ADMIN) {
                throw ApiException.forbidden("Turning readOnly off on a database integration requires the project "
                        + "ADMIN role");
            }
            return true;
        }
        return false;
    }

    private ObjectNode validated(ObjectNode body) {
        if (body == null) {
            throw ApiException.validation("An IntegrationSpec body is required");
        }
        ObjectNode spec = body.deepCopy();
        if (!spec.has("type")) {
            spec.put("type", "rest");
        }
        checks.requireValidFragment("IntegrationSpec", spec, "");
        return spec;
    }

    private void guardRestTarget(ObjectNode config, Map<String, String> values) {
        if (!"rest".equals(config.path("type").asText("rest"))) {
            return;
        }
        String baseUrl = values.getOrDefault(config.path("id").asText().toUpperCase(Locale.ROOT) + "_BASE_URL",
                Json.text(config, "baseUrl"));
        if (baseUrl != null && !baseUrl.isBlank()) {
            ssrfGuard.check(baseUrl);
        }
    }

    private IntegrationDto view(Project project, Integration integration) {
        return view(project, integration, tools.findByProjectIdOrderByPositionAscCreatedAtAsc(project.getId()),
                resources.findByProjectIdOrderByPositionAscCreatedAtAsc(project.getId()));
    }

    private IntegrationDto view(Project project, Integration i, List<Tool> projectTools,
                                List<Resource> projectResources) {
        DatabaseConnection connection = i.isDatabase() ? databaseConnections.findById(i.getId()).orElse(null) : null;
        UsedBy usedBy = usedBy(i.getKey(), projectTools, projectResources);
        List<EnvRequirement> requiredEnv = envRequirements.requirements(project, contract(i.getConfig()),
                EnvRequirementService.DEFAULT_ENVIRONMENT);
        return new IntegrationDto(i.getId(), i.getProjectId(), i.getKey(), i.getType(), i.getName(),
                i.getDescription(), i.isReadOnly(), ManifestKeyOrder.integration(i.getConfig()), i.getStatus().name(),
                i.getStatusMessage(),
                i.getLastTestedAt(), connection == null ? null : connection.getSchemaSnapshot(),
                connection == null ? null : connection.getIntrospectedAt(), usedBy, requiredEnv, i.getCreatedAt(),
                i.getUpdatedAt());
    }

    private UsedBy usedBy(UUID projectId, String key) {
        return usedBy(key, tools.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId),
                resources.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId));
    }

    private static UsedBy usedBy(String key, List<Tool> projectTools, List<Resource> projectResources) {
        List<String> toolNames = projectTools.stream().filter(t -> key.equals(t.getIntegrationKey()))
                .map(Tool::getName).toList();
        List<String> resourceNames = projectResources.stream()
                .filter(r -> key.equals(r.getSpec().path("handler").path("integration").asText(null)))
                .map(Resource::getName).toList();
        return new UsedBy(toolNames, resourceNames);
    }

    private static List<EnvVar> contract(ObjectNode integrationConfig) {
        ObjectNode manifest = Json.object();
        manifest.putArray("integrations").add(integrationConfig);
        return EnvContract.integrationEnv(manifest);
    }

    private Integration find(UUID projectId, UUID integrationId) {
        return integrations.findByIdAndProjectId(integrationId, projectId)
                .orElseThrow(() -> ApiException.notFound("Integration"));
    }

    private static String environmentOrDefault(String environment) {
        return environment == null || environment.isBlank() ? EnvRequirementService.DEFAULT_ENVIRONMENT : environment;
    }

    private static ArrayNode arrayOrEmpty(JsonNode node) {
        return node != null && node.isArray() ? (ArrayNode) node : Json.array();
    }

    private static ApiException duplicateKey(String key) {
        return ApiException.conflict("An integration with id '" + key + "' already exists in this project")
                .withErrors(List.of(new FieldErrorDto("id", "already exists")));
    }

    private static List<String> concat(List<String> a, List<String> b) {
        List<String> out = new ArrayList<>(a);
        out.addAll(b);
        return out;
    }

    private static String truncate(String value, int max) {
        return value == null || value.length() <= max ? value : value.substring(0, max);
    }
}
