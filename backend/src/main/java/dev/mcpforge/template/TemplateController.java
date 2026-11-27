package dev.mcpforge.template;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.common.security.CurrentPrincipal;
import dev.mcpforge.common.web.ApiPaths;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(ApiPaths.BASE + "/templates")
@Tag(name = "Templates")
public class TemplateController {

    private final TemplateService templates;

    public TemplateController(TemplateService templates) {
        this.templates = templates;
    }

    @GetMapping
    public JsonNode list() {
        CurrentPrincipal.require();
        return templates.list();
    }

    @GetMapping("/{templateId}")
    public JsonNode get(@PathVariable String templateId) {
        CurrentPrincipal.require();
        return templates.get(templateId);
    }
}
