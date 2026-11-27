package dev.mcpforge.project;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.manifest.ManifestCodec;
import dev.mcpforge.project.ProjectDtos.ProjectDetail;
import dev.mcpforge.project.ProjectDtos.ProjectSummary;
import dev.mcpforge.project.ProjectStatsQuery.Stats;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;

/** Maps projects to {@code ProjectSummary} / {@code ProjectDetail} with batched statistics. */
@Component
public class ProjectViews {

    private final ProjectStatsQuery stats;

    public ProjectViews(ProjectStatsQuery stats) {
        this.stats = stats;
    }

    public List<ProjectSummary> summaries(Collection<Project> projects, Map<UUID, ProjectRole> roles) {
        Map<UUID, Stats> all = stats.load(projects.stream().map(Project::getId).toList());
        return projects.stream()
                .map(p -> summary(p, roles.get(p.getId()), all.getOrDefault(p.getId(), Stats.EMPTY)))
                .toList();
    }

    public ProjectDetail detail(Project p, ProjectRole role) {
        Stats s = stats.load(p.getId());
        return new ProjectDetail(p.getId(), p.getOrganizationId(), p.getName(), p.getSlug(), p.getDescription(),
                p.getDomain(), p.getLanguage(), p.getStatus().name(), p.getTemplateId(), s.tools(),
                s.enabledTools(), s.pendingApprovals(), s.resources(), s.prompts(), s.integrations(),
                s.devServerStatus(), s.latestVersion(), role, p.getCreatedAt(), p.getUpdatedAt(), settings(p),
                p.getVersion());
    }

    public static ProjectSummary summary(Project p, ProjectRole role, Stats s) {
        return new ProjectSummary(p.getId(), p.getOrganizationId(), p.getName(), p.getSlug(), p.getDescription(),
                p.getDomain(), p.getLanguage(), p.getStatus().name(), p.getTemplateId(), s.tools(),
                s.enabledTools(), s.pendingApprovals(), s.resources(), s.prompts(), s.integrations(),
                s.devServerStatus(), s.latestVersion(), role, p.getCreatedAt(), p.getUpdatedAt());
    }

    /** {@code ProjectSettings} with every section present ({@code {}} / {@code []} when unset). */
    public static ObjectNode settings(Project project) {
        JsonNode stored = project.getSettings() == null ? Json.object() : project.getSettings();
        ObjectNode out = Json.object();
        ObjectNode metadata = out.putObject("metadata");
        JsonNode storedMeta = stored.path("metadata");
        metadata.put("version", Json.text(storedMeta, "version", ManifestCodec.DEFAULT_VERSION));
        metadata.set("tags", storedMeta.path("tags").isArray() ? storedMeta.get("tags").deepCopy() : Json.array());
        for (String section : ManifestCodec.SETTINGS_SECTIONS) {
            JsonNode value = stored.get(section);
            if (value != null && !value.isNull()) {
                out.set(section, value.deepCopy());
            } else {
                out.set(section, section.equals("env") ? Json.array() : Json.object());
            }
        }
        if (out.get("runtime") instanceof ObjectNode runtime) {
            runtime.put("language", project.getLanguage());
        }
        return out;
    }
}
