package dev.mcpforge.deployment;

import dev.mcpforge.common.pagination.PageResponse;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.deployment.DeploymentDtos.Artifact;
import dev.mcpforge.deployment.DeploymentDtos.CreateDeploymentRequest;
import dev.mcpforge.deployment.DeploymentDtos.DeploymentDetail;
import dev.mcpforge.deployment.DeploymentDtos.DeploymentDto;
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
@RequestMapping(ApiPaths.BASE)
@Tag(name = "Deployments")
public class DeploymentController {

    private final DeploymentService deployments;

    public DeploymentController(DeploymentService deployments) {
        this.deployments = deployments;
    }

    @GetMapping("/deployments")
    public PageResponse<DeploymentDto> page(@RequestParam(required = false) UUID organizationId,
                                            @RequestParam(required = false) String status,
                                            @RequestParam(required = false) Integer page,
                                            @RequestParam(required = false) Integer size) {
        return deployments.page(organizationId, status, page, size);
    }

    @GetMapping("/projects/{projectId}/deployments")
    public List<DeploymentDto> list(@PathVariable UUID projectId) {
        return deployments.list(projectId);
    }

    @PostMapping("/projects/{projectId}/deployments")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public DeploymentDto create(@PathVariable UUID projectId, @Valid @RequestBody CreateDeploymentRequest request) {
        return deployments.create(projectId, request);
    }

    @GetMapping("/projects/{projectId}/deployments/{deploymentId}")
    public DeploymentDetail detail(@PathVariable UUID projectId, @PathVariable UUID deploymentId) {
        return deployments.detail(projectId, deploymentId);
    }

    @PostMapping("/projects/{projectId}/deployments/{deploymentId}/stop")
    public DeploymentDto stop(@PathVariable UUID projectId, @PathVariable UUID deploymentId) {
        return deployments.stop(projectId, deploymentId);
    }

    @GetMapping("/projects/{projectId}/deployments/{deploymentId}/artifacts")
    public ResponseEntity<byte[]> artifacts(@PathVariable UUID projectId, @PathVariable UUID deploymentId) {
        Artifact artifact = deployments.artifact(projectId, deploymentId);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("application/zip"))
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment().filename(artifact.fileName()).build().toString())
                .body(artifact.content());
    }
}
