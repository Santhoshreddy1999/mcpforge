package dev.mcpforge.repository;

import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.repository.GitHubClient.PushResult;
import dev.mcpforge.repository.RepositoryService.LinkRequest;
import dev.mcpforge.repository.RepositoryService.PushRequest;
import dev.mcpforge.repository.RepositoryService.RepositoryLinkDto;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/projects/{projectId}")
@Tag(name = "Repository")
public class RepositoryController {

    private final RepositoryService repositories;

    public RepositoryController(RepositoryService repositories) {
        this.repositories = repositories;
    }

    @GetMapping("/repository")
    public RepositoryLinkDto get(@PathVariable UUID projectId) {
        return repositories.get(projectId);
    }

    @PutMapping("/repository")
    public RepositoryLinkDto put(@PathVariable UUID projectId, @Valid @RequestBody LinkRequest request) {
        return repositories.put(projectId, request);
    }

    @DeleteMapping("/repository")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID projectId) {
        repositories.delete(projectId);
    }

    @PostMapping("/versions/{versionId}/push")
    public PushResult push(@PathVariable UUID projectId, @PathVariable UUID versionId,
                           @Valid @RequestBody(required = false) PushRequest request) {
        return repositories.push(projectId, versionId, request == null ? null : request.message());
    }
}
