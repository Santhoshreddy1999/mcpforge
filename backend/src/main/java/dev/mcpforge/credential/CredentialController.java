package dev.mcpforge.credential;

import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.credential.CredentialDtos.CreateCredentialRequest;
import dev.mcpforge.credential.CredentialDtos.CredentialDto;
import dev.mcpforge.credential.CredentialDtos.UpdateCredentialRequest;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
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
@RequestMapping(ApiPaths.BASE + "/projects/{projectId}/credentials")
@Tag(name = "Credentials")
public class CredentialController {

    private final CredentialService service;

    public CredentialController(CredentialService service) {
        this.service = service;
    }

    @GetMapping
    public List<CredentialDto> list(@PathVariable UUID projectId) {
        return service.list(projectId);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public CredentialDto create(@PathVariable UUID projectId, @Valid @RequestBody CreateCredentialRequest request) {
        return service.create(projectId, request);
    }

    @PutMapping("/{credentialId}")
    public CredentialDto update(@PathVariable UUID projectId, @PathVariable UUID credentialId,
                                @Valid @RequestBody UpdateCredentialRequest request) {
        return service.update(projectId, credentialId, request);
    }

    @DeleteMapping("/{credentialId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID projectId, @PathVariable UUID credentialId) {
        service.delete(projectId, credentialId);
    }
}
