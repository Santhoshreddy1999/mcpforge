package dev.mcpforge.common.validation;

import java.util.regex.Pattern;

/** Identifier patterns shared with the manifest schema and the database CHECK constraints. */
public final class Patterns {

    public static final String IDENTIFIER = "^[a-z][a-z0-9_]{0,63}$";
    public static final String SLUG = "^[a-z][a-z0-9-]{0,61}[a-z0-9]$";
    public static final String ENV_NAME = "^[A-Z][A-Z0-9_]{0,99}$";
    public static final String ENVIRONMENT = "^[a-z][a-z0-9-]{0,39}$";
    public static final String SEMVER = "^\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?$";
    public static final String REPOSITORY = "^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$";

    public static final Pattern IDENTIFIER_PATTERN = Pattern.compile(IDENTIFIER);
    public static final Pattern SLUG_PATTERN = Pattern.compile(SLUG);
    public static final Pattern ENV_NAME_PATTERN = Pattern.compile(ENV_NAME);
    public static final Pattern ENVIRONMENT_PATTERN = Pattern.compile(ENVIRONMENT);
    public static final Pattern SEMVER_PATTERN = Pattern.compile(SEMVER);
    public static final Pattern REPOSITORY_PATTERN = Pattern.compile(REPOSITORY);

    private Patterns() {
    }
}
