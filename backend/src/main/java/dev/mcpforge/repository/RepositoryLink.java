package dev.mcpforge.repository;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "repository_links")
public class RepositoryLink {

    @Id
    @Column(name = "project_id")
    private UUID projectId;

    @Column(nullable = false, length = 20)
    private String provider = "github";

    @Column(nullable = false, length = 200)
    private String repository;

    @Column(nullable = false, length = 200)
    private String branch = "main";

    @Column(nullable = false, length = 300)
    private String directory = "";

    @Column(name = "credential_id")
    private UUID credentialId;

    @Column(name = "last_commit_sha", length = 64)
    private String lastCommitSha;

    @Column(name = "last_pushed_at")
    private Instant lastPushedAt;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected RepositoryLink() {
    }

    public RepositoryLink(UUID projectId) {
        this.projectId = projectId;
    }

    @PrePersist
    void onCreate() {
        Instant now = Instant.now();
        createdAt = now;
        updatedAt = now;
    }

    @PreUpdate
    void onUpdate() {
        updatedAt = Instant.now();
    }

    public void configure(String repository, String branch, String directory, UUID credentialId) {
        this.repository = repository;
        this.branch = branch;
        this.directory = directory;
        this.credentialId = credentialId;
    }

    public void recordPush(String sha, Instant at) {
        this.lastCommitSha = sha;
        this.lastPushedAt = at;
    }

    public UUID getProjectId() {
        return projectId;
    }

    public String getProvider() {
        return provider;
    }

    public String getRepository() {
        return repository;
    }

    public String getBranch() {
        return branch;
    }

    public String getDirectory() {
        return directory;
    }

    public UUID getCredentialId() {
        return credentialId;
    }

    public String getLastCommitSha() {
        return lastCommitSha;
    }

    public Instant getLastPushedAt() {
        return lastPushedAt;
    }
}
