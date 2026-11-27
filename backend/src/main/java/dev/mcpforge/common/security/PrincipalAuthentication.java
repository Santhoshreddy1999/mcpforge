package dev.mcpforge.common.security;

import java.util.List;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;

public class PrincipalAuthentication extends AbstractAuthenticationToken {

    private final AuthPrincipal principal;

    public PrincipalAuthentication(AuthPrincipal principal) {
        super(List.of(new SimpleGrantedAuthority(principal.isUser() ? "ROLE_USER" : "ROLE_API_KEY")));
        this.principal = principal;
        setAuthenticated(true);
    }

    @Override
    public Object getCredentials() {
        return "";
    }

    @Override
    public AuthPrincipal getPrincipal() {
        return principal;
    }

    @Override
    public String getName() {
        return principal.key();
    }
}
