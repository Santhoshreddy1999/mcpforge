package dev.mcpforge.manifest;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.credential.Credential;
import dev.mcpforge.credential.CredentialResolver;
import dev.mcpforge.environment.ProjectEnvironment;
import dev.mcpforge.environment.ProjectEnvironmentRepository;
import dev.mcpforge.manifest.EnvContract.EnvVar;
import dev.mcpforge.project.Project;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;

/** Matches a manifest's environment contract against stored credentials and environment values. */
@Service
public class EnvRequirementService {

    public static final String DEFAULT_ENVIRONMENT = "development";

    private final EnvCatalog catalog;
    private final CredentialResolver credentials;
    private final ProjectEnvironmentRepository environments;

    public EnvRequirementService(EnvCatalog catalog, CredentialResolver credentials,
                                 ProjectEnvironmentRepository environments) {
        this.catalog = catalog;
        this.credentials = credentials;
        this.environments = environments;
    }

    public List<EnvRequirement> requirements(Project project, JsonNode manifest, String environment) {
        return requirements(project, catalog.variables(manifest), environment);
    }

    public List<EnvRequirement> requirements(Project project, List<EnvVar> variables, String environment) {
        String env = environment == null || environment.isBlank() ? DEFAULT_ENVIRONMENT : environment;
        Map<String, Credential> creds = credentials.select(project, env);
        Map<String, String> values = environments.findByProjectIdAndName(project.getId(), env)
                .map(ProjectEnvironment::getVariables).orElse(Map.of());
        return variables.stream().map(v -> {
            Credential credential = creds.get(v.name());
            String satisfiedBy;
            if (credential != null) {
                satisfiedBy = EnvRequirement.BY_CREDENTIAL;
            } else if (!v.secret() && values.containsKey(v.name())) {
                satisfiedBy = EnvRequirement.BY_ENVIRONMENT;
            } else if (v.defaultValue() != null && !v.defaultValue().isEmpty()) {
                satisfiedBy = EnvRequirement.BY_DEFAULT;
            } else {
                satisfiedBy = null;
            }
            return new EnvRequirement(v.name(), v.description(), v.required(), v.secret(), v.defaultValue(),
                    v.example(), v.source(), satisfiedBy, credential == null ? null : credential.getId());
        }).toList();
    }
}
