package dev.mcpforge.manifest;

import com.fasterxml.jackson.databind.JsonNode;
import dev.mcpforge.client.GeneratorClient;
import dev.mcpforge.client.ServiceErrorException;
import dev.mcpforge.client.ServiceUnavailableException;
import dev.mcpforge.manifest.EnvContract.EnvVar;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * The environment variables a manifest's generated server reads. Asks the generator
 * ({@code POST /v1/env}, authoritative) and falls back to {@link EnvContract} when it is down.
 */
@Component
public class EnvCatalog {

    private static final Logger log = LoggerFactory.getLogger(EnvCatalog.class);

    private final GeneratorClient generator;

    public EnvCatalog(GeneratorClient generator) {
        this.generator = generator;
    }

    public List<EnvVar> variables(JsonNode manifest) {
        try {
            List<EnvVar> vars = EnvContract.fromGenerator(generator.env(manifest));
            if (!vars.isEmpty()) {
                return vars;
            }
        } catch (ServiceUnavailableException | ServiceErrorException e) {
            log.debug("Generator /v1/env unavailable, using the built-in env contract: {}", e.getMessage());
        }
        return EnvContract.all(manifest);
    }
}
