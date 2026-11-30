# MCPForge generator HTTP service.
# Build from repo root so project templates are available:
#   docker build -f generator/Dockerfile -t mcpforge-generator .
#
#   docker run -p 8091:8091 -e GENERATOR_INTERNAL_TOKEN=... mcpforge-generator

FROM python:3.12-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/generator

RUN pip install --no-cache-dir uv

COPY generator/pyproject.toml generator/uv.lock generator/README.md ./
COPY generator/src ./src

RUN uv sync --frozen --no-dev \
    && groupadd --system --gid 10001 mcpforge \
    && useradd --system --uid 10001 --gid mcpforge --home-dir /app --no-create-home --shell /usr/sbin/nologin mcpforge

ENV MCPFORGE_TEMPLATES_DIR=/app/templates \
    PATH="/app/generator/.venv/bin:$PATH"

COPY templates /app/templates
RUN chown -R 10001:10001 /app/templates

USER 10001:10001
WORKDIR /app/generator
EXPOSE 8091

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS -o /dev/null http://127.0.0.1:8091/healthz || exit 1

CMD ["mcpforge-gen", "serve", "--host", "0.0.0.0", "--port", "8091"]