package dev.mcpforge.org;

import dev.mcpforge.apikey.ApiKeyDto;
import dev.mcpforge.apikey.ApiKeyService;
import dev.mcpforge.apikey.CreateApiKeyRequest;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.org.OrgDtos.AddMemberRequest;
import dev.mcpforge.org.OrgDtos.MemberDto;
import dev.mcpforge.org.OrgDtos.OrganizationDto;
import dev.mcpforge.org.OrgDtos.UpdateMemberRequest;
import dev.mcpforge.org.OrgDtos.UpdateOrganizationRequest;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/organizations")
@Tag(name = "Organizations")
public class OrganizationController {

    private final OrganizationService organizations;
    private final ApiKeyService apiKeys;

    public OrganizationController(OrganizationService organizations, ApiKeyService apiKeys) {
        this.organizations = organizations;
        this.apiKeys = apiKeys;
    }

    @GetMapping
    public List<OrganizationDto> list() {
        return organizations.listMine();
    }

    @GetMapping("/{orgId}")
    public OrganizationDto get(@PathVariable UUID orgId) {
        return organizations.get(orgId);
    }

    @PatchMapping("/{orgId}")
    public OrganizationDto update(@PathVariable UUID orgId, @Valid @RequestBody UpdateOrganizationRequest request) {
        return organizations.rename(orgId, request.name());
    }

    @GetMapping("/{orgId}/members")
    public List<MemberDto> members(@PathVariable UUID orgId) {
        return organizations.members(orgId);
    }

    @PostMapping("/{orgId}/members")
    @ResponseStatus(HttpStatus.CREATED)
    public MemberDto addMember(@PathVariable UUID orgId, @Valid @RequestBody AddMemberRequest request) {
        return organizations.addMember(orgId, request);
    }

    @PatchMapping("/{orgId}/members/{userId}")
    public MemberDto updateMember(@PathVariable UUID orgId, @PathVariable UUID userId,
                                  @Valid @RequestBody UpdateMemberRequest request) {
        return organizations.updateMember(orgId, userId, request.role());
    }

    @DeleteMapping("/{orgId}/members/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void removeMember(@PathVariable UUID orgId, @PathVariable UUID userId) {
        organizations.removeMember(orgId, userId);
    }

    @GetMapping("/{orgId}/api-keys")
    public List<ApiKeyDto> apiKeys(@PathVariable UUID orgId) {
        return apiKeys.listForOrganization(orgId);
    }

    @PostMapping("/{orgId}/api-keys")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiKeyDto createApiKey(@PathVariable UUID orgId, @Valid @RequestBody CreateApiKeyRequest request) {
        return apiKeys.createForOrganization(orgId, request);
    }

    @DeleteMapping("/{orgId}/api-keys/{keyId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void revokeApiKey(@PathVariable UUID orgId, @PathVariable UUID keyId) {
        apiKeys.revokeForOrganization(orgId, keyId);
    }
}
