package dev.mcpforge.org;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

public final class OrgDtos {

    private OrgDtos() {
    }

    public record OrganizationDto(UUID id, String name, String slug, Organization.Plan plan, long memberCount,
                                  OrgRole myRole, Instant createdAt) {
    }

    public record MemberDto(UUID userId, String email, String displayName, OrgRole role, Instant joinedAt) {
    }

    public record UpdateOrganizationRequest(@NotBlank @Size(max = 120) String name) {
    }

    public record AddMemberRequest(@NotBlank @Email String email, @NotNull OrgRole role) {
    }

    public record UpdateMemberRequest(@NotNull OrgRole role) {
    }
}
