package dev.mcpforge.credential;

import dev.mcpforge.common.persistence.BaseEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/** A secret bound to an environment variable. The ciphertext never leaves the service layer. */
@Entity
@Table(name = "credentials")
public class Credential extends BaseEntity {

    public enum Provider { ENCRYPTED, EXTERNAL }

    @Column(name = "organization_id", nullable = false)
    private UUID organizationId;

    @Column(name = "project_id")
    private UUID projectId;

    @Column(length = 40)
    private String environment;

    @Column(nullable = false, length = 120)
    private String name;

    @Column(name = "env_var", nullable = false, length = 100)
    private String envVar;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Provider provider;

    private byte[] ciphertext;

    private byte[] nonce;

    @Column(name = "key_version")
    private Integer keyVersion;

    @Column(name = "external_ref", length = 500)
    private String externalRef;

    @Column(length = 16)
    private String fingerprint;

    @Column(length = 4)
    private String last4;

    @Column(name = "created_by")
    private UUID createdBy;

    @Column(name = "rotated_at")
    private Instant rotatedAt;

    protected Credential() {
    }

    public Credential(UUID organizationId, UUID projectId, String environment, String name, String envVar,
                      UUID createdBy) {
        this.organizationId = organizationId;
        this.projectId = projectId;
        this.environment = environment;
        this.name = name;
        this.envVar = envVar;
        this.createdBy = createdBy;
    }

    public void storeEncrypted(byte[] ciphertext, byte[] nonce, int keyVersion, String fingerprint, String last4) {
        this.provider = Provider.ENCRYPTED;
        this.ciphertext = ciphertext;
        this.nonce = nonce;
        this.keyVersion = keyVersion;
        this.fingerprint = fingerprint;
        this.last4 = last4;
        this.externalRef = null;
    }

    public void storeExternal(String externalRef) {
        this.provider = Provider.EXTERNAL;
        this.externalRef = externalRef;
        this.ciphertext = null;
        this.nonce = null;
        this.keyVersion = null;
        this.fingerprint = null;
        this.last4 = null;
    }

    public UUID getOrganizationId() {
        return organizationId;
    }

    public UUID getProjectId() {
        return projectId;
    }

    public String getEnvironment() {
        return environment;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public String getEnvVar() {
        return envVar;
    }

    public Provider getProvider() {
        return provider;
    }

    byte[] getCiphertext() {
        return ciphertext;
    }

    byte[] getNonce() {
        return nonce;
    }

    public String getExternalRef() {
        return externalRef;
    }

    public String getFingerprint() {
        return fingerprint;
    }

    public String getLast4() {
        return last4;
    }

    public UUID getCreatedBy() {
        return createdBy;
    }

    public Instant getRotatedAt() {
        return rotatedAt;
    }

    public void setRotatedAt(Instant rotatedAt) {
        this.rotatedAt = rotatedAt;
    }

    @Override
    public String toString() {
        return "Credential[id=" + getId() + ", envVar=" + envVar + ", provider=" + provider + "]";
    }
}
