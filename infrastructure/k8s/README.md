# MCPForge Kubernetes manifests (dev-oriented)

Apply with `kubectl apply -f infrastructure/k8s/`.

## Secrets

Do **not** commit credentials. Create the `mcpforge-secrets` Secret before starting the app
Deployments (see `secrets.example.yaml`). Values mirror `.env.example` at the repo root.

## Services

| Service   | Port | Notes |
|-----------|------|-------|
| backend   | 8090 | Management API |
| generator | 8091 | Internal codegen service |
| runtime   | 8092 | Sandbox supervisor |
| frontend  | 8080 | Angular static + API proxy |
| postgres  | 5432 | ClusterIP only |
| redis     | 6379 | ClusterIP only |