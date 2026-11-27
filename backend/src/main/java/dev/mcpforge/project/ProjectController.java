package dev.mcpforge.project;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.json.JsonSupport;
import dev.mcpforge.common.pagination.PageResponse;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.manifest.EnvRequirement;
import dev.mcpforge.manifest.ManifestService;
import dev.mcpforge.manifest.ManifestService.ManifestResponse;
import dev.mcpforge.manifest.ManifestService.ValidationResult;
import dev.mcpforge.project.ProjectDtos.CloneRequest;
import dev.mcpforge.project.ProjectDtos.CreateProjectRequest;
import dev.mcpforge.project.ProjectDtos.ImportRequest;
import dev.mcpforge.project.ProjectDtos.ManifestPutRequest;
import dev.mcpforge.project.ProjectDtos.ProjectDetail;
import dev.mcpforge.project.ProjectDtos.ProjectSummary;
import dev.mcpforge.project.ProjectDtos.SettingsRequest;
import dev.mcpforge.project.ProjectDtos.UpdateProjectRequest;
import dev.mcpforge.project.ProjectDtos.ValidateRequest;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/projects")
@Tag(name = "Projects")
public class ProjectController {

    private final ProjectService projects;
    private final ManifestService manifests;
    private final JsonSupport json;

    public ProjectController(ProjectService projects, ManifestService manifests, JsonSupport json) {
        this.projects = projects;
        this.manifests = manifests;
        this.json = json;
    }

    @GetMapping
    public PageResponse<ProjectSummary> list(@RequestParam(required = false) UUID organizationId,
                                             @RequestParam(required = false) String q,
                                             @RequestParam(required = false) String status,
                                             @RequestParam(required = false) String language,
                                             @RequestParam(required = false) Integer page,
                                             @RequestParam(required = false) Integer size,
                                             @RequestParam(required = false) String sort) {
        return projects.list(organizationId, q, status, language, page, size, sort);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ProjectDetail create(@Valid @RequestBody CreateProjectRequest request) {
        return projects.create(request);
    }

    @PostMapping("/import")
    @ResponseStatus(HttpStatus.CREATED)
    public ProjectDetail importManifest(@Valid @RequestBody ImportRequest request) {
        return projects.importManifest(request);
    }

    @GetMapping("/{projectId}")
    public ProjectDetail get(@PathVariable UUID projectId) {
        return projects.get(projectId);
    }

    @PatchMapping("/{projectId}")
    public ProjectDetail update(@PathVariable UUID projectId, @Valid @RequestBody UpdateProjectRequest request) {
        return projects.update(projectId, request);
    }

    @PutMapping("/{projectId}/settings")
    public ProjectDetail putSettings(@PathVariable UUID projectId, @Valid @RequestBody SettingsRequest request) {
        return projects.putSettings(projectId, request.settings(), request.expectedVersion());
    }

    @DeleteMapping("/{projectId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID projectId) {
        projects.delete(projectId);
    }

    @PostMapping("/{projectId}/clone")
    @ResponseStatus(HttpStatus.CREATED)
    public ProjectDetail cloneProject(@PathVariable UUID projectId, @Valid @RequestBody CloneRequest request) {
        return projects.clone(projectId, request.name());
    }

    @GetMapping("/{projectId}/export")
    public ResponseEntity<byte[]> export(@PathVariable UUID projectId,
                                         @RequestParam(defaultValue = "yaml") String format) {
        if (!format.equals("yaml") && !format.equals("json")) {
            throw ApiException.validation("format", "must be json or yaml");
        }
        ObjectNode manifest = projects.export(projectId);
        String slug = manifest.path("metadata").path("name").asText("manifest");
        boolean yaml = format.equals("yaml");
        byte[] body = (yaml ? json.toYaml(manifest) : json.toPrettyJson(manifest)).getBytes(StandardCharsets.UTF_8);
        return ResponseEntity.ok()
                .contentType(yaml ? MediaType.parseMediaType("application/yaml") : MediaType.APPLICATION_JSON)
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(slug + ".mcpforge." + (yaml ? "yaml" : "json")).build().toString())
                .body(body);
    }

    @GetMapping("/{projectId}/manifest")
    public ManifestResponse manifest(@PathVariable UUID projectId) {
        return manifests.get(projectId);
    }

    @PutMapping("/{projectId}/manifest")
    public ProjectDetail replaceManifest(@PathVariable UUID projectId,
                                         @Valid @RequestBody ManifestPutRequest request) {
        manifests.replace(projectId, request.manifest(), request.expectedVersion());
        return projects.get(projectId);
    }

    @PostMapping("/{projectId}/validate")
    public ValidationResult validate(@PathVariable UUID projectId,
                                     @RequestBody(required = false) ValidateRequest request) {
        return manifests.validate(projectId, request == null ? null : request.manifest());
    }

    @GetMapping("/{projectId}/env-requirements")
    public List<EnvRequirement> envRequirements(@PathVariable UUID projectId,
                                                @RequestParam(required = false) String environment) {
        return manifests.envRequirements(projectId, environment);
    }
}
