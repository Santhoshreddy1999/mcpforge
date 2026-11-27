package dev.mcpforge.repository;

import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.validation.Patterns;
import dev.mcpforge.credential.CredentialRepository;
import dev.mcpforge.credential.CredentialResolver;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRole;
import dev.mcpforge.repository.GitHubClient.PushResult;
import dev.mcpforge.version.ArtifactZip;
import dev.mcpforge.version.ServerVersion;
import dev.mcpforge.version.VersionRow;
import dev.mcpforge.version.VersionService;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Clock;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/** GitHub repository link of a project and pushes of approved versions. */
@Service
public class RepositoryService {

    static final Pattern BRANCH = Pattern.compile("^(?!/)(?!.*\\.\\.)(?!.*//)(?!.*@\\{)[A-Za-z0-9._/-]{1,200}(?<![/.])$");
    static final Pattern DIRECTORY_SEGMENT = Pattern.compile("^[A-Za-z0-9._-]{1,100}$");

    public record RepositoryLinkDto(String provider, String repository, String branch, String directory,
                                    UUID credentialId, String lastCommitSha, Instant lastPushedAt) {

        static RepositoryLinkDto of(RepositoryLink link) {
            return new RepositoryLinkDto(link.getProvider(), link.getRepository(), link.getBranch(),
                    link.getDirectory(), link.getCredentialId(), link.getLastCommitSha(), link.getLastPushedAt());
        }
    }

    public record LinkRequest(@NotBlank @Size(max = 200) String repository, @Size(max = 200) String branch,
                              @Size(max = 300) String directory, @NotNull UUID credentialId) {
    }

    public record PushRequest(@Size(max = 2000) String message) {
    }

    private final RepositoryLinkRepository links;
    private final CredentialRepository credentials;
    private final CredentialResolver credentialResolver;
    private final ProjectAccessService access;
    private final VersionService versions;
    private final GitHubClient github;
    private final AuditService audit;
    private final Clock clock;
    private final TransactionTemplate tx;

    public RepositoryService(RepositoryLinkRepository links, CredentialRepository credentials,
                             CredentialResolver credentialResolver, ProjectAccessService access,
                             VersionService versions, GitHubClient github, AuditService audit, Clock clock,
                             PlatformTransactionManager transactionManager) {
        this.links = links;
        this.credentials = credentials;
        this.credentialResolver = credentialResolver;
        this.access = access;
        this.versions = versions;
        this.github = github;
        this.audit = audit;
        this.clock = clock;
        this.tx = new TransactionTemplate(transactionManager);
    }

    @Transactional(readOnly = true)
    public RepositoryLinkDto get(UUID projectId) {
        access.require(projectId, ProjectRole.VIEWER);
        return links.findById(projectId).map(RepositoryLinkDto::of)
                .orElseThrow(() -> ApiException.notFound("Repository link"));
    }

    @Transactional
    public RepositoryLinkDto put(UUID projectId, LinkRequest request) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        String repository = request.repository().strip();
        if (!Patterns.REPOSITORY_PATTERN.matcher(repository).matches()) {
            throw ApiException.validation("repository", "must look like owner/name");
        }
        String branch = request.branch() == null || request.branch().isBlank() ? "main" : request.branch().strip();
        if (!BRANCH.matcher(branch).matches() || branch.endsWith(".lock")) {
            throw ApiException.validation("branch", "is not a valid branch name");
        }
        String directory = normalizeDirectory(request.directory());
        if (credentials.findByIdAndProjectId(request.credentialId(), projectId).isEmpty()) {
            throw ApiException.validation("credentialId", "must reference a credential of this project");
        }
        RepositoryLink link = links.findById(projectId).orElseGet(() -> new RepositoryLink(projectId));
        link.configure(repository, branch, directory, request.credentialId());
        links.save(link);
        audit.record(AuditRecord.of("repository.update").project(pa.organizationId(), projectId)
                .target("repository", repository)
                .meta("branch", branch)
                .meta("directory", directory)
                .meta("credentialId", request.credentialId()));
        return RepositoryLinkDto.of(link);
    }

    @Transactional
    public void delete(UUID projectId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        RepositoryLink link = links.findById(projectId).orElseThrow(() -> ApiException.notFound("Repository link"));
        links.delete(link);
        audit.record(AuditRecord.of("repository.delete").project(pa.organizationId(), projectId)
                .target("repository", link.getRepository()));
    }

    public PushResult push(UUID projectId, UUID versionId, String message) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        VersionRow version = versions.requireRow(projectId, versionId);
        if (version.status() != ServerVersion.Status.APPROVED) {
            throw ApiException.approvalRequired("Only APPROVED versions can be pushed; version " + version.semver()
                    + " is " + version.status());
        }
        RepositoryLink link = links.findById(projectId)
                .orElseThrow(() -> ApiException.notFound("Repository link"));
        String token = link.getCredentialId() == null ? null
                : credentialResolver.value(projectId, link.getCredentialId()).orElse(null);
        if (token == null || token.isBlank()) {
            throw ApiException.unprocessable(ErrorCodes.MISSING_CREDENTIALS,
                    "The repository credential is missing or is an external reference");
        }
        Map<String, String> files = ArtifactZip.read(versions.artifact(projectId, versionId));
        String commitMessage = message == null || message.isBlank()
                ? "MCPForge: " + pa.project().getName() + " " + version.semver() : message.strip();
        PushResult result = github.push(token, link.getRepository(), link.getBranch(), link.getDirectory(), files,
                commitMessage);
        tx.executeWithoutResult(s -> {
            links.findById(projectId).ifPresent(l -> l.recordPush(result.commitSha(), clock.instant()));
            audit.record(AuditRecord.of("version.push").project(pa.organizationId(), projectId)
                    .target("version", versionId)
                    .meta("repository", link.getRepository())
                    .meta("branch", link.getBranch())
                    .meta("commitSha", result.commitSha())
                    .meta("semver", version.semver()));
        });
        return result;
    }

    static String normalizeDirectory(String directory) {
        if (directory == null) {
            return "";
        }
        String d = directory.strip().replace('\\', '/');
        while (d.startsWith("/")) {
            d = d.substring(1);
        }
        while (d.endsWith("/")) {
            d = d.substring(0, d.length() - 1);
        }
        if (d.isEmpty()) {
            return "";
        }
        for (String segment : d.split("/")) {
            if (!DIRECTORY_SEGMENT.matcher(segment).matches() || segment.equals("..") || segment.equals(".")) {
                throw ApiException.validation("directory", "must be a relative path without '..'");
            }
        }
        return d;
    }
}
