package dev.mcpforge.project;

import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.manifest.ManifestCodec;
import dev.mcpforge.project.ProjectDtos.Wizard;
import java.util.List;
import java.util.Locale;

/**
 * Starting manifests for new projects. Wizard answers pre-create integrations, auth and transport
 * settings with placeholder values the user is expected to edit (e.g. the REST base URL).
 */
public final class ProjectBlueprints {

    static final String PLACEHOLDER_BASE_URL = "https://api.example.com";
    static final String PLACEHOLDER_ISSUER = "https://auth.example.com";

    private ProjectBlueprints() {
    }

    public static ObjectNode blank(String language, Wizard wizard) {
        ObjectNode manifest = Json.object();
        manifest.put("apiVersion", ManifestCodec.API_VERSION);
        manifest.put("kind", ManifestCodec.KIND);
        ObjectNode metadata = manifest.putObject("metadata");
        metadata.put("name", "project");
        metadata.put("displayName", "Project");
        metadata.put("version", ManifestCodec.DEFAULT_VERSION);
        ObjectNode runtime = manifest.putObject("runtime");
        runtime.put("language", language == null ? "python" : language);
        ArrayNode transports = runtime.putArray("transports");
        List<String> chosen = wizard != null && wizard.transports() != null && !wizard.transports().isEmpty()
                ? wizard.transports().stream().distinct().toList() : List.of("stdio", "streamable-http");
        chosen.forEach(transports::add);
        if (wizard == null) {
            return manifest;
        }
        if ("api_key".equals(wizard.authMethod())) {
            manifest.putObject("auth").put("type", "api_key");
        } else if ("oauth2".equals(wizard.authMethod())) {
            ObjectNode auth = manifest.putObject("auth");
            auth.put("type", "oauth2");
            ObjectNode oauth = auth.putObject("oauth2");
            oauth.put("issuerUrl", PLACEHOLDER_ISSUER);
            oauth.put("jwksUrl", PLACEHOLDER_ISSUER + "/.well-known/jwks.json");
        }
        ArrayNode integrations = Json.array();
        String db = wizard.databaseType();
        if (db != null && !db.equals("none")) {
            ObjectNode integ = integrations.addObject();
            integ.put("id", db.equals("redis") ? "cache" : "db");
            integ.put("name", switch (db) {
                case "postgres" -> "PostgreSQL database";
                case "mysql" -> "MySQL database";
                case "mongodb" -> "MongoDB database";
                default -> "Redis";
            });
            integ.put("type", db);
            if (db.equals("mongodb")) {
                integ.put("database", "app");
            }
            integ.put("readOnly", true);
        }
        String api = wizard.apiIntegration();
        if (api != null && !api.isBlank()) {
            ObjectNode integ = integrations.addObject();
            integ.put("id", identifier(api, "api"));
            integ.put("name", api.strip().length() > 120 ? api.strip().substring(0, 120) : api.strip());
            integ.put("type", "rest");
            integ.put("baseUrl", PLACEHOLDER_BASE_URL);
        }
        if (!integrations.isEmpty()) {
            manifest.set("integrations", integrations);
        }
        if (wizard.deploymentPreference() != null) {
            manifest.putObject("deployment").put("target", wizard.deploymentPreference());
        }
        return manifest;
    }

    /** A manifest identifier ({@code ^[a-z][a-z0-9_]{0,63}$}) derived from free text. */
    static String identifier(String text, String fallback) {
        String id = text.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "_").replaceAll("^_+|_+$", "");
        if (id.isEmpty() || !Character.isLetter(id.charAt(0))) {
            id = fallback + (id.isEmpty() ? "" : "_" + id);
        }
        if (id.length() > 64) {
            id = id.substring(0, 64).replaceAll("_+$", "");
        }
        if (id.equals("db") || id.equals("cache")) {
            id = id + "_api";
        }
        return id;
    }
}
