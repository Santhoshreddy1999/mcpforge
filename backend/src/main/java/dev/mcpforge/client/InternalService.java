package dev.mcpforge.client;

import dev.mcpforge.common.errors.ErrorCodes;

/** The internal FastAPI services the backend orchestrates. */
public enum InternalService {
    GENERATOR("Generator", ErrorCodes.GENERATOR_UNAVAILABLE),
    RUNTIME("Runtime", ErrorCodes.RUNTIME_UNAVAILABLE);

    private final String displayName;
    private final String unavailableCode;

    InternalService(String displayName, String unavailableCode) {
        this.displayName = displayName;
        this.unavailableCode = unavailableCode;
    }

    public String displayName() {
        return displayName;
    }

    public String unavailableCode() {
        return unavailableCode;
    }
}
