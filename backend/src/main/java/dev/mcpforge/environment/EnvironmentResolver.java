package dev.mcpforge.environment;

import dev.mcpforge.credential.Credential;
import dev.mcpforge.credential.CredentialResolver;
import dev.mcpforge.credential.CredentialResolver.ResolvedCredential;
import dev.mcpforge.manifest.EnvContract.EnvVar;
import dev.mcpforge.project.Project;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/**
 * Computes concrete environment values for a project environment: contract defaults, then the
 * environment's plain variables, then decrypted credentials (environment-specific credentials win
 * over project-wide ones). Values are held in memory only for the duration of a call.
 */
@Component
public class EnvironmentResolver {

    /** Resolved values plus variables backed by EXTERNAL credential references (not resolvable here). */
    public record Resolution(Map<String, String> values, List<String> externalOnly) {

        @Override
        public String toString() {
            return "Resolution[variables=" + values.keySet() + ", externalOnly=" + externalOnly + "]";
        }
    }

    private final CredentialResolver credentials;
    private final ProjectEnvironmentRepository environments;

    public EnvironmentResolver(CredentialResolver credentials, ProjectEnvironmentRepository environments) {
        this.credentials = credentials;
        this.environments = environments;
    }

    public Resolution resolve(Project project, String environment, Collection<EnvVar> contract) {
        Map<String, String> values = new LinkedHashMap<>();
        for (EnvVar v : contract) {
            if (v.defaultValue() != null && !v.defaultValue().isEmpty()) {
                values.put(v.name(), v.defaultValue());
            }
        }
        environments.findByProjectIdAndName(project.getId(), environment)
                .ifPresent(e -> values.putAll(e.getVariables()));
        List<String> external = new ArrayList<>();
        for (ResolvedCredential c : credentials.resolve(project, environment).values()) {
            if (c.provider() == Credential.Provider.ENCRYPTED && c.value() != null) {
                values.put(c.envVar(), c.value());
            } else {
                external.add(c.envVar());
            }
        }
        return new Resolution(values, external);
    }

    /** Only the variables named by {@code contract} (e.g. one integration's connection settings). */
    public Map<String, String> resolveOnly(Project project, String environment, Collection<EnvVar> contract) {
        Set<String> names = contract.stream().map(EnvVar::name).collect(Collectors.toSet());
        Map<String, String> out = new LinkedHashMap<>();
        resolve(project, environment, contract).values().forEach((k, v) -> {
            if (names.contains(k)) {
                out.put(k, v);
            }
        });
        return out;
    }
}
