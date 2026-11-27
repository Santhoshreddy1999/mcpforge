package dev.mcpforge.config;

import dev.mcpforge.apikey.ApiKeyAuthenticator;
import dev.mcpforge.auth.JwtService;
import dev.mcpforge.auth.TokenAuthenticationFilter;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ProblemRenderer;
import dev.mcpforge.common.ratelimit.InMemoryRateLimiter;
import dev.mcpforge.common.ratelimit.RateLimitFilter;
import dev.mcpforge.common.ratelimit.RateLimiter;
import dev.mcpforge.common.ratelimit.RedisRateLimiter;
import dev.mcpforge.common.web.ApiPaths;
import dev.mcpforge.common.web.RequestSizeLimitFilter;
import dev.mcpforge.user.UserRepository;
import java.time.Clock;
import java.util.List;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.security.web.header.writers.ContentSecurityPolicyHeaderWriter;
import org.springframework.security.web.header.writers.DelegatingRequestMatcherHeaderWriter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;
import org.springframework.security.web.header.writers.StaticHeadersWriter;
import org.springframework.security.web.util.matcher.AntPathRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

@Configuration
public class SecurityConfig {

    static final String[] DOC_PATHS = {"/v3/api-docs/**", "/v3/api-docs.yaml", "/swagger-ui/**", "/swagger-ui.html"};

    /** Endpoints reachable without credentials. */
    static RequestMatcher publicEndpoints() {
        return new OrRequestMatcher(
                AntPathRequestMatcher.antMatcher(HttpMethod.POST, ApiPaths.BASE + "/auth/register"),
                AntPathRequestMatcher.antMatcher(HttpMethod.POST, ApiPaths.BASE + "/auth/login"),
                AntPathRequestMatcher.antMatcher(HttpMethod.POST, ApiPaths.BASE + "/auth/refresh"),
                AntPathRequestMatcher.antMatcher(HttpMethod.POST, ApiPaths.BASE + "/auth/logout"),
                AntPathRequestMatcher.antMatcher(HttpMethod.GET, ApiPaths.BASE + "/system/health"),
                AntPathRequestMatcher.antMatcher("/actuator/health/**"),
                AntPathRequestMatcher.antMatcher("/actuator/health"),
                AntPathRequestMatcher.antMatcher("/actuator/info"),
                AntPathRequestMatcher.antMatcher("/actuator/prometheus"),
                AntPathRequestMatcher.antMatcher("/error"));
    }

    @Bean
    PasswordEncoder passwordEncoder(McpforgeProperties properties) {
        return new BCryptPasswordEncoder(properties.security().bcryptStrength());
    }

    @Bean
    RateLimiter rateLimiter(StringRedisTemplate redis, McpforgeProperties properties, Clock clock) {
        return new RedisRateLimiter(redis, new InMemoryRateLimiter(clock), properties.rateLimit().keyPrefix(), clock);
    }

    @Bean
    FilterRegistrationBean<RequestSizeLimitFilter> requestSizeLimitFilter(McpforgeProperties properties,
                                                                         ProblemRenderer renderer) {
        FilterRegistrationBean<RequestSizeLimitFilter> registration = new FilterRegistrationBean<>(
                new RequestSizeLimitFilter(properties.maxRequestSize().toBytes(), renderer));
        registration.setOrder(Ordered.HIGHEST_PRECEDENCE + 20);
        registration.addUrlPatterns("/*");
        return registration;
    }

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, JwtService jwt, ApiKeyAuthenticator apiKeys,
                                            UserRepository users, ProblemRenderer renderer, RateLimiter rateLimiter,
                                            McpforgeProperties properties) throws Exception {
        RequestMatcher publicEndpoints = publicEndpoints();
        TokenAuthenticationFilter tokenFilter = new TokenAuthenticationFilter(jwt, apiKeys, users, renderer,
                publicEndpoints);
        RateLimitFilter rateLimitFilter = new RateLimitFilter(rateLimiter, properties.rateLimit(), renderer);

        http.csrf(AbstractHttpConfigurer::disable)
                .cors(c -> c.configurationSource(corsConfigurationSource(properties)))
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .headers(h -> h
                        .frameOptions(f -> f.deny())
                        .contentTypeOptions(c -> { })
                        .referrerPolicy(r -> r.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.NO_REFERRER))
                        .httpStrictTransportSecurity(hsts -> hsts.includeSubDomains(true).maxAgeInSeconds(31_536_000))
                        .addHeaderWriter(new DelegatingRequestMatcherHeaderWriter(
                                AntPathRequestMatcher.antMatcher(ApiPaths.BASE + "/**"),
                                new ContentSecurityPolicyHeaderWriter("default-src 'none'; frame-ancestors 'none'")))
                        .addHeaderWriter(new StaticHeadersWriter("Permissions-Policy",
                                "camera=(), microphone=(), geolocation=(), payment=()"))
                        .addHeaderWriter(new StaticHeadersWriter("Cross-Origin-Opener-Policy", "same-origin")))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll()
                        .requestMatchers(publicEndpoints).permitAll()
                        .requestMatchers(DOC_PATHS).permitAll()
                        .requestMatchers(ApiPaths.BASE + "/**").authenticated()
                        .anyRequest().denyAll())
                .exceptionHandling(e -> e
                        .authenticationEntryPoint((request, response, ex) -> renderer.write(request, response,
                                ApiException.unauthorized("Authentication required")
                                        .withHeader("WWW-Authenticate", "Bearer")))
                        .accessDeniedHandler((request, response, ex) -> renderer.write(request, response,
                                ApiException.forbidden("Access denied"))))
                .addFilterBefore(tokenFilter, AnonymousAuthenticationFilter.class)
                .addFilterAfter(rateLimitFilter, TokenAuthenticationFilter.class);
        return http.build();
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(McpforgeProperties properties) {
        CorsConfiguration config = new CorsConfiguration();
        List<String> origins = properties.corsOrigins() == null ? List.of() : properties.corsOrigins().stream()
                .map(String::trim).filter(s -> !s.isEmpty()).toList();
        config.setAllowedOrigins(origins);
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        config.setAllowedHeaders(List.of("Authorization", "Content-Type", "X-API-Key", "Accept", "X-Requested-With"));
        config.setExposedHeaders(List.of("Retry-After", "Content-Disposition", "X-RateLimit-Limit",
                "X-RateLimit-Remaining", "Location"));
        config.setAllowCredentials(false);
        config.setMaxAge(3600L);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);
        return source;
    }
}
