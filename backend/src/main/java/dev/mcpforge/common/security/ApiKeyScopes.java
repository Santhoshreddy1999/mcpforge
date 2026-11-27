package dev.mcpforge.common.security;

import java.util.List;
import java.util.Set;

public final class ApiKeyScopes {

    public static final String PROJECTS_READ = "projects:read";
    public static final String PROJECTS_WRITE = "projects:write";
    public static final String SERVERS_OPERATE = "servers:operate";
    public static final String INGEST = "ingest";
    public static final String ALL = "*";

    public static final Set<String> VALID = Set.of(PROJECTS_READ, PROJECTS_WRITE, SERVERS_OPERATE, INGEST, ALL);
    public static final List<String> ORDERED = List.of(PROJECTS_READ, PROJECTS_WRITE, SERVERS_OPERATE, INGEST, ALL);

    private ApiKeyScopes() {
    }
}
