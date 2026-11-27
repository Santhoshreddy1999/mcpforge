package dev.mcpforge.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.integration.IntegrationService.ApplyResult;
import dev.mcpforge.integration.IntegrationService.IntegrationDto;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/projects/{projectId}")
@Tag(name = "Integrations")
public class IntegrationController {

    public record TestRequest(@Size(max = 40) String environment) {
    }

    public record IntrospectRequest(@Size(max = 40) String environment, @Size(max = 63) String schema) {
    }

    private final IntegrationService integrations;

    public IntegrationController(IntegrationService integrations) {
        this.integrations = integrations;
    }

    @GetMapping("/integrations")
    public List<IntegrationDto> list(@PathVariable UUID projectId) {
        return integrations.list(projectId);
    }

    @PostMapping("/integrations")
    @ResponseStatus(HttpStatus.CREATED)
    public IntegrationDto create(@PathVariable UUID projectId, @RequestBody ObjectNode spec) {
        return integrations.create(projectId, spec);
    }

    @GetMapping("/integrations/{integrationId}")
    public IntegrationDto get(@PathVariable UUID projectId, @PathVariable UUID integrationId) {
        return integrations.get(projectId, integrationId);
    }

    @PutMapping("/integrations/{integrationId}")
    public IntegrationDto update(@PathVariable UUID projectId, @PathVariable UUID integrationId,
                                 @RequestBody ObjectNode spec) {
        return integrations.update(projectId, integrationId, spec);
    }

    @DeleteMapping("/integrations/{integrationId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID projectId, @PathVariable UUID integrationId) {
        integrations.delete(projectId, integrationId);
    }

    @PostMapping("/integrations/{integrationId}/test")
    public JsonNode test(@PathVariable UUID projectId, @PathVariable UUID integrationId,
                         @Valid @RequestBody(required = false) TestRequest request) {
        return integrations.test(projectId, integrationId, request == null ? null : request.environment());
    }

    @PostMapping("/integrations/{integrationId}/introspect")
    public JsonNode introspect(@PathVariable UUID projectId, @PathVariable UUID integrationId,
                               @Valid @RequestBody(required = false) IntrospectRequest request) {
        return integrations.introspect(projectId, integrationId, request == null ? null : request.environment(),
                request == null ? null : request.schema());
    }

    @PostMapping("/import/openapi")
    public JsonNode importOpenApi(@PathVariable UUID projectId, @RequestBody ObjectNode request) {
        return integrations.importOpenApi(projectId, request);
    }

    @PostMapping("/import/apply")
    public ApplyResult importApply(@PathVariable UUID projectId, @RequestBody ObjectNode request) {
        return integrations.importApply(projectId, request);
    }
}
