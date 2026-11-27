package dev.mcpforge.system;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.json.JsonSupport;
import dev.mcpforge.common.security.AuthPrincipal;
import dev.mcpforge.common.security.PrincipalAuthentication;
import dev.mcpforge.org.Organization;
import dev.mcpforge.org.OrganizationService;
import dev.mcpforge.project.ProjectDtos.ImportRequest;
import dev.mcpforge.project.ProjectService;
import dev.mcpforge.user.User;
import dev.mcpforge.user.UserRepository;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.ClassPathResource;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Optional demo data ({@code MCPFORGE_DEMO_SEED=true}): a demo user, the "Demo Workspace"
 * organization and the "Bike Manager" project imported from the example manifest. Runs once;
 * an existing demo user means the seed already happened. No execution logs or metrics are
 * created: monitoring stays empty until servers are actually used.
 */
@Component
@ConditionalOnProperty(prefix = "mcpforge", name = "demo-seed", havingValue = "true")
public class DemoSeeder implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(DemoSeeder.class);

    static final String EMAIL = "demo@mcpforge.local";
    static final String PASSWORD = "mcpforge-demo-2026";
    static final String DISPLAY_NAME = "Demo User";
    static final String ORGANIZATION = "Demo Workspace";
    static final String MANIFEST = "seed/bike-manager.yaml";

    private final UserRepository users;
    private final OrganizationService organizations;
    private final ProjectService projects;
    private final PasswordEncoder passwordEncoder;
    private final JsonSupport json;
    private final TransactionTemplate tx;

    public DemoSeeder(UserRepository users, OrganizationService organizations, ProjectService projects,
                      PasswordEncoder passwordEncoder, JsonSupport json, PlatformTransactionManager transactionManager) {
        this.users = users;
        this.organizations = organizations;
        this.projects = projects;
        this.passwordEncoder = passwordEncoder;
        this.json = json;
        this.tx = new TransactionTemplate(transactionManager);
    }

    @Override
    public void run(ApplicationArguments args) {
        if (users.existsByEmailIgnoreCase(EMAIL)) {
            log.info("Demo seed skipped: {} already exists", EMAIL);
            return;
        }
        JsonNode manifest = loadManifest();
        tx.executeWithoutResult(status -> {
            User user = users.save(new User(EMAIL, DISPLAY_NAME, passwordEncoder.encode(PASSWORD)));
            Organization organization = organizations.createOwned(ORGANIZATION, user.getId());
            var previous = SecurityContextHolder.getContext().getAuthentication();
            SecurityContextHolder.getContext().setAuthentication(
                    new PrincipalAuthentication(AuthPrincipal.user(user.getId(), EMAIL)));
            try {
                projects.importManifest(new ImportRequest(manifest, organization.getId(), null));
            } finally {
                SecurityContextHolder.getContext().setAuthentication(previous);
            }
        });
        log.warn("Demo seed created: sign in as {} with the published demo password. Disable "
                + "MCPFORGE_DEMO_SEED and change the password on shared installations.", EMAIL);
    }

    private JsonNode loadManifest() {
        try (InputStream in = new ClassPathResource(MANIFEST).getInputStream()) {
            return json.parseDocument(new String(in.readAllBytes(), StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new IllegalStateException("Cannot read " + MANIFEST, e);
        }
    }
}
