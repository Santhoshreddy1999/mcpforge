package dev.mcpforge.common.validation;

import java.text.Normalizer;
import java.util.Locale;
import java.util.function.Predicate;

/** Slug derivation for organizations and projects ({@code ^[a-z][a-z0-9-]{0,61}[a-z0-9]$}). */
public final class Slugs {

    public static final int MAX_LENGTH = 63;

    private Slugs() {
    }

    public static String slugify(String value, String fallback) {
        String ascii = Normalizer.normalize(value == null ? "" : value, Normalizer.Form.NFKD)
                .replaceAll("\\p{M}+", "");
        String slug = ascii.toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", "-")
                .replaceAll("^-+|-+$", "");
        if (slug.isEmpty()) {
            slug = fallback;
        }
        if (!Character.isLetter(slug.charAt(0))) {
            slug = fallback + "-" + slug;
        }
        if (slug.length() > MAX_LENGTH) {
            slug = slug.substring(0, MAX_LENGTH).replaceAll("-+$", "");
        }
        if (slug.length() < 2) {
            slug = fallback;
        }
        return slug;
    }

    /** Appends -2, -3, ... (truncating the base as needed) until {@code taken} rejects the candidate. */
    public static String unique(String base, Predicate<String> taken) {
        if (!taken.test(base)) {
            return base;
        }
        for (int i = 2; i < 10_000; i++) {
            String suffix = "-" + i;
            String head = base.length() + suffix.length() > MAX_LENGTH
                    ? base.substring(0, MAX_LENGTH - suffix.length()).replaceAll("-+$", "")
                    : base;
            String candidate = head + suffix;
            if (!taken.test(candidate)) {
                return candidate;
            }
        }
        throw new IllegalStateException("Could not find a free slug for " + base);
    }

    public static boolean isValid(String slug) {
        return slug != null && Patterns.SLUG_PATTERN.matcher(slug).matches();
    }
}
