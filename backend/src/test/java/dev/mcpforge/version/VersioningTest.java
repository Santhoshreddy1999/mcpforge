package dev.mcpforge.version;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class VersioningTest {

    @ParameterizedTest
    @CsvSource({"0.1.0, 0.1.1", "1.2.9, 1.2.10", "2.0.0-rc.1, 2.0.0", "1.3.0-alpha+build.5, 1.3.0"})
    void bumpsThePatchLevel(String current, String next) {
        assertThat(VersionService.bumpPatch(current)).isEqualTo(next);
    }

    @Test
    void classifiesFileChanges() {
        Map<String, String> from = Map.of(
                "server.py", "import os\nprint('a')\n",
                "README.md", "# Bikes\n",
                "old.txt", "gone\n");
        Map<String, String> to = Map.of(
                "server.py", "import os\nprint('b')\n",
                "README.md", "# Bikes\n",
                "new.txt", "hello\n");

        List<VersionDiff.FileChange> changes = VersionDiff.compare(from, to);

        assertThat(changes).extracting(VersionDiff.FileChange::path).containsExactly("new.txt", "old.txt", "server.py");
        assertThat(changes).extracting(VersionDiff.FileChange::change).containsExactly("added", "removed", "modified");
        String diff = changes.get(2).diff();
        assertThat(diff).startsWith("--- a/server.py\n+++ b/server.py\n");
        assertThat(diff).contains("-print('a')", "+print('b')", " import os");
        assertThat(changes.get(0).diff()).startsWith("--- /dev/null\n+++ b/new.txt");
        assertThat(changes.get(1).diff()).contains("+++ /dev/null");
    }

    @Test
    void identicalTreesHaveNoChanges() {
        assertThat(VersionDiff.compare(Map.of("a", "1\n"), Map.of("a", "1\n"))).isEmpty();
    }

    @Test
    void hugeModifiedFilesAreSummarized() {
        String diff = VersionDiff.unified("big.txt", "line\n".repeat(6_000), "other\n".repeat(6_000));
        assertThat(diff).isEqualTo("--- a/big.txt\n+++ b/big.txt\n... file too large to diff (6000 -> 6000 lines) ...\n");
    }

    @Test
    void longDiffsAreTruncated() {
        String diff = VersionDiff.unified("wide.txt", "", ("x".repeat(500) + "\n").repeat(2_000));
        assertThat(diff.length()).isLessThanOrEqualTo(VersionDiff.MAX_DIFF_CHARS + 30);
        assertThat(diff).startsWith("--- /dev/null\n+++ b/wide.txt").endsWith("... diff truncated ...");
    }
}
