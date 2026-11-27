package dev.mcpforge.manifest;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.client.GeneratorClient;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.common.validation.Slugs;
import dev.mcpforge.manifest.ManifestSchemaValidator.SchemaError;
import dev.mcpforge.project.Project;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRepository;
import dev.mcpforge.project.ProjectRole;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Manifest read/replace, validation through the generator, and environment requirements. */
@Service
public class ManifestService {

    public record ManifestResponse(ObjectNode manifest, int version) {
    }

    public record ValidationResult(boolean valid, JsonNode lint, List<SchemaError> schemaErrors) {
    }

    private final ProjectAccessService access;
    private final ProjectRepository projects;
    private final ManifestAssembler assembler;
    private final ManifestChecks checks;
    private final ManifestDecomposer decomposer;
    private final GeneratorClient generator;
    private final EnvRequirementService envRequirements;
    private final AuditService audit;

    public ManifestService(ProjectAccessService access, ProjectRepository projects, ManifestAssembler assembler,
                           ManifestChecks checks, ManifestDecomposer decomposer, GeneratorClient generator,
                           EnvRequirementService envRequirements, AuditService audit) {
        this.access = access;
        this.projects = projects;
        this.assembler = assembler;
        this.checks = checks;
        this.decomposer = decomposer;
        this.generator = generator;
        this.envRequirements = envRequirements;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public ManifestResponse get(UUID projectId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.VIEWER);
        return new ManifestResponse(assembler.assemble(pa.project()), pa.project().getVersion());
    }

    /** Replaces tools, resources, prompts, integrations and settings in one transaction. */
    @Transactional
    public Project replace(UUID projectId, JsonNode manifestInput, Integer expectedVersion) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Project project = pa.project();
        requireExpectedVersion(project, expectedVersion);
        ObjectNode manifest = checks.parse(manifestInput);
        checks.requireStorable(manifest);
        ManifestParts parts = ManifestCodec.split(manifest);
        applySlug(project, parts.slug());
        ManifestDecomposer.Result result = decomposer.apply(project, parts, new ManifestDecomposer.Options(
                CurrentPrincipal.userIdOrNull(), false, pa.role() == ProjectRole.ADMIN, "Manifest replaced"));
        audit.record(AuditRecord.of("manifest.replace").project(project.getOrganizationId(), projectId)
                .target("project", projectId)
                .meta("created", result.created())
                .meta("updated", result.updated())
                .meta("deleted", result.deleted())
                .meta("approvalsReset", result.approvalsReset().isEmpty() ? null : result.approvalsReset())
                .meta("version", project.getVersion()));
        auditWriteEnabled(project, result.writeEnabledIntegrations());
        return project;
    }

    /** Validates the given manifest (or the stored one) with the generator; 503 when it is down. */
    public ValidationResult validate(UUID projectId, JsonNode manifestInput) {
        ProjectAccess pa = access.require(projectId, ProjectRole.VIEWER);
        JsonNode manifest = manifestInput == null || manifestInput.isNull()
                ? assembler.assemble(pa.project()) : checks.parse(manifestInput);
        return validate(manifest);
    }

    public ValidationResult validate(JsonNode manifest) {
        JsonNode response = generator.validate(manifest);
        List<SchemaError> schemaErrors = new ArrayList<>();
        response.path("schemaErrors").forEach(e -> schemaErrors.add(
                new SchemaError(e.path("path").asText(""), e.path("message").asText(""))));
        JsonNode lint = response.path("lint");
        if (!lint.isObject()) {
            lint = emptyLint();
        }
        return new ValidationResult(response.path("valid").asBoolean(false), lint, schemaErrors);
    }

    public List<EnvRequirement> envRequirements(UUID projectId, String environment) {
        ProjectAccess pa = access.require(projectId, ProjectRole.VIEWER);
        return envRequirements.requirements(pa.project(), assembler.assemble(pa.project()), environment);
    }

    public static ObjectNode emptyLint() {
        ObjectNode lint = Json.object();
        lint.put("ok", true);
        lint.put("errors", 0);
        lint.put("warnings", 0);
        lint.putArray("issues");
        return lint;
    }

    public static void requireExpectedVersion(Project project, Integer expectedVersion) {
        if (expectedVersion != null && expectedVersion != project.getVersion()) {
            throw ApiException.conflict(ErrorCodes.STALE_VERSION, "The project was modified (version "
                    + project.getVersion() + ", expected " + expectedVersion + "); reload and retry")
                    .withExtension("currentVersion", project.getVersion());
        }
    }

    private void applySlug(Project project, String slug) {
        if (slug == null || slug.equals(project.getSlug())) {
            return;
        }
        if (!Slugs.isValid(slug)) {
            throw ApiException.validation("manifest.metadata.name", "must be a valid slug");
        }
        projects.findByOrganizationIdAndSlug(project.getOrganizationId(), slug)
                .filter(other -> !other.getId().equals(project.getId()))
                .ifPresent(other -> {
                    throw ApiException.conflict("Another project in this organization already uses the name '"
                            + slug + "'");
                });
        project.setSlug(slug);
    }

    public void auditWriteEnabled(Project project, List<String> integrationKeys) {
        for (String key : integrationKeys) {
            audit.record(AuditRecord.of("integration.write_enabled")
                    .project(project.getOrganizationId(), project.getId())
                    .target("integration", key)
                    .meta("readOnly", false));
        }
    }
}
