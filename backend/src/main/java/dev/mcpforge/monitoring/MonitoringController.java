package dev.mcpforge.monitoring;

import dev.mcpforge.common.pagination.PageResponse;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.monitoring.MonitoringDtos.ExecutionLogDto;
import dev.mcpforge.monitoring.MonitoringDtos.MonitoringOverview;
import dev.mcpforge.monitoring.MonitoringDtos.ProjectMonitoring;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE)
@Tag(name = "Monitoring")
public class MonitoringController {

    private final MonitoringService monitoring;

    public MonitoringController(MonitoringService monitoring) {
        this.monitoring = monitoring;
    }

    @GetMapping("/monitoring/overview")
    public MonitoringOverview overview(@RequestParam(required = false) UUID organizationId,
                                       @RequestParam(required = false) String range) {
        return monitoring.overview(organizationId, range);
    }

    @GetMapping("/projects/{projectId}/monitoring")
    public ProjectMonitoring project(@PathVariable UUID projectId, @RequestParam(required = false) String range) {
        return monitoring.project(projectId, range);
    }

    @GetMapping("/projects/{projectId}/executions")
    public PageResponse<ExecutionLogDto> executions(@PathVariable UUID projectId,
                                                    @RequestParam(required = false) String status,
                                                    @RequestParam(required = false) String target,
                                                    @RequestParam(required = false) String source,
                                                    @RequestParam(required = false) Integer page,
                                                    @RequestParam(required = false) Integer size) {
        return monitoring.executions(projectId, status, target, source, page, size);
    }
}
