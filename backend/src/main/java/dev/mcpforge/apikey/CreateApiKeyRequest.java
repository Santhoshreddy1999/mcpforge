package dev.mcpforge.apikey;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import java.util.List;

public record CreateApiKeyRequest(
        @NotBlank @Size(max = 120) String name,
        @NotEmpty List<@NotBlank String> scopes,
        @Min(1) @Max(3650) Integer expiresInDays) {
}
