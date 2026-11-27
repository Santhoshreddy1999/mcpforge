package dev.mcpforge.manifest;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.integration.Integration;
import dev.mcpforge.integration.IntegrationProjection;
import dev.mcpforge.integration.IntegrationRepository;
import dev.mcpforge.project.Project;
import dev.mcpforge.prompt.Prompt;
import dev.mcpforge.prompt.PromptRepository;
import dev.mcpforge.resource.Resource;
import dev.mcpforge.resource.ResourceRepository;
import dev.mcpforge.tool.ApprovalPolicy;
import dev.mcpforge.tool.ApprovalStatus;
import dev.mcpforge.tool.Tool;
import dev.mcpforge.tool.ToolRepository;
import dev.mcpforge.tool.ToolRevision;
import dev.mcpforge.tool.ToolRevisionRepository;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/**
 * Writes manifest parts into the canonical tables of a project: upsert by name (tools, resources,
 * prompts) or key (integrations), delete rows missing from the manifest. Must run inside the
 * caller's transaction; unique constraints are deferred so renames and swaps are safe.
 */
@Component
public class ManifestDecomposer {

    /**
     * @param resetApprovals    imports, templates, AI drafts and clones: every write tool becomes pending
     * @param allowWriteEnable  caller may turn {@code readOnly} off on database integrations (project ADMIN)
     */
    public record Options(UUID actorId, boolean resetApprovals, boolean allowWriteEnable, String changeNote) {
    }

    public record Result(int created, int updated, int deleted, List<String> writeEnabledIntegrations,
                         List<String> approvalsReset) {
    }

    private final ToolRepository tools;
    private final ToolRevisionRepository revisions;
    private final ResourceRepository resources;
    private final PromptRepository prompts;
    private final IntegrationRepository integrations;
    private final IntegrationProjection projection;

    public ManifestDecomposer(ToolRepository tools, ToolRevisionRepository revisions, ResourceRepository resources,
                              PromptRepository prompts, IntegrationRepository integrations,
                              IntegrationProjection projection) {
        this.tools = tools;
        this.revisions = revisions;
        this.resources = resources;
        this.prompts = prompts;
        this.integrations = integrations;
        this.projection = projection;
    }

    public Result apply(Project project, ManifestParts parts, Options options) {
        UUID projectId = project.getId();
        project.setName(parts.displayName());
        project.setDescription(parts.description());
        project.setDomain(parts.domain());
        project.setLanguage(parts.language());
        project.setSettings(parts.settings());

        Counter counter = new Counter();
        List<String> writeEnabled = new ArrayList<>();
        List<String> approvalsReset = new ArrayList<>();

        Map<String, Integration> existingIntegrations = byKey(
                integrations.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId), Integration::getKey);
        int position = 0;
        for (ObjectNode spec : parts.integrations()) {
            Integration integration = existingIntegrations.remove(spec.path("id").asText());
            boolean wasReadOnly = integration == null || integration.isReadOnly();
            boolean isNew = integration == null;
            if (isNew) {
                integration = new Integration(projectId);
            } else if (!integration.getConfig().equals(spec)) {
                counter.updated++;
            }
            integration.applyConfig(spec);
            integration.setPosition(position++);
            if (integration.isDatabase() && !integration.isReadOnly() && wasReadOnly) {
                if (!options.allowWriteEnable()) {
                    throw ApiException.forbidden("Integration '" + integration.getKey() + "' has readOnly: false; "
                            + "enabling writes on a database integration requires the project ADMIN role");
                }
                writeEnabled.add(integration.getKey());
            }
            if (isNew) {
                integrations.save(integration);
                counter.created++;
            }
            projection.sync(integration);
        }
        counter.deleted += existingIntegrations.size();
        integrations.deleteAll(existingIntegrations.values());

        Map<String, Tool> existingTools = byKey(tools.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId),
                Tool::getName);
        position = 0;
        for (ObjectNode spec : parts.tools()) {
            ObjectNode stored = ManifestCodec.storedToolSpec(spec);
            Tool tool = existingTools.remove(stored.path("name").asText());
            String operation = ApprovalPolicy.operation(stored);
            if (tool == null) {
                tool = new Tool(projectId, options.actorId());
                tool.applySpec(stored);
                tool.setEnabled(stored.path("enabled").asBoolean(true));
                tool.setApproval(ApprovalPolicy.initialStatus(operation), null, null, null);
                tool.setPosition(position++);
                tools.save(tool);
                revisions.save(new ToolRevision(tool.getId(), 1, stored.deepCopy(), options.changeNote(),
                        options.actorId()));
                counter.created++;
                continue;
            }
            ApprovalStatus next = options.resetApprovals() ? ApprovalPolicy.initialStatus(operation)
                    : ApprovalPolicy.next(tool.getApprovalStatus(), tool.getSpec(), stored);
            if (next != tool.getApprovalStatus()) {
                if (tool.getApprovalStatus() == ApprovalStatus.APPROVED) {
                    approvalsReset.add(tool.getName());
                }
                tool.setApproval(next, null, null, null);
            }
            if (!tool.getSpec().equals(stored)) {
                tool.applySpec(stored);
                tool.setRevision(tool.getRevision() + 1);
                revisions.save(new ToolRevision(tool.getId(), tool.getRevision(), stored.deepCopy(),
                        options.changeNote(), options.actorId()));
                counter.updated++;
            }
            tool.setEnabled(stored.path("enabled").asBoolean(true));
            tool.setPosition(position++);
        }
        counter.deleted += existingTools.size();
        tools.deleteAll(existingTools.values());

        Map<String, Resource> existingResources = byKey(
                resources.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId), Resource::getName);
        position = 0;
        for (ObjectNode spec : parts.resources()) {
            Resource resource = existingResources.remove(spec.path("name").asText());
            boolean isNew = resource == null;
            if (isNew) {
                resource = new Resource(projectId);
            } else if (!resource.getSpec().equals(spec)) {
                counter.updated++;
            }
            resource.applySpec(spec);
            resource.setEnabled(spec.path("enabled").asBoolean(true));
            resource.setPosition(position++);
            if (isNew) {
                resources.save(resource);
                counter.created++;
            }
        }
        counter.deleted += existingResources.size();
        resources.deleteAll(existingResources.values());

        Map<String, Prompt> existingPrompts = byKey(prompts.findByProjectIdOrderByPositionAscCreatedAtAsc(projectId),
                Prompt::getName);
        position = 0;
        for (ObjectNode spec : parts.prompts()) {
            Prompt prompt = existingPrompts.remove(spec.path("name").asText());
            boolean isNew = prompt == null;
            if (isNew) {
                prompt = new Prompt(projectId);
            } else if (!prompt.getSpec().equals(spec)) {
                counter.updated++;
            }
            prompt.applySpec(spec);
            prompt.setEnabled(spec.path("enabled").asBoolean(true));
            prompt.setPosition(position++);
            if (isNew) {
                prompts.save(prompt);
                counter.created++;
            }
        }
        counter.deleted += existingPrompts.size();
        prompts.deleteAll(existingPrompts.values());

        project.touch();
        tools.flush();
        return new Result(counter.created, counter.updated, counter.deleted, writeEnabled, approvalsReset);
    }

    private static <T> Map<String, T> byKey(List<T> items, Function<T, String> key) {
        return items.stream().collect(Collectors.toMap(key, Function.identity(), (a, b) -> a, LinkedHashMap::new));
    }

    private static final class Counter {
        int created;
        int updated;
        int deleted;
    }
}
