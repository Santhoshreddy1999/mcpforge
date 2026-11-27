package dev.mcpforge.resource;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.FieldErrorDto;
import dev.mcpforge.manifest.ManifestChecks;
import dev.mcpforge.manifest.ManifestCodec;
import dev.mcpforge.project.Project;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ResourceService {

    public record ResourceDto(UUID id, UUID projectId, String name, String uri, String title, String description,
                              String mimeType, boolean enabled, ObjectNode spec, int position, Instant createdAt,
                              Instant updatedAt) {

        public static ResourceDto of(Resource r) {
            return new ResourceDto(r.getId(), r.getProjectId(), r.getName(), r.getUri(), r.getTitle(),
                    r.getDescription(), r.getMimeType(), r.isEnabled(),
                    ManifestCodec.renderResource(new ManifestCodec.ItemView(r.getSpec(), r.isEnabled())), r.getPosition(),
                    r.getCreatedAt(), r.getUpdatedAt());
        }
    }

    private final ResourceRepository resources;
    private final ProjectAccessService access;
    private final ManifestChecks checks;
    private final AuditService audit;

    public ResourceService(ResourceRepository resources, ProjectAccessService access, ManifestChecks checks,
                           AuditService audit) {
        this.resources = resources;
        this.access = access;
        this.checks = checks;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public List<ResourceDto> list(UUID projectId) {
        access.require(projectId, ProjectRole.VIEWER);
        return resources.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId).stream().map(ResourceDto::of)
                .toList();
    }

    @Transactional(readOnly = true)
    public ResourceDto get(UUID projectId, UUID resourceId) {
        access.require(projectId, ProjectRole.VIEWER);
        return ResourceDto.of(find(projectId, resourceId));
    }

    @Transactional
    public ResourceDto create(UUID projectId, ObjectNode body) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        ObjectNode spec = validated(body, "");
        requireUnique(projectId, spec, null);
        Resource resource = insert(pa.project(), spec, resources.maxPosition(projectId) + 1);
        audit.record(AuditRecord.of("resource.create").project(pa.organizationId(), projectId)
                .target("resource", resource.getId()).meta("name", resource.getName()));
        return ResourceDto.of(resource);
    }

    @Transactional
    public ResourceDto update(UUID projectId, UUID resourceId, ObjectNode body) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Resource resource = find(projectId, resourceId);
        ObjectNode spec = validated(body, "");
        requireUnique(projectId, spec, resource);
        boolean enabled = resource.isEnabled();
        resource.applySpec(spec);
        if (!spec.has("enabled")) {
            resource.setEnabled(enabled);
        }
        pa.project().touch();
        resources.flush();
        audit.record(AuditRecord.of("resource.update").project(pa.organizationId(), projectId)
                .target("resource", resourceId).meta("name", resource.getName()));
        return ResourceDto.of(resource);
    }

    @Transactional
    public ResourceDto setEnabled(UUID projectId, UUID resourceId, boolean enabled) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Resource resource = find(projectId, resourceId);
        if (resource.isEnabled() != enabled) {
            resource.setEnabled(enabled);
            pa.project().touch();
            resources.flush();
            audit.record(AuditRecord.of("resource.update").project(pa.organizationId(), projectId)
                    .target("resource", resourceId).meta("name", resource.getName()).meta("enabled", enabled));
        }
        return ResourceDto.of(resource);
    }

    @Transactional
    public void delete(UUID projectId, UUID resourceId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Resource resource = find(projectId, resourceId);
        resources.delete(resource);
        pa.project().touch();
        resources.flush();
        audit.record(AuditRecord.of("resource.delete").project(pa.organizationId(), projectId)
                .target("resource", resourceId).meta("name", resource.getName()));
    }

    public Resource insert(Project project, ObjectNode spec, int position) {
        Resource resource = new Resource(project.getId());
        resource.applySpec(spec);
        resource.setEnabled(spec.path("enabled").asBoolean(true));
        resource.setPosition(position);
        resources.save(resource);
        project.touch();
        return resource;
    }

    public ObjectNode validated(ObjectNode body, String fieldPrefix) {
        if (body == null) {
            throw ApiException.validation("A ResourceSpec body is required");
        }
        ObjectNode spec = body.deepCopy();
        checks.requireValidFragment("ResourceSpec", spec, fieldPrefix);
        return spec;
    }

    public void requireUnique(UUID projectId, ObjectNode spec, Resource current) {
        String name = spec.path("name").asText();
        String uri = spec.path("uri").asText();
        if ((current == null || !current.getName().equals(name)) && resources.existsByProjectIdAndName(projectId, name)) {
            throw ApiException.conflict("A resource named '" + name + "' already exists in this project")
                    .withErrors(List.of(new FieldErrorDto("name", "already exists")));
        }
        if ((current == null || !current.getUri().equals(uri)) && resources.existsByProjectIdAndUri(projectId, uri)) {
            throw ApiException.conflict("A resource with URI '" + uri + "' already exists in this project")
                    .withErrors(List.of(new FieldErrorDto("uri", "already exists")));
        }
    }

    private Resource find(UUID projectId, UUID resourceId) {
        return resources.findByIdAndProjectId(resourceId, projectId)
                .orElseThrow(() -> ApiException.notFound("Resource"));
    }
}
