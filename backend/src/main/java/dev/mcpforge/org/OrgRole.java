package dev.mcpforge.org;

/** Organization roles, strongest first: OWNER > ADMIN > DEVELOPER > VIEWER. */
public enum OrgRole {
    OWNER(4), ADMIN(3), DEVELOPER(2), VIEWER(1);

    private final int rank;

    OrgRole(int rank) {
        this.rank = rank;
    }

    public boolean atLeast(OrgRole other) {
        return rank >= other.rank;
    }
}
