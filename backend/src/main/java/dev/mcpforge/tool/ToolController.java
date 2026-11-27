package dev.mcpforge.tool;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.playground.PlaygroundService;
import dev.mcpforge.tool.ToolDtos.BulkRequest;
import dev.mcpforge.tool.ToolDtos.DuplicateRequest;
import dev.mcpforge.tool.ToolDtos.PatchRequest;
import dev.mcpforge.tool.ToolDtos.ReviewRequest;
import dev.mcpforge.tool.ToolDtos.TestRequest;
import dev.mcpforge.tool.ToolDtos.ToolDto;
import dev.mcpforge.tool.ToolDtos.ToolRevisionDto;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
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
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/projects/{projectId}/tools")
@Tag(name = "Tools")
public class ToolController {

    private final ToolService tools;
    private final PlaygroundService playground;

    public ToolController(ToolService tools, PlaygroundService playground) {
        this.tools = tools;
        this.playground = playground;
    }

    @GetMapping
    public List<ToolDto> list(@PathVariable UUID projectId, @RequestParam(required = false) String q,
                              @RequestParam(required = false) Boolean enabled,
                              @RequestParam(required = false) String operation) {
        return tools.list(projectId, q, enabled, operation);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ToolDto create(@PathVariable UUID projectId, @RequestBody ObjectNode spec) {
        return tools.create(projectId, spec);
    }

    @PostMapping("/bulk")
    @ResponseStatus(HttpStatus.CREATED)
    public List<ToolDto> bulk(@PathVariable UUID projectId, @Valid @RequestBody BulkRequest request) {
        return tools.createBulk(projectId, request.tools());
    }

    @GetMapping("/{toolId}")
    public ToolDto get(@PathVariable UUID projectId, @PathVariable UUID toolId) {
        return tools.get(projectId, toolId);
    }

    @PutMapping("/{toolId}")
    public ToolDto update(@PathVariable UUID projectId, @PathVariable UUID toolId, @RequestBody ObjectNode spec) {
        return tools.update(projectId, toolId, spec);
    }

    @PatchMapping("/{toolId}")
    public ToolDto patch(@PathVariable UUID projectId, @PathVariable UUID toolId,
                         @Valid @RequestBody PatchRequest request) {
        return tools.patch(projectId, toolId, request.enabled(), request.position());
    }

    @PostMapping("/{toolId}/duplicate")
    @ResponseStatus(HttpStatus.CREATED)
    public ToolDto duplicate(@PathVariable UUID projectId, @PathVariable UUID toolId,
                             @Valid @RequestBody(required = false) DuplicateRequest request) {
        return tools.duplicate(projectId, toolId, request == null ? null : request.name());
    }

    @PostMapping("/{toolId}/approve")
    public ToolDto approve(@PathVariable UUID projectId, @PathVariable UUID toolId,
                           @Valid @RequestBody(required = false) ReviewRequest request) {
        return tools.review(projectId, toolId, true, request == null ? null : request.note());
    }

    @PostMapping("/{toolId}/reject")
    public ToolDto reject(@PathVariable UUID projectId, @PathVariable UUID toolId,
                          @Valid @RequestBody(required = false) ReviewRequest request) {
        return tools.review(projectId, toolId, false, request == null ? null : request.note());
    }

    @DeleteMapping("/{toolId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID projectId, @PathVariable UUID toolId) {
        tools.delete(projectId, toolId);
    }

    @GetMapping("/{toolId}/revisions")
    public List<ToolRevisionDto> revisions(@PathVariable UUID projectId, @PathVariable UUID toolId) {
        return tools.revisions(projectId, toolId);
    }

    @PostMapping("/{toolId}/test")
    public JsonNode test(@PathVariable UUID projectId, @PathVariable UUID toolId,
                         @Valid @RequestBody(required = false) TestRequest request) {
        return playground.testTool(projectId, toolId, request == null ? null : request.arguments(),
                request == null ? null : request.environment());
    }
}
