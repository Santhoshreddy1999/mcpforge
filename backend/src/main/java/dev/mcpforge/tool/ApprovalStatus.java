package dev.mcpforge.tool;

import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Locale;

public enum ApprovalStatus {
    NOT_REQUIRED, PENDING, APPROVED, REJECTED;

    @JsonValue
    public String wire() {
        return name().toLowerCase(Locale.ROOT);
    }

    public static ApprovalStatus fromWire(String value) {
        return valueOf(value.toUpperCase(Locale.ROOT));
    }
}
