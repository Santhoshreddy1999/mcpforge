package dev.mcpforge.common.pagination;

import dev.mcpforge.common.errors.ApiException;
import java.util.Locale;
import java.util.Map;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;

/** Validated {@code ?page=0&size=20&sort=field,dir} parameters. */
public record PageQuery(int page, int size, Sort sort) {

    public static final int DEFAULT_SIZE = 20;
    public static final int MAX_SIZE = 100;

    public static PageQuery of(Integer page, Integer size) {
        return of(page, size, null, Map.of(), Sort.unsorted());
    }

    /**
     * @param allowedSorts API field name to entity property (or SQL column) name
     */
    public static PageQuery of(Integer page, Integer size, String sort, Map<String, String> allowedSorts,
                               Sort defaultSort) {
        int p = page == null ? 0 : page;
        int s = size == null ? DEFAULT_SIZE : size;
        if (p < 0) {
            throw ApiException.validation("page", "page must be >= 0");
        }
        if (s < 1 || s > MAX_SIZE) {
            throw ApiException.validation("size", "size must be between 1 and " + MAX_SIZE);
        }
        return new PageQuery(p, s, parseSort(sort, allowedSorts, defaultSort));
    }

    private static Sort parseSort(String sort, Map<String, String> allowed, Sort defaultSort) {
        if (sort == null || sort.isBlank()) {
            return defaultSort;
        }
        String[] parts = sort.split(",");
        String field = parts[0].trim();
        String property = allowed.get(field);
        if (property == null) {
            throw ApiException.validation("sort", "Unsupported sort field '" + field + "'; allowed: "
                    + String.join(", ", allowed.keySet()));
        }
        Sort.Direction direction = Sort.Direction.ASC;
        if (parts.length > 1) {
            String dir = parts[1].trim().toLowerCase(Locale.ROOT);
            if (dir.equals("desc")) {
                direction = Sort.Direction.DESC;
            } else if (!dir.equals("asc")) {
                throw ApiException.validation("sort", "Sort direction must be asc or desc");
            }
        }
        return Sort.by(direction, property);
    }

    public Pageable pageable() {
        return PageRequest.of(page, size, sort);
    }

    public long offset() {
        return (long) page * size;
    }
}
