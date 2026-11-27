package dev.mcpforge.project;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.common.pagination.PageQuery;
import dev.mcpforge.common.pagination.PageResponse;
import dev.mcpforge.common.security.ApiKeyScopes;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.common.validation.Slugs;
import dev.mcpforge.deployment.DeploymentRepository;
import dev.mcpforge.manifest.ManifestAssembler;
import dev.mcpforge.manifest.ManifestChecks;
import dev.mcpforge.manifest.ManifestCodec;
import dev.mcpforge.manifest.ManifestDecomposer;
import dev.mcpforge.manifest.ManifestParts;
import dev.mcpforge.manifest.ManifestService;
import dev.mcpforge.org.OrgRole;
import dev.mcpforge.org.OrganizationMember;
import dev.mcpforge.org.OrganizationMemberRepository;
import dev.mcpforge.project.ProjectDtos.CreateProjectRequest;
import dev.mcpforge.project.ProjectDtos.ImportRequest;
import dev.mcpforge.project.ProjectDtos.ProjectDetail;
import dev.mcpforge.project.ProjectDtos.ProjectSummary;
import dev.mcpforge.project.ProjectDtos.UpdateProjectRequest;
import dev.mcpforge.server.ServerService;
import dev.mcpforge.template.TemplateService;
import jakarta.persistence.criteria.Predicate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class ProjectService {

    private static final Map<String, String> SORTS = Map.of("name", "name", "updatedAt", "updatedAt",
            "createdAt", "createdAt");

    private final ProjectRepository projects;
    private final ProjectAccessService access;
    private final OrganizationMemberRepository members;
    private final ManifestAssembler assembler;
    private final ManifestChecks checks;
    private final ManifestDecomposer decomposer;
    private final ManifestService manifests;
    private final TemplateService templates;
    private final ProjectViews views;
    private final ServerService servers;
    private final DeploymentRepository deployments;
    private final AuditService audit;
    private final TransactionTemplate tx;

    public ProjectService(ProjectRepository projects, ProjectAccessService access,
                          OrganizationMemberRepository members, ManifestAssembler assembler, ManifestChecks checks,
                          ManifestDecomposer decomposer, ManifestService manifests, TemplateService templates,
                          ProjectViews views, ServerService servers, DeploymentRepository deployments,
                          AuditService audit, PlatformTransactionManager transactionManager) {
        this.projects = projects;
        this.access = access;
        this.members = members;
        this.assembler = assembler;
        this.checks = checks;
        this.decomposer = decomposer;
        this.manifests = manifests;
        this.templates = templates;
        this.views = views;
        this.servers = servers;
        this.deployments = deployments;
        this.audit = audit;
        this.tx = new TransactionTemplate(transactionManager);
    }

    @Transactional(readOnly = true)
    public PageResponse<ProjectSummary> list(UUID organizationId, String q, String status, String language,
                                             Integer page, Integer size, String sort) {
        AuthPrincipal principal = CurrentPrincipal.require();
        PageQuery query = PageQuery.of(page, size, sort, SORTS, Sort.by(Sort.Direction.DESC, "updatedAt"));
        Visibility visibility = access.visibility(principal, organizationId);
        if (visibility.isEmpty()) {
            return PageResponse.of(List.of(), query, 0);
        }
        Project.Status statusFilter = parseEnum(Project.Status.class, status, "status");
        if (language != null && !language.isBlank() && !language.equals("python") && !language.equals("typescript")) {
            throw ApiException.validation("language", "must be python or typescript");
        }
        Specification<Project> spec = (root, cq, cb) -> {
            List<Predicate> predicates = new ArrayList<>();
            predicates.add(root.get("organizationId").in(visibility.organizationIds()));
            if (visibility.projectId() != null) {
                predicates.add(cb.equal(root.get("id"), visibility.projectId()));
            }
            if (q != null && !q.isBlank()) {
                String like = "%" + q.strip().toLowerCase(Locale.ROOT).replace("\\", "\\\\").replace("%", "\\%")
                        .replace("_", "\\_") + "%";
                predicates.add(cb.or(cb.like(cb.lower(root.get("name")), like, '\\'),
                        cb.like(cb.lower(root.get("slug")), like, '\\'),
                        cb.like(cb.lower(root.get("description")), like, '\\')));
            }
            if (statusFilter != null) {
                predicates.add(cb.equal(root.get("status"), statusFilter));
            }
            if (language != null && !language.isBlank()) {
                predicates.add(cb.equal(root.get("language"), language));
            }
            return cb.and(predicates.toArray(Predicate[]::new));
        };
        Page<Project> result = projects.findAll(spec, query.pageable());
        Map<UUID, ProjectRole> roles = access.rolesFor(principal, result.getContent());
        return PageResponse.of(views.summaries(result.getContent(), roles), query, result.getTotalElements());
    }

    @Transactional(readOnly = true)
    public ProjectDetail get(UUID projectId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.VIEWER);
        return views.detail(pa.project(), pa.role());
    }

    @Transactional
    public ProjectDetail create(CreateProjectRequest request) {
        UUID organizationId = resolveCreateOrganization(request.organizationId());
        ProjectRole role = creatorRole(organizationId);
        ObjectNode manifest;
        String source;
        boolean fromExternalSource;
        if (request.manifest() != null && !request.manifest().isNull()) {
            manifest = checks.parse(request.manifest());
            source = "manifest";
            fromExternalSource = true;
        } else if (request.templateId() != null && !request.templateId().isBlank()) {
            manifest = templates.manifest(request.templateId());
            source = "template";
            fromExternalSource = true;
        } else {
            manifest = ProjectBlueprints.blank(request.language(), request.wizard());
            source = request.wizard() != null ? "wizard" : "blank";
            fromExternalSource = false;
        }
        Project project = createFromManifest(organizationId, manifest, request.name(), request.description(),
                request.domain(), request.language(), "template".equals(source) ? request.templateId() : null,
                fromExternalSource, role, "Created");
        audit.record(AuditRecord.of("project.create").project(organizationId, project.getId())
                .target("project", project.getId())
                .meta("name", project.getName())
                .meta("source", source)
                .meta("templateId", project.getTemplateId()));
        return views.detail(project, role);
    }

    @Transactional
    public ProjectDetail importManifest(ImportRequest request) {
        UUID organizationId = resolveCreateOrganization(request.organizationId());
        ProjectRole role = creatorRole(organizationId);
        ObjectNode manifest = checks.parse(request.manifest());
        Project project = createFromManifest(organizationId, manifest, request.name(), null, null, null, null, true,
                role, "Imported");
        audit.record(AuditRecord.of("project.import").project(organizationId, project.getId())
                .target("project", project.getId())
                .meta("name", project.getName()));
        return views.detail(project, role);
    }

    @Transactional
    public ProjectDetail clone(UUID projectId, String name) {
        ProjectAccess source = access.require(projectId, ProjectRole.VIEWER);
        UUID organizationId = resolveCreateOrganization(source.organizationId());
        ProjectRole role = creatorRole(organizationId);
        ObjectNode manifest = assembler.assemble(source.project());
        Project copy = createFromManifest(organizationId, manifest, name, null, null, null,
                source.project().getTemplateId(), true, role, "Cloned from " + source.project().getSlug());
        audit.record(AuditRecord.of("project.clone").project(organizationId, copy.getId())
                .target("project", copy.getId())
                .meta("sourceProjectId", projectId)
                .meta("name", copy.getName()));
        return views.detail(copy, role);
    }

    @Transactional
    public ProjectDetail update(UUID projectId, UpdateProjectRequest request) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Project project = pa.project();
        List<String> changed = new ArrayList<>();
        if (request.name() != null) {
            if (request.name().isBlank()) {
                throw ApiException.validation("name", "must not be blank");
            }
            project.setName(request.name().strip());
            changed.add("name");
        }
        if (request.description() != null) {
            project.setDescription(request.description());
            changed.add("description");
        }
        if (request.domain() != null) {
            project.setDomain(request.domain().strip());
            changed.add("domain");
        }
        if (request.status() != null) {
            project.setStatus(Project.Status.valueOf(request.status()));
            changed.add("status");
        }
        if (request.language() != null && !request.language().equals(project.getLanguage())) {
            project.setLanguage(request.language());
            ObjectNode settings = project.getSettings().deepCopy();
            if (settings.get("runtime") instanceof ObjectNode runtime) {
                runtime.put("language", request.language());
            }
            project.setSettings(settings);
            changed.add("language");
        }
        if (!changed.isEmpty()) {
            project.touch();
            projects.flush();
            audit.record(AuditRecord.of("project.update").project(project.getOrganizationId(), projectId)
                    .target("project", projectId)
                    .meta("fields", changed));
        }
        return views.detail(project, pa.role());
    }

    @Transactional
    public ProjectDetail putSettings(UUID projectId, ObjectNode settings, Integer expectedVersion) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Project project = pa.project();
        ManifestService.requireExpectedVersion(project, expectedVersion);
        ObjectNode normalized = normalizeSettings(settings);
        String language = settings.path("runtime").path("language").asText(project.getLanguage());
        if (!language.equals("python") && !language.equals("typescript")) {
            throw ApiException.validation("settings.runtime.language", "must be python or typescript");
        }
        checks.requireStorable(assembler.assemble(project, normalized, language));
        project.setSettings(normalized);
        project.setLanguage(language);
        project.touch();
        projects.flush();
        audit.record(AuditRecord.of("project.update").project(project.getOrganizationId(), projectId)
                .target("project", projectId)
                .meta("fields", List.of("settings")));
        return views.detail(project, pa.role());
    }

    /** Stops the project's servers through the runtime, then deletes it with everything it owns. */
    public void delete(UUID projectId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.ADMIN);
        Project project = pa.project();
        servers.shutdownForDeletion(project);
        tx.executeWithoutResult(status -> {
            deployments.deleteByProjectId(projectId);
            projects.deleteById(projectId);
            projects.flush();
            audit.record(AuditRecord.of("project.delete").organization(project.getOrganizationId())
                    .target("project", projectId)
                    .meta("name", project.getName())
                    .meta("slug", project.getSlug()));
        });
    }

    @Transactional(readOnly = true)
    public ObjectNode export(UUID projectId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.VIEWER);
        return assembler.assemble(pa.project());
    }

    @Transactional(readOnly = true)
    public Project load(UUID projectId) {
        return access.require(projectId, ProjectRole.VIEWER).project();
    }

    /**
     * Creates a project from a manifest. {@code name}, {@code description}, {@code domain} and
     * {@code language} override the manifest when given.
     */
    Project createFromManifest(UUID organizationId, ObjectNode manifest, String name, String description,
                               String domain, String language, String templateId, boolean resetApprovals,
                               ProjectRole creatorRole, String changeNote) {
        ObjectNode metadata = manifest.get("metadata") instanceof ObjectNode m ? m : manifest.putObject("metadata");
        String manifestSlug = Json.text(metadata, "name");
        if (name != null && !name.isBlank()) {
            metadata.put("displayName", name.strip());
        }
        if (description != null) {
            metadata.put("description", description);
        }
        if (domain != null) {
            if (domain.isBlank()) {
                metadata.remove("domain");
            } else {
                metadata.put("domain", domain.strip());
            }
        }
        if (language != null) {
            ObjectNode runtime = manifest.get("runtime") instanceof ObjectNode r ? r : manifest.putObject("runtime");
            runtime.put("language", language);
        }
        String displayName = Json.text(metadata, "displayName");
        String base = name != null && !name.isBlank() ? Slugs.slugify(name, "project")
                : Slugs.isValid(manifestSlug) ? manifestSlug : Slugs.slugify(displayName, "project");
        String slug = Slugs.unique(base, candidate -> projects.existsByOrganizationIdAndSlug(organizationId,
                candidate));
        metadata.put("name", slug);
        checks.requireStorable(manifest);
        ManifestParts parts = ManifestCodec.split(manifest);
        Project project = new Project(organizationId, parts.displayName(), slug, parts.settings(),
                CurrentPrincipal.userIdOrNull());
        project.setTemplateId(templateId);
        projects.save(project);
        ManifestDecomposer.Result result = decomposer.apply(project, parts, new ManifestDecomposer.Options(
                CurrentPrincipal.userIdOrNull(), resetApprovals, creatorRole == ProjectRole.ADMIN, changeNote));
        manifests.auditWriteEnabled(project, result.writeEnabledIntegrations());
        return project;
    }

    /** The organization a new project goes to; requires DEVELOPER (or an unbound projects:write key). */
    UUID resolveCreateOrganization(UUID requested) {
        AuthPrincipal principal = CurrentPrincipal.require();
        if (principal.isApiKey()) {
            if (principal.apiKeyProjectId() != null) {
                throw ApiException.forbidden("Project-bound API keys cannot create projects");
            }
            if (!principal.hasScope(ApiKeyScopes.PROJECTS_WRITE)) {
                throw ApiException.forbidden("API key scope projects:write is required to create projects");
            }
            if (requested != null && !requested.equals(principal.apiKeyOrganizationId())) {
                throw ApiException.notFound("Organization");
            }
            return principal.apiKeyOrganizationId();
        }
        UUID organizationId = requested;
        if (organizationId == null) {
            organizationId = members.findByUserIdOrderByCreatedAtAsc(principal.userId()).stream().findFirst()
                    .map(OrganizationMember::getOrganizationId)
                    .orElseThrow(() -> ApiException.validation("organizationId",
                            "you are not a member of any organization"));
        }
        OrgRole role = members.findByOrganizationIdAndUserId(organizationId, principal.userId())
                .map(OrganizationMember::getRole)
                .orElseThrow(() -> ApiException.notFound("Organization"));
        if (!role.atLeast(OrgRole.DEVELOPER)) {
            throw ApiException.forbidden("Organization role DEVELOPER is required to create projects");
        }
        return organizationId;
    }

    ProjectRole creatorRole(UUID organizationId) {
        AuthPrincipal principal = CurrentPrincipal.require();
        if (principal.isApiKey()) {
            return EffectiveRoles.forScopes(principal.scopes());
        }
        OrgRole role = members.findByOrganizationIdAndUserId(organizationId, principal.userId())
                .map(OrganizationMember::getRole).orElse(null);
        return EffectiveRoles.forUser(role, null);
    }

    static ObjectNode normalizeSettings(JsonNode settings) {
        ObjectNode out = Json.object();
        ObjectNode metadata = out.putObject("metadata");
        JsonNode inMeta = settings.path("metadata");
        metadata.put("version", Json.text(inMeta, "version", ManifestCodec.DEFAULT_VERSION));
        metadata.set("tags", inMeta.path("tags").isArray() ? inMeta.get("tags").deepCopy() : Json.array());
        for (String section : ManifestCodec.SETTINGS_SECTIONS) {
            JsonNode value = settings.get(section);
            if (value != null && !value.isNull() && !(value.isContainerNode() && value.isEmpty())) {
                out.set(section, value.deepCopy());
            }
        }
        return out;
    }

    private static <E extends Enum<E>> E parseEnum(Class<E> type, String value, String field) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return Enum.valueOf(type, value.strip().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            throw ApiException.validation(field, "unsupported value '" + value + "'");
        }
    }
}
