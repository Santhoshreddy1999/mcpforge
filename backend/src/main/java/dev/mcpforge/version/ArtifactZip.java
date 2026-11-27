package dev.mcpforge.version;

import dev.mcpforge.common.errors.ApiException;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.attribute.FileTime;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * Deterministic zip archives of generated projects (sorted entries, fixed timestamps, files at
 * the archive root as produced by the generator) and bounded reading of stored archives.
 */
public final class ArtifactZip {

    public record Entry(String path, String content) {
    }

    /** Same epoch as the generator so identical file sets produce identical archives. */
    private static final FileTime EPOCH = FileTime.from(Instant.parse("2024-01-01T00:00:00Z"));
    static final int MAX_ENTRIES = 5_000;
    static final long MAX_TOTAL_BYTES = 64L * 1024 * 1024;

    private ArtifactZip() {
    }

    public static byte[] build(List<Entry> files) {
        List<Entry> sorted = new ArrayList<>(files);
        sorted.sort(Comparator.comparing(Entry::path));
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(buffer, StandardCharsets.UTF_8)) {
            String previous = null;
            for (Entry file : sorted) {
                String path = normalize(file.path());
                if (path.equals(previous)) {
                    throw new IllegalArgumentException("Duplicate file in archive: " + path);
                }
                previous = path;
                ZipEntry entry = new ZipEntry(path);
                entry.setLastModifiedTime(EPOCH);
                entry.setCreationTime(EPOCH);
                entry.setLastAccessTime(EPOCH);
                zip.putNextEntry(entry);
                zip.write(file.content().getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        } catch (IOException e) {
            throw new UncheckedIOException("Could not build zip archive", e);
        }
        return buffer.toByteArray();
    }

    /** All files of an archive (UTF-8 text) in archive order, bounded against zip bombs. */
    public static Map<String, String> read(byte[] archive) {
        Map<String, String> files = new LinkedHashMap<>();
        long total = 0;
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(archive), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            byte[] chunk = new byte[8192];
            while ((entry = zip.getNextEntry()) != null) {
                if (entry.isDirectory()) {
                    continue;
                }
                if (files.size() >= MAX_ENTRIES) {
                    throw ApiException.unprocessable("artifact_invalid", "Archive has too many entries");
                }
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                int read;
                while ((read = zip.read(chunk)) > 0) {
                    total += read;
                    if (total > MAX_TOTAL_BYTES) {
                        throw ApiException.unprocessable("artifact_invalid", "Archive expands beyond the size limit");
                    }
                    out.write(chunk, 0, read);
                }
                files.put(normalize(entry.getName()), out.toString(StandardCharsets.UTF_8));
            }
        } catch (IOException e) {
            throw ApiException.unprocessable("artifact_invalid", "Stored archive could not be read");
        }
        return files;
    }

    /** Adds or replaces files below {@code prefix} (e.g. {@code deploy/}) in an archive. */
    public static byte[] overlay(byte[] archive, List<Entry> extra, String prefix) {
        Map<String, String> files = new LinkedHashMap<>(read(archive));
        for (Entry file : extra) {
            files.put(normalize(prefix + file.path()), file.content());
        }
        return build(files.entrySet().stream().map(e -> new Entry(e.getKey(), e.getValue())).toList());
    }

    /** Rejects absolute paths and parent traversal; converts backslashes. */
    static String normalize(String path) {
        if (path == null) {
            throw new IllegalArgumentException("File path is missing");
        }
        String p = path.replace('\\', '/');
        while (p.startsWith("./")) {
            p = p.substring(2);
        }
        if (p.isEmpty() || p.startsWith("/") || p.contains("\0")) {
            throw new IllegalArgumentException("Invalid file path: " + path);
        }
        for (String segment : p.split("/")) {
            if (segment.equals("..")) {
                throw new IllegalArgumentException("Invalid file path: " + path);
            }
        }
        return p;
    }
}
