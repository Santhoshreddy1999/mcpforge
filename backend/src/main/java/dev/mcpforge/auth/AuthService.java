package dev.mcpforge.auth;

import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.auth.AuthDtos.AuthResponse;
import dev.mcpforge.auth.AuthDtos.LoginRequest;
import dev.mcpforge.auth.AuthDtos.MeResponse;
import dev.mcpforge.auth.AuthDtos.Membership;
import dev.mcpforge.auth.AuthDtos.RegisterRequest;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.security.ClientInfo;
import dev.mcpforge.config.McpforgeProperties;
import dev.mcpforge.org.Organization;
import dev.mcpforge.org.OrganizationMember;
import dev.mcpforge.org.OrganizationMemberRepository;
import dev.mcpforge.org.OrganizationRepository;
import dev.mcpforge.org.OrganizationService;
import dev.mcpforge.user.User;
import dev.mcpforge.user.UserDto;
import dev.mcpforge.user.UserRepository;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class AuthService {

    private final UserRepository users;
    private final OrganizationRepository organizations;
    private final OrganizationMemberRepository members;
    private final OrganizationService organizationService;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwt;
    private final RefreshTokenService refreshTokens;
    private final AuditService audit;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final McpforgeProperties properties;
    private final Clock clock;
    private final String dummyHash;

    public AuthService(UserRepository users, OrganizationRepository organizations,
                       OrganizationMemberRepository members, OrganizationService organizationService,
                       PasswordEncoder passwordEncoder, JwtService jwt, RefreshTokenService refreshTokens,
                       AuditService audit, JdbcTemplate jdbc, PlatformTransactionManager transactionManager,
                       McpforgeProperties properties, Clock clock) {
        this.users = users;
        this.organizations = organizations;
        this.members = members;
        this.organizationService = organizationService;
        this.passwordEncoder = passwordEncoder;
        this.jwt = jwt;
        this.refreshTokens = refreshTokens;
        this.audit = audit;
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(transactionManager);
        this.properties = properties;
        this.clock = clock;
        // Verifying against a real hash for unknown e-mails keeps response times uniform.
        this.dummyHash = passwordEncoder.encode("mcpforge-timing-equalizer");
    }

    @Transactional
    public AuthResponse register(RegisterRequest request, ClientInfo client) {
        if (!properties.registrationEnabled()) {
            throw new ApiException(HttpStatus.FORBIDDEN, ErrorCodes.REGISTRATION_DISABLED,
                    "Self-service registration is disabled on this instance");
        }
        PasswordPolicy.validate("password", request.password());
        String email = normalizeEmail(request.email());
        if (users.existsByEmailIgnoreCase(email)) {
            throw ApiException.conflict("An account with this e-mail address already exists");
        }
        String displayName = request.displayName().trim();
        User user = users.save(new User(email, displayName, passwordEncoder.encode(request.password())));
        String orgName = request.organizationName() == null || request.organizationName().isBlank()
                ? displayName + "'s workspace" : request.organizationName().trim();
        Organization org = organizationService.createOwned(orgName, user.getId());
        user.setLastLoginAt(clock.instant());
        audit.record(AuditRecord.of("auth.register").organization(org.getId())
                .actor(AuditRecord.ActorType.USER, user.getId(), email)
                .target("user", user.getId()).meta("organizationId", org.getId().toString()));
        return issue(user, null, client);
    }

    public AuthResponse login(LoginRequest request, ClientInfo client) {
        String email = normalizeEmail(request.email());
        User user = users.findByEmailIgnoreCase(email).orElse(null);
        Instant now = clock.instant();
        if (user == null) {
            passwordEncoder.matches(request.password(), dummyHash);
            failed(null, null, email, "unknown_user");
            throw invalidCredentials();
        }
        if (user.isLocked(now)) {
            failed(user, firstOrganization(user.getId()), email, "locked");
            throw locked(user.getLockedUntil(), now);
        }
        if (!passwordEncoder.matches(request.password(), user.getPasswordHash())) {
            Instant lockedUntil = registerFailure(user.getId(), now);
            UUID orgId = firstOrganization(user.getId());
            if (lockedUntil != null && lockedUntil.isAfter(now)) {
                failed(user, orgId, email, "locked_after_failures");
                throw locked(lockedUntil, now);
            }
            failed(user, orgId, email, "bad_password");
            throw invalidCredentials();
        }
        if (user.getStatus() == User.Status.DISABLED) {
            failed(user, firstOrganization(user.getId()), email, "disabled");
            throw ApiException.unauthorized("This account is disabled");
        }
        return tx.execute(status -> {
            User managed = users.findById(user.getId()).orElseThrow(this::invalidCredentials);
            managed.setFailedLogins(0);
            managed.setLockedUntil(null);
            managed.setLastLoginAt(clock.instant());
            audit.record(AuditRecord.of("auth.login").organization(firstOrganization(managed.getId()))
                    .actor(AuditRecord.ActorType.USER, managed.getId(), managed.getEmail())
                    .target("user", managed.getId()));
            return issue(managed, null, client);
        });
    }

    @Transactional(noRollbackFor = ApiException.class)
    public AuthResponse refresh(String refreshToken, ClientInfo client) {
        RefreshTokenService.Rotation rotation = refreshTokens.rotate(refreshToken, client);
        User user = users.findById(rotation.userId())
                .filter(u -> u.getStatus() == User.Status.ACTIVE)
                .orElseThrow(() -> ApiException.unauthorized("Account is not active"));
        JwtService.AccessToken access = jwt.issue(user.getId());
        return new AuthResponse(access.token(), rotation.next().token(), "Bearer", access.expiresInSeconds(),
                UserDto.of(user), memberships(user.getId()));
    }

    @Transactional
    public void logout(String refreshToken) {
        UUID userId = refreshTokens.revokeFamilyOf(refreshToken);
        if (userId != null) {
            audit.record(AuditRecord.of("auth.logout").organization(firstOrganization(userId))
                    .target("user", userId));
        }
    }

    @Transactional(readOnly = true)
    public MeResponse me(UUID userId) {
        User user = users.findById(userId).orElseThrow(() -> ApiException.unauthorized("User no longer exists"));
        return new MeResponse(UserDto.of(user), memberships(userId));
    }

    @Transactional(readOnly = true)
    public List<Membership> memberships(UUID userId) {
        List<OrganizationMember> list = members.findByUserIdOrderByCreatedAtAsc(userId);
        Map<UUID, Organization> orgs = organizations.findAllById(
                        list.stream().map(OrganizationMember::getOrganizationId).toList()).stream()
                .collect(Collectors.toMap(Organization::getId, Function.identity()));
        return list.stream()
                .filter(m -> orgs.containsKey(m.getOrganizationId()))
                .map(m -> {
                    Organization o = orgs.get(m.getOrganizationId());
                    return new Membership(o.getId(), o.getName(), o.getSlug(), m.getRole());
                })
                .toList();
    }

    private AuthResponse issue(User user, UUID familyId, ClientInfo client) {
        JwtService.AccessToken access = jwt.issue(user.getId());
        RefreshTokenService.Issued refresh = refreshTokens.issue(user.getId(), familyId, client);
        return new AuthResponse(access.token(), refresh.token(), "Bearer", access.expiresInSeconds(),
                UserDto.of(user), memberships(user.getId()));
    }

    /** Atomically counts a failure; returns the lock expiry when this failure locked the account. */
    private Instant registerFailure(UUID userId, Instant now) {
        int max = properties.security().maxFailedLogins();
        Instant lockUntil = now.plus(properties.security().lockDuration());
        Timestamp locked = jdbc.queryForObject("""
                UPDATE users
                   SET failed_logins = CASE WHEN failed_logins + 1 >= ? THEN 0 ELSE failed_logins + 1 END,
                       locked_until  = CASE WHEN failed_logins + 1 >= ? THEN ? ELSE locked_until END,
                       updated_at    = now()
                 WHERE id = ?
             RETURNING locked_until
                """, Timestamp.class, max, max, Timestamp.from(lockUntil), userId);
        return locked == null ? null : locked.toInstant();
    }

    private void failed(User user, UUID organizationId, String email, String reason) {
        audit.recordIndependently(AuditRecord.of("auth.login_failed")
                .outcome(AuditRecord.Outcome.FAILURE)
                .organization(organizationId)
                .actor(AuditRecord.ActorType.USER, user == null ? null : user.getId(), email)
                .target("user", user == null ? null : user.getId())
                .meta("reason", reason));
    }

    private UUID firstOrganization(UUID userId) {
        return members.findByUserIdOrderByCreatedAtAsc(userId).stream()
                .findFirst().map(OrganizationMember::getOrganizationId).orElse(null);
    }

    private ApiException invalidCredentials() {
        return ApiException.unauthorized("Invalid e-mail address or password");
    }

    private static ApiException locked(Instant until, Instant now) {
        long seconds = Math.max(1, Duration.between(now, until).toSeconds());
        return new ApiException(HttpStatus.UNAUTHORIZED, ErrorCodes.ACCOUNT_LOCKED,
                "Too many failed sign-in attempts; the account is locked until " + until)
                .withHeader("Retry-After", Long.toString(seconds))
                .withExtension("lockedUntil", until.toString());
    }

    static String normalizeEmail(String email) {
        return email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
    }
}
