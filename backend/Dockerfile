# MCPForge management backend.
#   docker build -t mcpforge-backend backend/
#   docker run -p 8090:8090 -e MCPFORGE_DB_URL=... -e MCPFORGE_JWT_SECRET=... -e MCPFORGE_ENCRYPTION_KEY=... mcpforge-backend
# The image runs the prod profile: MCPFORGE_JWT_SECRET and MCPFORGE_ENCRYPTION_KEY are mandatory.

FROM eclipse-temurin:21-jdk AS build
WORKDIR /workspace

COPY .mvn/ .mvn/
COPY mvnw pom.xml ./
RUN ./mvnw -B -q dependency:go-offline

COPY src/ src/
# Tests need PostgreSQL and Redis; run them with ./mvnw verify outside the image build.
RUN ./mvnw -B -q -DskipTests package \
    && java -Djarmode=tools -jar target/mcpforge-backend-*.jar extract --layers --launcher --destination extracted

FROM eclipse-temurin:21-jre

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 mcpforge \
    && useradd --system --uid 10001 --gid mcpforge --home-dir /app --no-create-home --shell /usr/sbin/nologin mcpforge

WORKDIR /app
# Layers ordered from least to most frequently changing; files stay root-owned and read-only for the app user.
COPY --from=build /workspace/extracted/dependencies/ ./
COPY --from=build /workspace/extracted/spring-boot-loader/ ./
COPY --from=build /workspace/extracted/snapshot-dependencies/ ./
COPY --from=build /workspace/extracted/application/ ./

ENV SPRING_PROFILES_ACTIVE=prod \
    JAVA_TOOL_OPTIONS="-XX:+UseContainerSupport -XX:MaxRAMPercentage=75.0 -XX:InitialRAMPercentage=25.0 -XX:+ExitOnOutOfMemoryError -XX:+UseG1GC -Djava.security.egd=file:/dev/urandom -Dfile.encoding=UTF-8"

USER 10001:10001
EXPOSE 8090

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD curl -fsS -o /dev/null http://127.0.0.1:8090/actuator/health || exit 1

ENTRYPOINT ["java", "org.springframework.boot.loader.launch.JarLauncher"]
