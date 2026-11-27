package dev.mcpforge.version;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.version.VersionDtos.DiffResponse;
import dev.mcpforge.version.VersionDtos.Download;
import dev.mcpforge.version.VersionDtos.GenerateRequest;
import dev.mcpforge.version.VersionDtos.GeneratedFile;
import dev.mcpforge.version.VersionDtos.PreviewRequest;
import dev.mcpforge.version.VersionDtos.ReviewRequest;
import dev.mcpforge.version.VersionDtos.ServerVersionDetail;
import dev.mcpforge.version.VersionDtos.ServerVersionDto;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/projects/{projectId}")
@Tag(name = "Versions")
public class VersionController {

    private final VersionService versions;

    public VersionController(VersionService versions) {
        this.versions = versions;
    }

    @PostMapping("/preview")
    public JsonNode preview(@PathVariable UUID projectId, @RequestBody(required = false) PreviewRequest request) {
        return versions.preview(projectId, request == null ? null : request.manifest());
    }

    @PostMapping("/generate")
    @ResponseStatus(HttpStatus.CREATED)
    public ServerVersionDto generate(@PathVariable UUID projectId,
                                     @Valid @RequestBody(required = false) GenerateRequest request) {
        return versions.generate(projectId, request == null ? null : request.changelog(),
                request == null ? null : request.semver());
    }

    @GetMapping("/versions")
    public List<ServerVersionDto> list(@PathVariable UUID projectId) {
        return versions.list(projectId);
    }

    @GetMapping("/versions/{versionId}")
    public ServerVersionDetail detail(@PathVariable UUID projectId, @PathVariable UUID versionId) {
        return versions.detail(projectId, versionId);
    }

    @GetMapping("/versions/{versionId}/files/content")
    public GeneratedFile file(@PathVariable UUID projectId, @PathVariable UUID versionId,
                              @RequestParam String path) {
        return versions.file(projectId, versionId, path);
    }

    @GetMapping("/versions/{versionId}/download")
    public ResponseEntity<byte[]> download(@PathVariable UUID projectId, @PathVariable UUID versionId) {
        Download download = versions.download(projectId, versionId);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("application/zip"))
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment().filename(download.fileName()).build().toString())
                .body(download.content());
    }

    @PostMapping("/versions/{versionId}/approve")
    public ServerVersionDto approve(@PathVariable UUID projectId, @PathVariable UUID versionId,
                                    @Valid @RequestBody(required = false) ReviewRequest request) {
        return versions.review(projectId, versionId, true, request == null ? null : request.note());
    }

    @PostMapping("/versions/{versionId}/reject")
    public ServerVersionDto reject(@PathVariable UUID projectId, @PathVariable UUID versionId,
                                   @Valid @RequestBody(required = false) ReviewRequest request) {
        return versions.review(projectId, versionId, false, request == null ? null : request.note());
    }

    @GetMapping("/versions/{fromId}/diff/{toId}")
    public DiffResponse diff(@PathVariable UUID projectId, @PathVariable UUID fromId, @PathVariable UUID toId) {
        return versions.diff(projectId, fromId, toId);
    }
}
