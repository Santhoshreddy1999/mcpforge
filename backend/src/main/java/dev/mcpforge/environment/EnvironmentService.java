package dev.mcpforge.environment;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.errors.FieldErrorDto;
import dev.mcpforge.common.validation.Patterns;
import dev.mcpforge.manifest.EnvCatalog;
import dev.mcpforge.manifest.EnvContract.EnvVar;
import dev.mcpforge.manifest.ManifestAssembler;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Non-secret per-environment variables. Variables the manifest declares secret must be stored as
 * credentials instead and are rejected with {@code secret_variable}.
 */
@Service
public class EnvironmentService {

    static final int MAX_VARIABLES = 200;
    static final int MAX_VALUE_LENGTH = 8_192;

    public record EnvironmentDto(UUID id, String name, Map<String, String> variables, Instant updatedAt) {

        static EnvironmentDto of(ProjectEnvironment e) {
            return new EnvironmentDto(e.getId(), e.getName(), new TreeMap<>(e.getVariables()), e.getUpdatedAt());
        }
    }

    private final ProjectEnvironmentRepository environments;
    private final ProjectAccessService access;
    private final ManifestAssembler assembler;
    private final EnvCatalog catalog;
    private final AuditService audit;
    private final TransactionTemplate tx;

    public EnvironmentService(ProjectEnvironmentRepository environments, ProjectAccessService access,
                              ManifestAssembler assembler, EnvCatalog catalog, AuditService audit,
                              PlatformTransactionManager transactionManager) {
        this.environments = environments;
        this.access = access;
        this.assembler = assembler;
        this.catalog = catalog;
        this.audit = audit;
        this.tx = new TransactionTemplate(transactionManager);
    }

    @Transactional(readOnly = true)
    public List<EnvironmentDto> list(UUID projectId) {
        access.require(projectId, ProjectRole.VIEWER);
        return environments.findByProjectIdOrderByNameAsc(projectId).stream().map(EnvironmentDto::of).toList();
    }

    /** Not transactional: the secret-variable check may call the generator before anything is written. */
    public EnvironmentDto put(UUID projectId, String name, Map<String, String> variables) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        if (name == null || !Patterns.ENVIRONMENT_PATTERN.matcher(name).matches()) {
            throw ApiException.validation("name", "must match " + Patterns.ENVIRONMENT);
        }
        Map<String, String> values = variables == null ? Map.of() : variables;
        validate(values, secretNames(assembler.assemble(pa.project())));
        return tx.execute(status -> {
            ProjectEnvironment environment = environments.findByProjectIdAndName(projectId, name)
                    .orElseGet(() -> environments.save(new ProjectEnvironment(projectId, name)));
            environment.setVariables(new TreeMap<>(values));
            environment.touch();
            environments.flush();
            audit.record(AuditRecord.of("environment.update").project(pa.organizationId(), projectId)
                    .target("environment", name)
                    .meta("variables", values.keySet().stream().sorted().toList()));
            return EnvironmentDto.of(environment);
        });
    }

    @Transactional
    public void delete(UUID projectId, String name) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        ProjectEnvironment environment = environments.findByProjectIdAndName(projectId, name)
                .orElseThrow(() -> ApiException.notFound("Environment"));
        environments.delete(environment);
        audit.record(AuditRecord.of("environment.delete").project(pa.organizationId(), projectId)
                .target("environment", name));
    }

    private Set<String> secretNames(JsonNode manifest) {
        return catalog.variables(manifest).stream().filter(EnvVar::secret).map(EnvVar::name)
                .collect(Collectors.toSet());
    }

    static void validate(Map<String, String> values, Set<String> secretNames) {
        if (values.size() > MAX_VARIABLES) {
            throw ApiException.validation("variables", "at most " + MAX_VARIABLES + " variables are allowed");
        }
        List<FieldErrorDto> errors = new ArrayList<>();
        List<FieldErrorDto> secrets = new ArrayList<>();
        values.forEach((key, value) -> {
            if (!Patterns.ENV_NAME_PATTERN.matcher(key).matches()) {
                errors.add(new FieldErrorDto("variables." + key, "must match " + Patterns.ENV_NAME));
            } else if (value == null) {
                errors.add(new FieldErrorDto("variables." + key, "must not be null"));
            } else if (value.length() > MAX_VALUE_LENGTH) {
                errors.add(new FieldErrorDto("variables." + key, "must be at most " + MAX_VALUE_LENGTH
                        + " characters"));
            } else if (secretNames.contains(key)) {
                secrets.add(new FieldErrorDto("variables." + key,
                        "is declared secret; store it as a credential instead"));
            }
        });
        if (!errors.isEmpty()) {
            throw ApiException.validation("Invalid environment variables").withErrors(errors);
        }
        if (!secrets.isEmpty()) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, ErrorCodes.SECRET_VARIABLE,
                    "Secret variables cannot be stored as plain environment values").withErrors(secrets);
        }
    }
}
