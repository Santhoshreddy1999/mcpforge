# Build context: this directory (frontend/). The manifest JSON Schema is vendored in
# src/app/shared/schema, so the monorepo's shared/ folder is not needed here.

ARG NODE_IMAGE=node:22-alpine
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.29-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV CI=true NG_CLI_ANALYTICS=false
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM ${NGINX_IMAGE}
# Where /api/ is proxied to; rendered into the nginx config when the container starts.
ENV BACKEND_URL=http://backend:8090 \
    NGINX_ENVSUBST_FILTER=BACKEND_URL \
    NGINX_ENTRYPOINT_QUIET_LOGS=1
COPY nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist/mcpforge-frontend/browser /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
