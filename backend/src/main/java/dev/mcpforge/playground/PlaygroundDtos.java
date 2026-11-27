package dev.mcpforge.playground;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.Map;
import java.util.UUID;

public final class PlaygroundDtos {

    private PlaygroundDtos() {
    }

    /** Managed ({@code projectId}/{@code serverId}) or remote ({@code url}) target. */
    public record CreateSessionRequest(UUID projectId, UUID serverId, @Size(max = 2000) String url,
                                       String transport, Map<String, String> headers) {

        @Override
        public String toString() {
            return "CreateSessionRequest[projectId=" + projectId + ", serverId=" + serverId + ", transport="
                    + transport + ", headers=" + (headers == null ? 0 : headers.size()) + "]";
        }
    }

    public record CallToolRequest(@NotBlank @Size(max = 200) String name, JsonNode arguments) {
    }

    public record ReadResourceRequest(@NotBlank @Size(max = 2000) String uri) {
    }

    public record GetPromptRequest(@NotBlank @Size(max = 200) String name, JsonNode arguments) {
    }
}
