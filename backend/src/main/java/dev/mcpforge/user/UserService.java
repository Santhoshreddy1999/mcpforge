package dev.mcpforge.user;

import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.auth.PasswordPolicy;
import dev.mcpforge.auth.RefreshTokenService;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.security.CurrentPrincipal;
import java.util.UUID;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class UserService {

    private final UserRepository users;
    private final PasswordEncoder passwordEncoder;
    private final RefreshTokenService refreshTokens;
    private final AuditService audit;

    public UserService(UserRepository users, PasswordEncoder passwordEncoder, RefreshTokenService refreshTokens,
                       AuditService audit) {
        this.users = users;
        this.passwordEncoder = passwordEncoder;
        this.refreshTokens = refreshTokens;
        this.audit = audit;
    }

    @Transactional
    public UserDto updateDisplayName(String displayName) {
        User user = current();
        String previous = user.getDisplayName();
        user.setDisplayName(displayName.trim());
        audit.record(AuditRecord.of("user.update").target("user", user.getId())
                .meta("previousDisplayName", previous).meta("displayName", user.getDisplayName()));
        return UserDto.of(user);
    }

    @Transactional
    public void changePassword(String currentPassword, String newPassword) {
        User user = current();
        if (!passwordEncoder.matches(currentPassword, user.getPasswordHash())) {
            throw ApiException.validation("currentPassword", "Current password is incorrect");
        }
        PasswordPolicy.validate("newPassword", newPassword);
        user.setPasswordHash(passwordEncoder.encode(newPassword));
        refreshTokens.revokeAll(user.getId());
        audit.record(AuditRecord.of("user.password_change").target("user", user.getId()));
    }

    private User current() {
        UUID userId = CurrentPrincipal.requireUser().userId();
        return users.findById(userId).orElseThrow(() -> ApiException.unauthorized("User no longer exists"));
    }
}
