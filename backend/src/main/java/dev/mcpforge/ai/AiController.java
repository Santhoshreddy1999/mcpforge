package dev.mcpforge.ai;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.ai.AiDtos.AiGenerationDto;
import dev.mcpforge.ai.AiDtos.AssistRequest;
import dev.mcpforge.ai.AiDtos.SpecRequest;
import dev.mcpforge.common.pagination.PageResponse;
import dev.mcpforge.common.web.ApiPaths;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/ai")
@Tag(name = "AI")
public class AiController {

    private final AiService ai;

    public AiController(AiService ai) {
        this.ai = ai;
    }

    @GetMapping("/providers")
    public JsonNode providers() {
        return ai.providers();
    }

    @PostMapping("/spec")
    public JsonNode spec(@Valid @RequestBody SpecRequest request) {
        return ai.spec(request);
    }

    @PostMapping("/assist")
    public JsonNode assist(@Valid @RequestBody AssistRequest request) {
        return ai.assist(request);
    }

    @GetMapping("/history")
    public PageResponse<AiGenerationDto> history(@RequestParam(required = false) UUID projectId,
                                                 @RequestParam(required = false) Integer page,
                                                 @RequestParam(required = false) Integer size) {
        return ai.history(projectId, page, size);
    }
}
