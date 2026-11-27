package dev.mcpforge.credential;

import dev.mcpforge.common.crypto.SecretCipher;
import dev.mcpforge.project.Project;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Resolves which credential supplies each environment variable of a project environment and
 * decrypts values for server starts and connection tests. Precedence: project + environment,
 * project-wide, organization + environment, organization-wide.
 */
@Component
public class CredentialResolver {

    /** A credential chosen for an environment variable. {@code value} is null for EXTERNAL references. */
    public record ResolvedCredential(UUID credentialId, String envVar, Credential.Provider provider, String value) {

        @Override
        public String toString() {
            return "ResolvedCredential[credentialId=" + credentialId + ", envVar=" + envVar + ", provider=" + provider
                    + "]";
        }
    }

    private final CredentialRepository credentials;
    private final SecretCipher cipher;

    public CredentialResolver(CredentialRepository credentials, SecretCipher cipher) {
        this.credentials = credentials;
        this.cipher = cipher;
    }

    /** Credential metadata per variable, without decrypting anything. */
    @Transactional(readOnly = true)
    public Map<String, Credential> select(Project project, String environment) {
        List<Credential> candidates = new ArrayList<>(credentials.findByProjectIdOrderByEnvVarAscEnvironmentAsc(
                project.getId()));
        candidates.addAll(credentials.findByOrganizationIdAndProjectIdIsNull(project.getOrganizationId()));
        Map<String, Credential> chosen = new LinkedHashMap<>();
        candidates.stream()
                .filter(c -> c.getEnvironment() == null || Objects.equals(c.getEnvironment(), environment))
                .sorted(Comparator.comparing(Credential::getEnvVar).thenComparingInt(CredentialResolver::rank))
                .forEach(c -> chosen.putIfAbsent(c.getEnvVar(), c));
        return chosen;
    }

    /** Decrypted values per variable for the environment. */
    @Transactional(readOnly = true)
    public Map<String, ResolvedCredential> resolve(Project project, String environment) {
        Map<String, ResolvedCredential> out = new LinkedHashMap<>();
        select(project, environment).forEach((envVar, c) -> out.put(envVar,
                new ResolvedCredential(c.getId(), envVar, c.getProvider(), decrypt(c))));
        return out;
    }

    /** Decrypted value of one project credential (e.g. a GitHub token); empty for EXTERNAL references. */
    @Transactional(readOnly = true)
    public Optional<String> value(UUID projectId, UUID credentialId) {
        return credentials.findByIdAndProjectId(credentialId, projectId).map(this::decrypt);
    }

    String decrypt(Credential credential) {
        if (credential.getProvider() != Credential.Provider.ENCRYPTED) {
            return null;
        }
        return cipher.decrypt(credential.getCiphertext(), credential.getNonce());
    }

    private static int rank(Credential c) {
        int rank = c.getProjectId() != null ? 0 : 2;
        return rank + (c.getEnvironment() != null ? 0 : 1);
    }
}
