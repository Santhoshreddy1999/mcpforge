package dev.mcpforge.manifest;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.UUID;

/** One variable the generated server reads and how (or whether) it is satisfied. */
public record EnvRequirement(String name, String description, boolean required, boolean secret,
                             @JsonProperty("default") String defaultValue, String example, String source,
                             String satisfiedBy, UUID credentialId) {

    public static final String BY_CREDENTIAL = "credential";
    public static final String BY_ENVIRONMENT = "environment";
    public static final String BY_DEFAULT = "default";

    public boolean satisfied() {
        return satisfiedBy != null;
    }
}
