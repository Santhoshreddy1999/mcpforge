package dev.mcpforge.prompt;

import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.prompt.PromptService.PromptDto;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/projects/{projectId}/prompts")
@Tag(name = "Prompts")
public class PromptController {

    public record EnabledRequest(@NotNull Boolean enabled) {
    }

    private final PromptService prompts;

    public PromptController(PromptService prompts) {
        this.prompts = prompts;
    }

    @GetMapping
    public List<PromptDto> list(@PathVariable UUID projectId) {
        return prompts.list(projectId);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public PromptDto create(@PathVariable UUID projectId, @RequestBody ObjectNode spec) {
        return prompts.create(projectId, spec);
    }

    @GetMapping("/{promptId}")
    public PromptDto get(@PathVariable UUID projectId, @PathVariable UUID promptId) {
        return prompts.get(projectId, promptId);
    }

    @PutMapping("/{promptId}")
    public PromptDto update(@PathVariable UUID projectId, @PathVariable UUID promptId, @RequestBody ObjectNode spec) {
        return prompts.update(projectId, promptId, spec);
    }

    @PatchMapping("/{promptId}")
    public PromptDto patch(@PathVariable UUID projectId, @PathVariable UUID promptId,
                           @Valid @RequestBody EnabledRequest request) {
        return prompts.setEnabled(projectId, promptId, request.enabled());
    }

    @DeleteMapping("/{promptId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID projectId, @PathVariable UUID promptId) {
        prompts.delete(projectId, promptId);
    }
}
