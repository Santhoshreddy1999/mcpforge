# MCPForge runtime supervisor.
#   docker build -f mcp-runtime/Dockerfile -t mcpforge-runtime mcp-runtime
#   docker run -p 8092:8092 -e RUNTIME_INTERNAL_TOKEN=... -v /var/run/docker.sock:/var/run/docker.sock mcpforge-runtime

FROM python:3.12-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

RUN pip install --no-cache-dir hatchling \
    && groupadd --system --gid 10001 mcpforge \
    && useradd --system --uid 10001 --gid mcpforge --home-dir /app --no-create-home --shell /usr/sbin/nologin mcpforge

COPY pyproject.toml README.md* ./
COPY src ./src

RUN pip install --no-cache-dir .

USER 10001:10001
EXPOSE 8092

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -fsS -o /dev/null http://127.0.0.1:8092/healthz || exit 1

CMD ["mcpforge-runtime", "serve", "--host", "0.0.0.0", "--port", "8092"]