package dev.mcpforge.version;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.audit.AuditRecord;
import dev.mcpforge.audit.AuditService;
import dev.mcpforge.client.GeneratorClient;
import dev.mcpforge.client.ServiceErrorException;
import dev.mcpforge.common.crypto.Hashing;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.common.json.Json;
import dev.mcpforge.common.json.JsonSupport;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.common.validation.Patterns;
import dev.mcpforge.manifest.ManifestAssembler;
import dev.mcpforge.manifest.ManifestChecks;
import dev.mcpforge.manifest.ManifestCodec;
import dev.mcpforge.manifest.ManifestKeyOrder;
import dev.mcpforge.manifest.ManifestService;
import dev.mcpforge.project.Project;
import dev.mcpforge.project.ProjectAccess;
import dev.mcpforge.project.ProjectAccessService;
import dev.mcpforge.project.ProjectRepository;
import dev.mcpforge.project.ProjectRole;
import dev.mcpforge.user.UserRef;
import dev.mcpforge.user.UserRefResolver;
import dev.mcpforge.version.VersionDtos.DiffResponse;
import dev.mcpforge.version.VersionDtos.Download;
import dev.mcpforge.version.VersionDtos.GeneratedFile;
import dev.mcpforge.version.VersionDtos.ServerVersionDetail;
import dev.mcpforge.version.VersionDtos.ServerVersionDto;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Generated server versions: generation through the generator, immutable zip artifacts with a
 * file index and manifest snapshot, approval (newer approvals supersede older ones) and diffs.
 */
@Service
public class VersionService {

    static final int MAX_FILE_CONTENT_CHARS = 2 * 1024 * 1024;

    private final ServerVersionRepository versions;
    private final ProjectRepository projects;
    private final ProjectAccessService access;
    private final ManifestAssembler assembler;
    private final ManifestChecks checks;
    private final GeneratorClient generator;
    private final UserRefResolver userRefs;
    private final AuditService audit;
    private final JsonSupport json;
    private final Clock clock;
    private final TransactionTemplate tx;

    public VersionService(ServerVersionRepository versions, ProjectRepository projects, ProjectAccessService access,
                          ManifestAssembler assembler, ManifestChecks checks, GeneratorClient generator,
                          UserRefResolver userRefs, AuditService audit, JsonSupport json, Clock clock,
                          PlatformTransactionManager transactionManager) {
        this.versions = versions;
        this.projects = projects;
        this.access = access;
        this.assembler = assembler;
        this.checks = checks;
        this.generator = generator;
        this.userRefs = userRefs;
        this.audit = audit;
        this.json = json;
        this.clock = clock;
        this.tx = new TransactionTemplate(transactionManager);
    }

    /** Generates code without storing anything: {@code {files, lint, summary}}. */
    public JsonNode preview(UUID projectId, JsonNode manifestInput) {
        ProjectAccess pa = access.require(projectId, ProjectRole.VIEWER);
        JsonNode manifest = manifestInput == null || manifestInput.isNull() ? assembler.assemble(pa.project())
                : checks.parse(manifestInput);
        JsonNode response = callGenerate(manifest);
        ObjectNode out = Json.object();
        out.set("files", response.path("files").isArray() ? response.get("files") : Json.array());
        out.set("lint", response.path("lint").isObject() ? response.get("lint") : ManifestService.emptyLint());
        out.set("summary", response.path("summary").isObject() ? response.get("summary") : Json.object());
        return out;
    }

    public ServerVersionDto generate(UUID projectId, String changelog, String semver) {
        ProjectAccess pa = access.require(projectId, ProjectRole.EDITOR);
        ObjectNode manifest = assembler.assemble(pa.project());
        ServerVersion version = generateAndStore(pa.project(), manifest, changelog, semver);
        return row(version.getId());
    }

    /** Generates the given manifest and stores it as the project's next version. */
    public ServerVersion generateAndStore(Project project, ObjectNode manifest, String changelog, String semver) {
        if (semver != null && !semver.isBlank() && !Patterns.SEMVER_PATTERN.matcher(semver).matches()) {
            throw ApiException.validation("semver", "must be a semantic version such as 1.2.3");
        }
        JsonNode response = callGenerate(manifest);
        JsonNode files = response.path("files");
        List<ArtifactZip.Entry> entries = new ArrayList<>();
        ArrayNode index = Json.array();
        for (JsonNode file : files) {
            String path = file.path("path").asText();
            String content = file.path("content").asText("");
            entries.add(new ArtifactZip.Entry(path, content));
            ObjectNode entry = index.addObject();
            entry.put("path", path);
            entry.put("size", file.path("size").asInt(content.getBytes(StandardCharsets.UTF_8).length));
            if (file.hasNonNull("language")) {
                entry.put("language", file.get("language").asText());
            }
            if (file.path("executable").asBoolean(false)) {
                entry.put("executable", true);
            }
        }
        byte[] artifact;
        try {
            artifact = ArtifactZip.build(entries);
        } catch (IllegalArgumentException e) {
            throw ApiException.unprocessable(ErrorCodes.UPSTREAM_ERROR, "Generator returned an invalid file set: "
                    + e.getMessage());
        }
        ObjectNode snapshot = response.path("manifest").isObject() ? (ObjectNode) response.get("manifest") : manifest;
        JsonNode summary = response.path("summary").isObject() ? response.get("summary") : Json.object();
        JsonNode lint = response.path("lint").isObject() ? response.get("lint") : ManifestService.emptyLint();
        String manifestHash = Json.text(summary, "manifestHash");
        if (manifestHash == null || manifestHash.length() > 64) {
            manifestHash = Hashing.sha256Hex(json.toJson(snapshot));
        }
        String language = Json.text(summary, "language", project.getLanguage());
        int toolCount = summary.has("toolCount") ? summary.get("toolCount").asInt()
                : snapshot.path("tools").size();
        String hash = manifestHash;
        String metadataVersion = Json.text(snapshot.path("metadata"), "version", ManifestCodec.DEFAULT_VERSION);
        UUID actor = CurrentPrincipal.userIdOrNull();
        return tx.execute(status -> {
            projects.findByIdForUpdate(project.getId()).orElseThrow(() -> ApiException.notFound("Project"));
            int number = versions.maxVersionNumber(project.getId()) + 1;
            String resolved = resolveSemver(project.getId(), semver, metadataVersion);
            ServerVersion version = new ServerVersion(project.getId(), number, resolved, language, snapshot, hash,
                    lint, index, summary, artifact, toolCount, blankToNull(changelog), actor);
            versions.save(version);
            audit.record(AuditRecord.of("version.generate").project(project.getOrganizationId(), project.getId())
                    .target("version", version.getId())
                    .meta("versionNumber", number)
                    .meta("semver", resolved)
                    .meta("manifestHash", hash));
            return version;
        });
    }

    @Transactional(readOnly = true)
    public List<ServerVersionDto> list(UUID projectId) {
        access.require(projectId, ProjectRole.VIEWER);
        List<VersionRow> rows = versions.listRows(projectId);
        Map<UUID, UserRef> refs = userRefs.resolve(rows.stream()
                .flatMap(r -> Stream.of(r.createdBy(), r.approvedBy())).toList());
        return rows.stream().map(r -> ServerVersionDto.of(r, refs)).toList();
    }

    @Transactional(readOnly = true)
    public ServerVersionDetail detail(UUID projectId, UUID versionId) {
        access.require(projectId, ProjectRole.VIEWER);
        VersionRow row = requireRow(projectId, versionId);
        ObjectNode manifest = versions.findManifest(versionId).orElseThrow(() -> ApiException.notFound("Version"));
        return ServerVersionDetail.of(dto(row), ManifestKeyOrder.manifest(manifest), row.lintReport(),
                row.fileIndex());
    }

    @Transactional(readOnly = true)
    public GeneratedFile file(UUID projectId, UUID versionId, String path) {
        access.require(projectId, ProjectRole.VIEWER);
        VersionRow row = requireRow(projectId, versionId);
        if (path == null || path.isBlank()) {
            throw ApiException.validation("path", "is required");
        }
        String content = ArtifactZip.read(artifact(projectId, versionId)).get(path);
        if (content == null) {
            throw ApiException.notFound("File");
        }
        if (content.length() > MAX_FILE_CONTENT_CHARS) {
            throw ApiException.payloadTooLarge(MAX_FILE_CONTENT_CHARS);
        }
        String language = null;
        for (JsonNode entry : row.fileIndex()) {
            if (path.equals(entry.path("path").asText())) {
                language = Json.text(entry, "language");
            }
        }
        return new GeneratedFile(path, content, content.getBytes(StandardCharsets.UTF_8).length, language);
    }

    @Transactional(readOnly = true)
    public Download download(UUID projectId, UUID versionId) {
        ProjectAccess pa = access.require(projectId, ProjectRole.VIEWER);
        VersionRow row = requireRow(projectId, versionId);
        return new Download(pa.project().getSlug() + "-" + row.semver() + ".zip", artifact(projectId, versionId));
    }

    @Transactional
    public ServerVersionDto review(UUID projectId, UUID versionId, boolean approve, String note) {
        ProjectAccess pa = access.requireInteractive(projectId, ProjectRole.ADMIN);
        ServerVersion version = versions.findByIdAndProjectId(versionId, projectId)
                .orElseThrow(() -> ApiException.notFound("Version"));
        ServerVersion.Status current = version.getStatus();
        if (approve) {
            if (current == ServerVersion.Status.APPROVED || current == ServerVersion.Status.SUPERSEDED) {
                throw ApiException.conflict(ErrorCodes.INVALID_STATE, "Version is already " + current);
            }
            boolean newerApproved = versions.approvedVersionNumbers(projectId).stream()
                    .anyMatch(n -> n > version.getVersionNumber());
            if (newerApproved) {
                throw ApiException.conflict(ErrorCodes.INVALID_STATE, "A newer version is already approved");
            }
        } else if (current == ServerVersion.Status.REJECTED || current == ServerVersion.Status.SUPERSEDED) {
            throw ApiException.conflict(ErrorCodes.INVALID_STATE, "Version is already " + current);
        }
        version.review(approve ? ServerVersion.Status.APPROVED : ServerVersion.Status.REJECTED,
                pa.principal().userId(), clock.instant(), note == null || note.isBlank() ? null : note.strip());
        versions.flush();
        int superseded = approve ? versions.supersedeOlderApproved(projectId, version.getVersionNumber()) : 0;
        audit.record(AuditRecord.of(approve ? "version.approve" : "version.reject")
                .project(pa.organizationId(), projectId)
                .target("version", versionId)
                .meta("versionNumber", version.getVersionNumber())
                .meta("semver", version.getSemver())
                .meta("superseded", superseded > 0 ? superseded : null)
                .meta("note", version.getApprovalNote()));
        return dto(VersionRow.of(version));
    }

    @Transactional(readOnly = true)
    public DiffResponse diff(UUID projectId, UUID fromId, UUID toId) {
        access.require(projectId, ProjectRole.VIEWER);
        requireRow(projectId, fromId);
        requireRow(projectId, toId);
        return new DiffResponse(VersionDiff.compare(ArtifactZip.read(artifact(projectId, fromId)),
                ArtifactZip.read(artifact(projectId, toId))));
    }

    @Transactional(readOnly = true)
    public ServerVersionDto row(UUID versionId) {
        return dto(versions.findRow(versionId).orElseThrow(() -> ApiException.notFound("Version")));
    }

    public VersionRow requireRow(UUID projectId, UUID versionId) {
        return versions.findRow(versionId).filter(r -> r.projectId().equals(projectId))
                .orElseThrow(() -> ApiException.notFound("Version"));
    }

    public byte[] artifact(UUID projectId, UUID versionId) {
        return versions.findArtifact(versionId, projectId).orElseThrow(() -> ApiException.notFound("Version"));
    }

    private ServerVersionDto dto(VersionRow row) {
        Map<UUID, UserRef> refs = userRefs.resolve(Stream.of(row.createdBy(), row.approvedBy()).toList());
        return ServerVersionDto.of(row, refs);
    }

    private JsonNode callGenerate(JsonNode manifest) {
        try {
            return generator.generate(manifest);
        } catch (ServiceErrorException e) {
            if (e.status() == 422) {
                JsonNode lint = e.body() == null ? null : e.body().get("lint");
                boolean hasLint = lint != null && lint.isObject();
                String detail = e.getMessage() == null || e.getMessage().isBlank()
                        ? "The manifest has validation or lint errors" : e.getMessage();
                ApiException ex = new ApiException(HttpStatus.UNPROCESSABLE_ENTITY,
                        hasLint ? ErrorCodes.LINT_FAILED : ErrorCodes.VALIDATION_FAILED, detail)
                        .withErrors(e.fieldErrors());
                throw hasLint ? ex.withLint(lint) : ex;
            }
            throw e;
        }
    }

    /**
     * An explicit semver must be unused. Otherwise the manifest's {@code metadata.version} is used
     * when free, else the patch number of the latest version is bumped until free.
     */
    String resolveSemver(UUID projectId, String requested, String metadataVersion) {
        if (requested != null && !requested.isBlank()) {
            if (versions.existsSemver(projectId, requested)) {
                throw ApiException.conflict("Version " + requested + " already exists");
            }
            return requested;
        }
        String base = metadataVersion != null && Patterns.SEMVER_PATTERN.matcher(metadataVersion).matches()
                ? metadataVersion : ManifestCodec.DEFAULT_VERSION;
        if (!versions.existsSemver(projectId, base)) {
            return base;
        }
        String candidate = versions.findLatestSemver(projectId).filter(s -> Patterns.SEMVER_PATTERN.matcher(s)
                .matches()).orElse(base);
        do {
            candidate = bumpPatch(candidate);
        } while (versions.existsSemver(projectId, candidate));
        return candidate;
    }

    /** {@code 1.2.3 -> 1.2.4}; a pre-release moves to its release ({@code 1.3.0-rc.1 -> 1.3.0}). */
    static String bumpPatch(String semver) {
        int dash = semver.indexOf('-');
        if (dash > 0) {
            return semver.substring(0, dash);
        }
        String[] parts = semver.split("\\.");
        return parts[0] + "." + parts[1] + "." + (Long.parseLong(parts[2]) + 1);
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }

    public Optional<UUID> latestVersionId(UUID projectId) {
        return versions.findLatestId(projectId);
    }
}
