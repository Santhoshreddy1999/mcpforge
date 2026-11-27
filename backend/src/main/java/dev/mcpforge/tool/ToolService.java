package dev.mcpforge.tool;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.errors.FieldErrorDto;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.manifest.ManifestChecks;
import dev.mcpforge.manifest.ManifestCodec;
import dev.mcpforge.project.Project;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import dev.mcpforge.tool.ToolDtos.ToolDto;
import dev.mcpforge.tool.ToolDtos.ToolRevisionDto;
import java.time.Clock;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Tool CRUD with the approval rules: {@code approval} in bodies is ignored, new write tools start
 * pending, review-relevant changes reset approvals, and only interactive project ADMINs review.
 */
@Service
public class ToolService {

    private final ToolRepository tools;
    private final ToolRevisionRepository revisions;
    private final ProjectAccessService access;
    private final ManifestChecks checks;
    private final ToolViews views;
    private final AuditService audit;
    private final Clock clock;

    public ToolService(ToolRepository tools, ToolRevisionRepository revisions, ProjectAccessService access,
                       ManifestChecks checks, ToolViews views, AuditService audit, Clock clock) {
        this.tools = tools;
        this.revisions = revisions;
        this.access = access;
        this.checks = checks;
        this.views = views;
        this.audit = audit;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<ToolDto> list(UUID projectId, String q, Boolean enabled, String operation) {
        access.require(projectId, ProjectRole.VIEWER);
        String needle = q == null || q.isBlank() ? null : q.strip().toLowerCase(Locale.ROOT);
        List<Tool> rows = tools.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId).stream()
                .filter(t -> enabled == null || t.isEnabled() == enabled)
                .filter(t -> operation == null || operation.isBlank() || operation.equals(t.getOperation()))
                .filter(t -> needle == null || t.getName().contains(needle)
                        || (t.getTitle() != null && t.getTitle().toLowerCase(Locale.ROOT).contains(needle))
                        || t.getDescription().toLowerCase(Locale.ROOT).contains(needle))
                .toList();
        return views.views(rows);
    }

    @Transactional(readOnly = true)
    public ToolDto get(UUID projectId, UUID toolId) {
        access.require(projectId, ProjectRole.VIEWER);
        return views.view(find(projectId, toolId));
    }

    @Transactional
    public ToolDto create(UUID projectId, ObjectNode body) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        ObjectNode spec = validated(body, "");
        if (tools.existsByProjectIdAndName(projectId, spec.path("name").asText())) {
            throw duplicateName(spec.path("name").asText());
        }
        Tool tool = insert(pa.project(), spec, tools.maxPosition(projectId) + 1, "Created");
        audit.record(AuditRecord.of("tool.create").project(pa.organizationId(), projectId)
                .target("tool", tool.getId())
                .meta("name", tool.getName())
                .meta("operation", tool.getOperation()));
        return views.view(tool);
    }

    /** All-or-nothing creation of several tools. */
    @Transactional
    public List<ToolDto> createBulk(UUID projectId, List<ObjectNode> bodies) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        List<ObjectNode> specs = new ArrayList<>();
        Set<String> names = new HashSet<>();
        List<FieldErrorDto> duplicates = new ArrayList<>();
        for (int i = 0; i < bodies.size(); i++) {
            ObjectNode spec = validated(bodies.get(i), "tools[" + i + "]");
            String name = spec.path("name").asText();
            if (!names.add(name) || tools.existsByProjectIdAndName(projectId, name)) {
                duplicates.add(new FieldErrorDto("tools[" + i + "].name", "duplicate tool name '" + name + "'"));
            }
            specs.add(spec);
        }
        if (!duplicates.isEmpty()) {
            throw ApiException.conflict("Tool names must be unique within a project").withErrors(duplicates);
        }
        int position = tools.maxPosition(projectId) + 1;
        List<Tool> created = new ArrayList<>();
        for (ObjectNode spec : specs) {
            Tool tool = insert(pa.project(), spec, position++, "Created (bulk)");
            created.add(tool);
            audit.record(AuditRecord.of("tool.create").project(pa.organizationId(), projectId)
                    .target("tool", tool.getId())
                    .meta("name", tool.getName())
                    .meta("operation", tool.getOperation())
                    .meta("bulk", true));
        }
        return views.views(created);
    }

    @Transactional
    public ToolDto update(UUID projectId, UUID toolId, ObjectNode body) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Tool tool = find(projectId, toolId);
        ObjectNode input = body.deepCopy();
        JsonNode note = input.remove("changeNote");
        String changeNote = note == null || note.isNull() ? null : truncate(note.asText(), 500);
        ObjectNode spec = validated(input, "");
        String newName = spec.path("name").asText();
        if (!newName.equals(tool.getName()) && tools.existsByProjectIdAndName(projectId, newName)) {
            throw duplicateName(newName);
        }
        ObjectNode previous = tool.getSpec();
        ApprovalStatus before = tool.getApprovalStatus();
        ApprovalStatus after = ApprovalPolicy.next(before, previous, spec);
        boolean keepEnabled = !spec.has("enabled");
        boolean enabled = tool.isEnabled();
        boolean specChanged = !previous.equals(spec);
        if (specChanged) {
            tool.applySpec(spec);
            tool.setRevision(tool.getRevision() + 1);
            if (keepEnabled) {
                tool.setEnabled(enabled);
            }
            revisions.save(new ToolRevision(tool.getId(), tool.getRevision(), spec.deepCopy(),
                    changeNote != null ? changeNote : renameNote(previous, spec), CurrentPrincipal.userIdOrNull()));
        }
        if (after != before) {
            tool.setApproval(after, null, null, null);
        }
        if (specChanged || after != before) {
            pa.project().touch();
            audit.record(AuditRecord.of("tool.update").project(pa.organizationId(), projectId)
                    .target("tool", tool.getId())
                    .meta("name", tool.getName())
                    .meta("revision", tool.getRevision())
                    .meta("renamedFrom", previous.path("name").asText().equals(newName) ? null
                            : previous.path("name").asText())
                    .meta("approvalReset", before == ApprovalStatus.APPROVED && after == ApprovalStatus.PENDING
                            ? true : null));
        }
        tools.flush();
        return views.view(tool);
    }

    @Transactional
    public ToolDto patch(UUID projectId, UUID toolId, Boolean enabled, Integer position) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Tool tool = find(projectId, toolId);
        List<String> fields = new ArrayList<>();
        if (enabled != null && enabled != tool.isEnabled()) {
            tool.setEnabled(enabled);
            fields.add("enabled");
        }
        if (position != null && position != tool.getPosition()) {
            List<Tool> ordered = new ArrayList<>(tools.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId));
            ordered.removeIf(t -> t.getId().equals(tool.getId()));
            ordered.add(Math.min(position, ordered.size()), tool);
            for (int i = 0; i < ordered.size(); i++) {
                ordered.get(i).setPosition(i);
            }
            fields.add("position");
        }
        if (!fields.isEmpty()) {
            pa.project().touch();
            tools.flush();
            audit.record(AuditRecord.of("tool.update").project(pa.organizationId(), projectId)
                    .target("tool", tool.getId())
                    .meta("name", tool.getName())
                    .meta("fields", fields));
        }
        return views.view(tool);
    }

    @Transactional
    public ToolDto duplicate(UUID projectId, UUID toolId, String requestedName) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Tool source = find(projectId, toolId);
        String name;
        if (requestedName != null && !requestedName.isBlank()) {
            name = requestedName.strip();
            if (tools.existsByProjectIdAndName(projectId, name)) {
                throw duplicateName(name);
            }
        } else {
            name = freeCopyName(projectId, source.getName());
        }
        ObjectNode spec = source.getSpec().deepCopy();
        spec.put("name", name);
        spec = validated(spec, "");
        Tool copy = insert(pa.project(), spec, tools.maxPosition(projectId) + 1, "Duplicated from "
                + source.getName());
        copy.setEnabled(source.isEnabled());
        audit.record(AuditRecord.of("tool.create").project(pa.organizationId(), projectId)
                .target("tool", copy.getId())
                .meta("name", copy.getName())
                .meta("duplicatedFrom", source.getName()));
        return views.view(copy);
    }

    @Transactional
    public ToolDto review(UUID projectId, UUID toolId, boolean approve, String note) {
        ProjectAccess pa = access.requireInteractive(projectId, ProjectRole.ADMIN);
        Tool tool = find(projectId, toolId);
        if (!ApprovalPolicy.requiresApproval(tool.getOperation())) {
            throw ApiException.conflict(ErrorCodes.INVALID_STATE, "Read tools do not require approval");
        }
        AuthPrincipal principal = pa.principal();
        tool.setApproval(approve ? ApprovalStatus.APPROVED : ApprovalStatus.REJECTED, principal.userId(),
                clock.instant(), note == null || note.isBlank() ? null : note.strip());
        pa.project().touch();
        tools.flush();
        audit.record(AuditRecord.of(approve ? "tool.approve" : "tool.reject")
                .project(pa.organizationId(), projectId)
                .target("tool", tool.getId())
                .meta("name", tool.getName())
                .meta("operation", tool.getOperation())
                .meta("revision", tool.getRevision())
                .meta("note", tool.getApprovalNote()));
        return views.view(tool);
    }

    @Transactional
    public void delete(UUID projectId, UUID toolId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        Tool tool = find(projectId, toolId);
        List<String> dependents = tools.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId).stream()
                .filter(t -> !t.getId().equals(toolId))
                .filter(t -> Json.strings(t.getSpec(), "dependsOn").contains(tool.getName()))
                .map(Tool::getName).toList();
        if (!dependents.isEmpty()) {
            throw ApiException.conflict("Tool '" + tool.getName() + "' is used by: " + String.join(", ", dependents))
                    .withExtension("dependents", dependents);
        }
        tools.delete(tool);
        pa.project().touch();
        tools.flush();
        audit.record(AuditRecord.of("tool.delete").project(pa.organizationId(), projectId)
                .target("tool", toolId)
                .meta("name", tool.getName()));
    }

    @Transactional(readOnly = true)
    public List<ToolRevisionDto> revisions(UUID projectId, UUID toolId) {
        access.require(projectId, ProjectRole.VIEWER);
        Tool tool = find(projectId, toolId);
        return views.revisions(revisions.findByToolIdOrderByRevisionDesc(tool.getId()));
    }

    public Tool find(UUID projectId, UUID toolId) {
        return tools.findByIdAndProjectId(toolId, projectId).orElseThrow(() -> ApiException.notFound("Tool"));
    }

    /** Inserts a new tool from an already validated spec (approval derived from the operation). */
    public Tool insert(Project project, ObjectNode spec, int position, String changeNote) {
        Tool tool = new Tool(project.getId(), CurrentPrincipal.userIdOrNull());
        tool.applySpec(spec);
        tool.setEnabled(spec.path("enabled").asBoolean(true));
        tool.setApproval(ApprovalPolicy.initialStatus(tool.getOperation()), null, null, null);
        tool.setPosition(position);
        tools.save(tool);
        revisions.save(new ToolRevision(tool.getId(), 1, spec.deepCopy(), changeNote,
                CurrentPrincipal.userIdOrNull()));
        project.touch();
        return tool;
    }

    /** Validates a ToolSpec body and returns its stored form (without {@code approval}). */
    public ObjectNode validated(ObjectNode body, String fieldPrefix) {
        if (body == null) {
            throw ApiException.validation("A ToolSpec body is required");
        }
        ObjectNode spec = ManifestCodec.storedToolSpec(body);
        spec.remove("changeNote");
        checks.requireValidFragment("ToolSpec", spec, fieldPrefix);
        return spec;
    }

    private String freeCopyName(UUID projectId, String base) {
        for (int i = 1; i < 1000; i++) {
            String suffix = i == 1 ? "_copy" : "_copy_" + i;
            String head = base.length() + suffix.length() > 64 ? base.substring(0, 64 - suffix.length()) : base;
            String candidate = head + suffix;
            if (!tools.existsByProjectIdAndName(projectId, candidate)) {
                return candidate;
            }
        }
        throw ApiException.conflict("Could not find a free name for the copy");
    }

    private static String renameNote(JsonNode previous, JsonNode next) {
        String before = previous.path("name").asText();
        String after = next.path("name").asText();
        return before.equals(after) ? null : "Renamed from " + before;
    }

    private static ApiException duplicateName(String name) {
        return ApiException.conflict("A tool named '" + name + "' already exists in this project")
                .withErrors(List.of(new FieldErrorDto("name", "already exists")));
    }

    private static String truncate(String value, int max) {
        return value.length() <= max ? value : value.substring(0, max);
    }
}
