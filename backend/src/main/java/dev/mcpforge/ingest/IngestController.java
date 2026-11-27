package dev.mcpforge.ingest;

import dev.mcpforge.common.web.ApiPaths;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/ingest")
@Tag(name = "Ingest")
public class IngestController {

    public record IngestEvent(String kind,
                              @NotBlank @Size(max = 500) String target,
                              @NotBlank String status,
                              @NotNull @PositiveOrZero Double durationMs,
                              @Size(max = 64) String errorCode,
                              @Size(max = 4000) String errorMessage,
                              @Size(max = 200) String principal,
                              Instant timestamp,
                              @Size(max = 64) String traceId) {
    }

    public record IngestRequest(UUID serverId,
                                @NotNull @Size(max = IngestService.MAX_EVENTS) List<@Valid @NotNull IngestEvent> events) {
    }

    public record IngestResponse(int accepted) {
    }

    private final IngestService ingest;

    public IngestController(IngestService ingest) {
        this.ingest = ingest;
    }

    @PostMapping("/executions")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public IngestResponse executions(@Valid @RequestBody IngestRequest request) {
        return new IngestResponse(ingest.ingest(request));
    }
}
