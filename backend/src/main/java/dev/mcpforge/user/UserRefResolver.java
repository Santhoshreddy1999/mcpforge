package dev.mcpforge.user;

import java.util.Collection;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/** Batch-loads {@link UserRef}s for list responses to avoid one query per row. */
@Component
public class UserRefResolver {

    private final UserRepository users;

    public UserRefResolver(UserRepository users) {
        this.users = users;
    }

    @Transactional(readOnly = true)
    public Map<UUID, UserRef> resolve(Collection<UUID> ids) {
        Map<UUID, UserRef> refs = new HashMap<>();
        var wanted = ids.stream().filter(Objects::nonNull).distinct().toList();
        if (!wanted.isEmpty()) {
            users.findAllById(wanted).forEach(u -> refs.put(u.getId(), UserRef.of(u)));
        }
        return refs;
    }

    @Transactional(readOnly = true)
    public UserRef resolve(UUID id) {
        return id == null ? null : users.findById(id).map(UserRef::of).orElse(null);
    }
}
