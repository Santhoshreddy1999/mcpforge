package dev.mcpforge.project;

import static org.assertj.core.api.Assertions.assertThat;

import dev.mcpforge.common.security.ApiKeyScopes;
import dev.mcpforge.org.OrgRole;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class EffectiveRolesTest {

    @ParameterizedTest(name = "org {0} + grant {1} -> {2}")
    @CsvSource(nullValues = "-", value = {
            "OWNER, -, ADMIN",
            "OWNER, VIEWER, ADMIN",
            "ADMIN, -, ADMIN",
            "ADMIN, OPERATOR, ADMIN",
            "DEVELOPER, -, EDITOR",
            "DEVELOPER, VIEWER, VIEWER",
            "DEVELOPER, ADMIN, ADMIN",
            "VIEWER, -, VIEWER",
            "VIEWER, OPERATOR, OPERATOR",
            "VIEWER, EDITOR, EDITOR"})
    void effectiveRoleForMembers(OrgRole orgRole, ProjectRole grant, ProjectRole expected) {
        assertThat(EffectiveRoles.forUser(orgRole, grant)).isEqualTo(expected);
    }

    @Test
    void nonMembersSeeNothingEvenWithAGrant() {
        assertThat(EffectiveRoles.forUser(null, ProjectRole.ADMIN)).isNull();
    }

    @Test
    void apiKeyScopesMapToARoleCeiling() {
        assertThat(EffectiveRoles.forScopes(Set.of(ApiKeyScopes.PROJECTS_READ))).isEqualTo(ProjectRole.VIEWER);
        assertThat(EffectiveRoles.forScopes(Set.of(ApiKeyScopes.SERVERS_OPERATE))).isEqualTo(ProjectRole.OPERATOR);
        assertThat(EffectiveRoles.forScopes(Set.of(ApiKeyScopes.PROJECTS_READ, ApiKeyScopes.PROJECTS_WRITE)))
                .isEqualTo(ProjectRole.EDITOR);
        assertThat(EffectiveRoles.forScopes(Set.of(ApiKeyScopes.ALL))).isEqualTo(ProjectRole.ADMIN);
        assertThat(EffectiveRoles.forScopes(Set.of(ApiKeyScopes.INGEST))).isNull();
        assertThat(EffectiveRoles.forScopes(Set.of())).isNull();
    }

    @Test
    void rolesAreOrdered() {
        assertThat(ProjectRole.ADMIN.atLeast(ProjectRole.EDITOR)).isTrue();
        assertThat(ProjectRole.EDITOR.atLeast(ProjectRole.OPERATOR)).isTrue();
        assertThat(ProjectRole.OPERATOR.atLeast(ProjectRole.EDITOR)).isFalse();
        assertThat(ProjectRole.max(ProjectRole.VIEWER, ProjectRole.OPERATOR)).isEqualTo(ProjectRole.OPERATOR);
        assertThat(ProjectRole.max(null, ProjectRole.VIEWER)).isEqualTo(ProjectRole.VIEWER);
    }
}
