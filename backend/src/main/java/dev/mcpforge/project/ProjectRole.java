package dev.mcpforge.project;

/** Project roles, strongest first: ADMIN > EDITOR > OPERATOR > VIEWER. */
public enum ProjectRole {
    ADMIN(4), EDITOR(3), OPERATOR(2), VIEWER(1);

    private final int rank;

    ProjectRole(int rank) {
        this.rank = rank;
    }

    public boolean atLeast(ProjectRole other) {
        return rank >= other.rank;
    }

    public static ProjectRole max(ProjectRole a, ProjectRole b) {
        if (a == null) {
            return b;
        }
        if (b == null) {
            return a;
        }
        return a.rank >= b.rank ? a : b;
    }
}
