package dev.mcpforge.playground;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.playground.PlaygroundDtos.CallToolRequest;
import dev.mcpforge.playground.PlaygroundDtos.CreateSessionRequest;
import dev.mcpforge.playground.PlaygroundDtos.GetPromptRequest;
import dev.mcpforge.playground.PlaygroundDtos.ReadResourceRequest;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/playground/sessions")
@Tag(name = "Playground")
public class PlaygroundController {

    private final PlaygroundService playground;

    public PlaygroundController(PlaygroundService playground) {
        this.playground = playground;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public JsonNode create(@Valid @RequestBody CreateSessionRequest request) {
        return playground.create(request);
    }

    @GetMapping("/{sessionId}/catalog")
    public JsonNode catalog(@PathVariable String sessionId) {
        return playground.catalog(sessionId);
    }

    @PostMapping("/{sessionId}/tools/call")
    public JsonNode callTool(@PathVariable String sessionId, @Valid @RequestBody CallToolRequest request) {
        return playground.callTool(sessionId, request.name(), request.arguments());
    }

    @PostMapping("/{sessionId}/resources/read")
    public JsonNode readResource(@PathVariable String sessionId, @Valid @RequestBody ReadResourceRequest request) {
        return playground.readResource(sessionId, request.uri());
    }

    @PostMapping("/{sessionId}/prompts/get")
    public JsonNode getPrompt(@PathVariable String sessionId, @Valid @RequestBody GetPromptRequest request) {
        return playground.getPrompt(sessionId, request.name(), request.arguments());
    }

    @PostMapping("/{sessionId}/ping")
    public JsonNode ping(@PathVariable String sessionId) {
        return playground.ping(sessionId);
    }

    @GetMapping("/{sessionId}/trace")
    public JsonNode trace(@PathVariable String sessionId, @RequestParam(required = false) Integer after) {
        return playground.trace(sessionId, after);
    }

    @DeleteMapping("/{sessionId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable String sessionId) {
        playground.delete(sessionId);
    }
}
