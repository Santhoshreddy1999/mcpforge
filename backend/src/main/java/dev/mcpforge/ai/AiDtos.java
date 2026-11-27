package dev.mcpforge.ai;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class AiDtos {

    private AiDtos() {
    }

    public record SpecRequest(@NotBlank @Size(max = 20_000) String description,
                              @Pattern(regexp = "^(python|typescript)$") String language,
                              @Size(max = 30) String provider,
                              @Size(max = 120) String model,
                              UUID projectId) {
    }

    public record Message(@NotBlank @Pattern(regexp = "^(user|assistant)$") String role,
                          @NotNull @Size(max = 50_000) String content) {
    }

    public record AssistContext(@Size(max = 200_000) String code, @Size(max = 50_000) String error, JsonNode schema) {
    }

    public record AssistRequest(@NotBlank String task,
                                @NotNull @Size(max = 50) List<@Valid @NotNull Message> messages,
                                UUID projectId,
                                @Size(max = 200) String toolName,
                                @Valid AssistContext context,
                                @Size(max = 30) String provider,
                                @Size(max = 120) String model) {
    }

    public record AiGenerationDto(UUID id, UUID projectId, String kind, String provider, String model, String input,
                                  String status, int durationMs, Instant createdAt) {

        static AiGenerationDto of(AiGeneration g) {
            return new AiGenerationDto(g.getId(), g.getProjectId(), g.getKind(), g.getProvider(), g.getModel(),
                    g.getInput(), g.getStatus(), g.getDurationMs(), g.getCreatedAt());
        }
    }
}
