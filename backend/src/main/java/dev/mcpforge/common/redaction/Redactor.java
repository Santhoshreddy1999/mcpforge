package dev.mcpforge.common.redaction;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.databind.node.TextNode;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Masks secrets before data is stored or returned: values under secret-looking keys in JSON
 * trees, and bearer tokens, API keys, well-known token formats and URL credentials in strings.
 * Instances are immutable and thread-safe.
 */
public final class Redactor {

    public static final String MASK = "[REDACTED]";
    public static final int PREVIEW_MAX_BYTES = 2048;
    private static final int PREVIEW_MAX_STRING = 256;

    static final Pattern SECRET_KEY = Pattern.compile(
            "(?i)(authorization|api[-_]?key|token|secret|password|passwd|cookie|session|private[-_]?key|dsn|credential)");

    private static final Pattern AUTH_SCHEME = Pattern.compile("(?i)\\b(bearer|basic|token)\\s+[A-Za-z0-9._~+/=-]{6,}");
    private static final Pattern MCPF_KEY = Pattern.compile("mcpf_[A-Za-z0-9]{8}_[A-Za-z0-9]{8,}");
    private static final Pattern SANDBOX_KEY = Pattern.compile("mcpsbx_[A-Za-z0-9_-]{16,}");
    private static final Pattern URL_USERINFO = Pattern.compile("(?i)\\b([a-z][a-z0-9+.-]*://)[^/@\\s:]+(?::[^/@\\s]*)?@");
    private static final Pattern KNOWN_TOKENS = Pattern.compile(
            "(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}"
                    + "|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}"
                    + "|eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,})");
    private static final Pattern KEY_VALUE_PAIR = Pattern.compile(
            "(?i)\\b([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[-_]?key|dsn|credential)[A-Za-z0-9_.-]*)"
                    + "(\\s*[=:]\\s*)(\"[^\"]*\"|'[^']*'|[^\\s,;&\"']+)");
    private static final Pattern PRIVATE_KEY_BLOCK = Pattern.compile(
            "-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)");

    private final ObjectMapper mapper;

    public Redactor(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public static boolean isSecretKey(String key) {
        return key != null && SECRET_KEY.matcher(key).find();
    }

    /** Returns a redacted deep copy; the input is never modified. */
    public JsonNode redact(JsonNode node) {
        if (node == null) {
            return null;
        }
        if (node.isObject()) {
            ObjectNode out = JsonNodeFactory.instance.objectNode();
            Iterator<Map.Entry<String, JsonNode>> fields = node.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> field = fields.next();
                JsonNode value = field.getValue();
                if (isSecretKey(field.getKey()) && !value.isNull() && !value.isContainerNode()) {
                    out.put(field.getKey(), MASK);
                } else if (isSecretKey(field.getKey()) && value.isContainerNode() && !value.isEmpty()) {
                    out.set(field.getKey(), maskLeaves(value));
                } else {
                    out.set(field.getKey(), redact(value));
                }
            }
            return out;
        }
        if (node.isArray()) {
            ArrayNode out = JsonNodeFactory.instance.arrayNode();
            node.forEach(child -> out.add(redact(child)));
            return out;
        }
        if (node.isTextual()) {
            String redacted = redact(node.asText());
            return redacted.equals(node.asText()) ? node : TextNode.valueOf(redacted);
        }
        return node;
    }

    private JsonNode maskLeaves(JsonNode node) {
        if (node.isObject()) {
            ObjectNode out = JsonNodeFactory.instance.objectNode();
            node.fields().forEachRemaining(e -> out.set(e.getKey(), maskLeaves(e.getValue())));
            return out;
        }
        if (node.isArray()) {
            ArrayNode out = JsonNodeFactory.instance.arrayNode();
            node.forEach(child -> out.add(maskLeaves(child)));
            return out;
        }
        return node.isNull() ? node : TextNode.valueOf(MASK);
    }

    public String redact(String value) {
        if (value == null || value.isEmpty()) {
            return value;
        }
        String out = PRIVATE_KEY_BLOCK.matcher(value).replaceAll(MASK);
        out = URL_USERINFO.matcher(out).replaceAll("$1" + Matcher.quoteReplacement(MASK) + "@");
        out = AUTH_SCHEME.matcher(out).replaceAll(m -> m.group(1) + " " + Matcher.quoteReplacement(MASK));
        out = MCPF_KEY.matcher(out).replaceAll(Matcher.quoteReplacement(MASK));
        out = SANDBOX_KEY.matcher(out).replaceAll(Matcher.quoteReplacement(MASK));
        out = KNOWN_TOKENS.matcher(out).replaceAll(Matcher.quoteReplacement(MASK));
        out = KEY_VALUE_PAIR.matcher(out).replaceAll(m -> Matcher.quoteReplacement(m.group(1) + m.group(2) + MASK));
        return out;
    }

    /**
     * Redacted preview of tool arguments for execution logs: long strings are shortened and the
     * result is capped at {@value #PREVIEW_MAX_BYTES} bytes of JSON. Oversized previews are
     * replaced by an object carrying a truncated serialized prefix so the column stays valid JSON.
     */
    public JsonNode preview(JsonNode arguments) {
        if (arguments == null || arguments.isNull() || arguments.isMissingNode()) {
            return null;
        }
        JsonNode shortened = shortenStrings(redact(arguments));
        String json = serialize(shortened);
        if (json.getBytes(StandardCharsets.UTF_8).length <= PREVIEW_MAX_BYTES) {
            return shortened;
        }
        ObjectNode truncated = JsonNodeFactory.instance.objectNode();
        truncated.put("_truncated", true);
        truncated.put("_preview", truncateUtf8(json, PREVIEW_MAX_BYTES - 64));
        return truncated;
    }

    private JsonNode shortenStrings(JsonNode node) {
        if (node.isObject()) {
            ObjectNode out = JsonNodeFactory.instance.objectNode();
            node.fields().forEachRemaining(e -> out.set(e.getKey(), shortenStrings(e.getValue())));
            return out;
        }
        if (node.isArray()) {
            ArrayNode out = JsonNodeFactory.instance.arrayNode();
            node.forEach(child -> out.add(shortenStrings(child)));
            return out;
        }
        if (node.isTextual() && node.asText().length() > PREVIEW_MAX_STRING) {
            return TextNode.valueOf(node.asText().substring(0, PREVIEW_MAX_STRING) + "…");
        }
        return node;
    }

    private String serialize(JsonNode node) {
        try {
            return mapper.writeValueAsString(node);
        } catch (JsonProcessingException e) {
            return "";
        }
    }

    static String truncateUtf8(String value, int maxBytes) {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        if (bytes.length <= maxBytes) {
            return value;
        }
        int end = maxBytes;
        while (end > 0 && (bytes[end] & 0xC0) == 0x80) {
            end--;
        }
        return new String(bytes, 0, end, StandardCharsets.UTF_8) + "…";
    }
}
