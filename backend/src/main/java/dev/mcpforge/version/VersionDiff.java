package dev.mcpforge.version;

import com.github.difflib.DiffUtils;
import com.github.difflib.UnifiedDiffUtils;
import com.github.difflib.patch.Patch;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

/** File-level comparison of two generated archives with unified diffs. */
public final class VersionDiff {

    public record FileChange(String path, String change, String diff) {
    }

    static final int CONTEXT_LINES = 3;
    static final int MAX_DIFF_CHARS = 200_000;
    static final int MAX_DIFF_LINES = 10_000;

    private VersionDiff() {
    }

    public static List<FileChange> compare(Map<String, String> from, Map<String, String> to) {
        TreeSet<String> paths = new TreeSet<>(from.keySet());
        paths.addAll(to.keySet());
        List<FileChange> changes = new ArrayList<>();
        for (String path : paths) {
            String before = from.get(path);
            String after = to.get(path);
            if (before == null) {
                changes.add(new FileChange(path, "added", unified(path, "", after)));
            } else if (after == null) {
                changes.add(new FileChange(path, "removed", unified(path, before, "")));
            } else if (!before.equals(after)) {
                changes.add(new FileChange(path, "modified", unified(path, before, after)));
            }
        }
        return changes;
    }

    static String unified(String path, String before, String after) {
        List<String> original = lines(before);
        List<String> revised = lines(after);
        String fromName = before.isEmpty() ? "/dev/null" : "a/" + path;
        String toName = after.isEmpty() ? "/dev/null" : "b/" + path;
        // Myers' algorithm is quadratic for unrelated texts; large modified files get a summary only.
        if (!original.isEmpty() && !revised.isEmpty() && original.size() + revised.size() > MAX_DIFF_LINES) {
            return "--- " + fromName + "\n+++ " + toName + "\n... file too large to diff (" + original.size()
                    + " -> " + revised.size() + " lines) ...\n";
        }
        Patch<String> patch = DiffUtils.diff(original, revised);
        List<String> diff = UnifiedDiffUtils.generateUnifiedDiff(fromName, toName, original, patch, CONTEXT_LINES);
        String text = String.join("\n", diff);
        if (text.length() > MAX_DIFF_CHARS) {
            return text.substring(0, MAX_DIFF_CHARS) + "\n... diff truncated ...";
        }
        return text.isEmpty() ? text : text + "\n";
    }

    private static List<String> lines(String text) {
        if (text.isEmpty()) {
            return List.of();
        }
        String[] parts = text.split("\n", -1);
        return Arrays.asList(parts).subList(0, text.endsWith("\n") ? parts.length - 1 : parts.length);
    }
}
