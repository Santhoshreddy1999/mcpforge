.DEFAULT_GOAL := help

COMPOSE       ?= docker compose
COMPOSE_FILE  ?= docker-compose.yml
GEN_VENV      ?= generator/.venv/bin
MVN           ?= backend/mvnw

.PHONY: help install install-generator install-frontend \
        gen-validate gen-generate gen-serve gen-test \
        backend backend-seed backend-test backend-verify \
        frontend frontend-build frontend-test frontend-e2e \
        up down logs test

help: ## Show this help
	@grep -E '^[a-zA-Z0-9_.-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2}'

# --- Install -----------------------------------------------------------------------

install: install-generator install-frontend ## Install all local dev dependencies
	@[ -d backend ] && (cd backend && chmod +x mvnw && ./mvnw -q -DskipTests package) || true

install-generator: ## Install generator (Python venv + uv)
	cd generator && pip install -q uv && uv sync --group dev

install-frontend: ## Install frontend (npm)
	cd frontend && npm ci --no-audit --no-fund

# --- Generator CLI ------------------------------------------------------------------

gen-validate: ## Validate a manifest (MANIFEST=path)
	$(GEN_VENV)/mcpforge-gen validate $(MANIFEST)

gen-generate: ## Generate a server (MANIFEST=path OUT=dir)
	$(GEN_VENV)/mcpforge-gen generate $(MANIFEST) -o $(OUT)

gen-serve: ## Start the generator HTTP API on :8091
	cd generator && $(GEN_VENV)/mcpforge-gen serve

gen-test: ## Lint + test the generator
	cd generator && uv run ruff check . && uv run pytest

# --- Backend ------------------------------------------------------------------------

backend: ## Start the backend (Spring Boot) on :8090
	cd backend && MCPFORGE_DEMO_SEED=true ./mvnw spring-boot:run

backend-seed: ## Start with demo seed data
	cd backend && MCPFORGE_DEMO_SEED=true ./mvnw spring-boot:run

backend-test: ## Run backend unit tests
	cd backend && ./mvnw -q test

backend-verify: ## Run backend tests + build
	cd backend && ./mvnw -q verify

# --- Frontend -----------------------------------------------------------------------

frontend: ## Start frontend dev server on :4310
	cd frontend && npm start

frontend-build: ## Production build
	cd frontend && npm run build

frontend-test: ## Unit tests (Karma)
	cd frontend && npm test

frontend-e2e: ## End-to-end tests (Playwright)
	cd frontend && npx playwright test

# --- Docker Compose -----------------------------------------------------------------

up: ## Start full stack (Compose)
	$(COMPOSE) -f $(COMPOSE_FILE) up -d --build

down: ## Stop and remove Compose services
	$(COMPOSE) -f $(COMPOSE_FILE) down

logs: ## Tail all Compose service logs
	$(COMPOSE) -f $(COMPOSE_FILE) logs -f

# --- Aggregate test -----------------------------------------------------------------

test: gen-test backend-test frontend-test ## Run all component tests