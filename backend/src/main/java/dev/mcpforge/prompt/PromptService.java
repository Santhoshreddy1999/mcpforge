package dev.mcpforge.prompt;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.FieldErrorDto;
import dev.mcpforge.manifest.ManifestChecks;
import dev.mcpforge.manifest.ManifestCodec;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PromptService {

    public record PromptDto(UUID id, UUID projectId, String name, String title, String description, boolean enabled,
                            ObjectNode spec, int position, Instant createdAt, Instant updatedAt) {

        static PromptDto of(Prompt p) {
            return new PromptDto(p.getId(), p.getProjectId(), p.getName(), p.getTitle(), p.getDescription(),
                    p.isEnabled(), ManifestCodec.renderPrompt(new ManifestCodec.ItemView(p.getSpec(), p.isEnabled())),
                    p.getPosition(), p.getCreatedAt(), p.getUpdatedAt());
        }
    }

    private final PromptRepository prompts;
    private final ProjectAccessService access;
    private final ManifestChecks checks;
    private final AuditService audit;

    public PromptService(PromptRepository prompts, ProjectAccessService access, ManifestChecks checks,
                         AuditService audit) {
        this.prompts = prompts;
        this.access = access;
        this.checks = checks;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public List<PromptDto> list(UUID projectId) {
        access.require(projectId, ProjectRole.VIEWER);
        return prompts.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId).stream().map(PromptDto::of).toList();
    }

    @Transactional(readOnly = true)
    public PromptDto get(UUID projectId, UUID promptId) {
        access.require(projectId, ProjectRole.VIEWER);
        return PromptDto.of(find(projectId, promptId));
    }

    @Transactional
    public PromptDto create(UUID projectId, ObjectNode body) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        ObjectNode spec = validated(body);
        String name = spec.path("name").asText();
        if (prompts.existsByProjectIdAndName(projectId, name)) {
            throw duplicate(name);
        }
        Prompt prompt = new Prompt(projectId);
        prompt.applySpec(spec);
        prompt.setEnabled(spec.path("enabled").asBoolean(true));
        prompt.setPosition(prompts.maxPosition(projectId) + 1);
        prompts.save(prompt);
        pa.project().touch();
        prompts.flush();
        audit.record(AuditRecord.of("prompt.create").project(pa.organizationId(), projectId)
                .target("prompt", prompt.getId()).meta("name", name));
        return PromptDto.of(prompt);
    }

    @Transactional
    public PromptDto update(UUID projectId, UUID promptId, ObjectNode body) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Prompt prompt = find(projectId, promptId);
        ObjectNode spec = validated(body);
        String name = spec.path("name").asText();
        if (!name.equals(prompt.getName()) && prompts.existsByProjectIdAndName(projectId, name)) {
            throw duplicate(name);
        }
        boolean enabled = prompt.isEnabled();
        prompt.applySpec(spec);
        if (!spec.has("enabled")) {
            prompt.setEnabled(enabled);
        }
        pa.project().touch();
        prompts.flush();
        audit.record(AuditRecord.of("prompt.update").project(pa.organizationId(), projectId)
                .target("prompt", promptId).meta("name", name));
        return PromptDto.of(prompt);
    }

    @Transactional
    public PromptDto setEnabled(UUID projectId, UUID promptId, boolean enabled) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Prompt prompt = find(projectId, promptId);
        if (prompt.isEnabled() != enabled) {
            prompt.setEnabled(enabled);
            pa.project().touch();
            prompts.flush();
            audit.record(AuditRecord.of("prompt.update").project(pa.organizationId(), projectId)
                    .target("prompt", promptId).meta("name", prompt.getName()).meta("enabled", enabled));
        }
        return PromptDto.of(prompt);
    }

    @Transactional
    public void delete(UUID projectId, UUID promptId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Prompt prompt = find(projectId, promptId);
        prompts.delete(prompt);
        pa.project().touch();
        prompts.flush();
        audit.record(AuditRecord.of("prompt.delete").project(pa.organizationId(), projectId)
                .target("prompt", promptId).meta("name", prompt.getName()));
    }

    private ObjectNode validated(ObjectNode body) {
        if (body == null) {
            throw ApiException.validation("A PromptSpec body is required");
        }
        ObjectNode spec = body.deepCopy();
        checks.requireValidFragment("PromptSpec", spec, "");
        return spec;
    }

    private Prompt find(UUID projectId, UUID promptId) {
        return prompts.findByIdAndProjectId(promptId, projectId).orElseThrow(() -> ApiException.notFound("Prompt"));
    }

    private static ApiException duplicate(String name) {
        return ApiException.conflict("A prompt named '" + name + "' already exists in this project")
                .withErrors(List.of(new FieldErrorDto("name", "already exists")));
    }
}
