package dev.mcpforge.support;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;

/**
 * Recreates the dedicated test database once per JVM so that every run migrates a clean schema.
 * Only the database named by {@code MCPFORGE_TEST_DB_NAME} (default {@code mcpforge_test}) is
 * touched; the role needs {@code CREATEDB}.
 */
public final class TestDatabase {

    private static boolean prepared;

    private TestDatabase() {
    }

    public static synchronized void recreate() {
        if (prepared) {
            return;
        }
        String host = env("MCPFORGE_TEST_DB_HOST", "localhost");
        String port = env("MCPFORGE_TEST_DB_PORT", "5432");
        String name = env("MCPFORGE_TEST_DB_NAME", "mcpforge_test");
        if (!name.matches("[a-z_][a-z0-9_]*") || !name.contains("test")) {
            throw new IllegalStateException("Refusing to recreate database '" + name + "': the name must contain "
                    + "'test' and be a plain identifier");
        }
        String url = "jdbc:postgresql://" + host + ":" + port + "/postgres";
        try (Connection c = DriverManager.getConnection(url, env("MCPFORGE_TEST_DB_USER", "mcpforge"),
                env("MCPFORGE_TEST_DB_PASSWORD", "mcpforge")); Statement s = c.createStatement()) {
            s.execute("DROP DATABASE IF EXISTS " + name + " WITH (FORCE)");
            s.execute("CREATE DATABASE " + name);
        } catch (SQLException e) {
            throw new IllegalStateException("Cannot prepare the test database " + name + " on " + host + ":" + port
                    + " (PostgreSQL 16 with a CREATEDB role is required): " + e.getMessage(), e);
        }
        prepared = true;
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }
}
