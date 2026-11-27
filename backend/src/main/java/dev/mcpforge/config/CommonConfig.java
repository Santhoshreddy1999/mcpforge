package dev.mcpforge.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.mcpforge.common.net.SsrfGuard;
import dev.mcpforge.common.redaction.Redactor;
import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class CommonConfig {

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    Redactor redactor(ObjectMapper objectMapper) {
        return new Redactor(objectMapper);
    }

    @Bean
    SsrfGuard ssrfGuard(McpforgeProperties properties) {
        return new SsrfGuard(properties.allowPrivateNetworks());
    }
}
