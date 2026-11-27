package dev.mcpforge.manifest;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.integration.Integration;
import dev.mcpforge.integration.IntegrationRepository;
import dev.mcpforge.project.Project;
import dev.mcpforge.prompt.PromptRepository;
import dev.mcpforge.resource.ResourceRepository;
import dev.mcpforge.tool.Tool;
import dev.mcpforge.tool.ToolRepository;
import dev.mcpforge.user.UserRef;
import dev.mcpforge.user.UserRefResolver;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/** Rebuilds a project's manifest from its canonical tables. */
@Component
public class ManifestAssembler {

    private final ToolRepository tools;
    private final ResourceRepository resources;
    private final PromptRepository prompts;
    private final IntegrationRepository integrations;
    private final UserRefResolver userRefs;

    public ManifestAssembler(ToolRepository tools, ResourceRepository resources, PromptRepository prompts,
                             IntegrationRepository integrations, UserRefResolver userRefs) {
        this.tools = tools;
        this.resources = resources;
        this.prompts = prompts;
        this.integrations = integrations;
        this.userRefs = userRefs;
    }

    @Transactional(readOnly = true)
    public ObjectNode assemble(Project project) {
        return assemble(project, project.getSettings(), project.getLanguage());
    }

    /** The manifest the project would have with different settings (used to validate settings updates). */
    @Transactional(readOnly = true)
    public ObjectNode assemble(Project project, JsonNode settings, String language) {
        UUID projectId = project.getId();
        List<Tool> toolRows = tools.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId);
        Map<UUID, String> approverLabels = new HashMap<>();
        userRefs.resolve(toolRows.stream().map(Tool::getApprovedBy).toList())
                .forEach((id, ref) -> approverLabels.put(id, label(ref)));
        return ManifestCodec.assemble(
                new ManifestCodec.ProjectView(project.getSlug(), project.getName(), project.getDescription(),
                        project.getDomain(), language, settings),
                integrations.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId).stream()
                        .map(Integration::getConfig).toList(),
                toolRows.stream().map(ManifestAssembler::view).toList(),
                resources.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId).stream()
                        .map(r -> new ManifestCodec.ItemView(r.getSpec(), r.isEnabled())).toList(),
                prompts.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId).stream()
                        .map(p -> new ManifestCodec.ItemView(p.getSpec(), p.isEnabled())).toList(),
                approverLabels);
    }

    public static ManifestCodec.ToolView view(Tool tool) {
        return new ManifestCodec.ToolView(tool.getSpec(), tool.isEnabled(), tool.getOperation(),
                tool.getApprovalStatus(), tool.getApprovedBy(), tool.getApprovedAt(), tool.getApprovalNote());
    }

    private static String label(UserRef ref) {
        return ref.email() != null ? ref.email() : ref.displayName();
    }
}
