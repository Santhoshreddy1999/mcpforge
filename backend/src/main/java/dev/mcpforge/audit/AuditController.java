package dev.mcpforge.audit;

import dev.mcpforge.audit.AuditQueries.AuditEventDto;
import dev.mcpforge.common.pagination.PageResponse;
import dev.mcpforge.common.web.ApiPaths;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/audit-logs")
@Tag(name = "Audit")
public class AuditController {

    private final AuditLogService auditLogs;

    public AuditController(AuditLogService auditLogs) {
        this.auditLogs = auditLogs;
    }

    @GetMapping
    public PageResponse<AuditEventDto> list(@RequestParam(required = false) UUID organizationId,
                                            @RequestParam(required = false) UUID projectId,
                                            @RequestParam(required = false) String action,
                                            @RequestParam(required = false) UUID actorId,
                                            @RequestParam(required = false) Integer page,
                                            @RequestParam(required = false) Integer size) {
        return auditLogs.list(organizationId, projectId, action, actorId, page, size);
    }
}
