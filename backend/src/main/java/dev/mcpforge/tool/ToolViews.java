package dev.mcpforge.tool;

import dev.mcpforge.manifest.ManifestAssembler;
import dev.mcpforge.manifest.ManifestCodec;
import dev.mcpforge.manifest.ManifestKeyOrder;
import dev.mcpforge.tool.ToolDtos.Approval;
import dev.mcpforge.tool.ToolDtos.ToolDto;
import dev.mcpforge.tool.ToolDtos.ToolRevisionDto;
import dev.mcpforge.user.UserRef;
import dev.mcpforge.user.UserRefResolver;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Component;

/** Renders tools with {@code spec.approval} and {@code spec.enabled} mirrored from the columns. */
@Component
public class ToolViews {

    private final UserRefResolver userRefs;

    public ToolViews(UserRefResolver userRefs) {
        this.userRefs = userRefs;
    }

    public ToolDto view(Tool tool) {
        return views(List.of(tool)).get(0);
    }

    public List<ToolDto> views(Collection<Tool> tools) {
        Map<UUID, UserRef> refs = userRefs.resolve(tools.stream().map(Tool::getApprovedBy).toList());
        Map<UUID, String> labels = new HashMap<>();
        refs.forEach((id, ref) -> labels.put(id, ref.email() != null ? ref.email() : ref.displayName()));
        return tools.stream().map(t -> new ToolDto(t.getId(), t.getProjectId(), t.getName(), t.getTitle(),
                t.getDescription(), t.isEnabled(), t.getOperation(),
                new Approval(t.getApprovalStatus(), refs.get(t.getApprovedBy()), t.getApprovedAt(),
                        t.getApprovalNote()),
                t.isRegistered(), t.getHandlerType(), t.getIntegrationKey(),
                ManifestCodec.renderTool(ManifestAssembler.view(t), labels), t.getVersion(), t.getRevision(),
                t.getPosition(), t.getCreatedAt(), t.getUpdatedAt())).toList();
    }

    public List<ToolRevisionDto> revisions(List<ToolRevision> revisions) {
        Map<UUID, UserRef> refs = userRefs.resolve(revisions.stream().map(ToolRevision::getCreatedBy)
                .filter(Objects::nonNull).toList());
        return revisions.stream().map(r -> new ToolRevisionDto(r.getRevision(),
                ManifestKeyOrder.definition("ToolSpec", r.getSpec()), r.getChangeNote(),
                refs.get(r.getCreatedBy()), r.getCreatedAt())).toList();
    }
}
