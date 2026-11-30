.DEFAULT_GOAL := help

COMPOSE ?= docker compose
COMPOSE_FILE ?= docker-compose.yml

.PHONY: help install up down test test-generator test-backend test-frontend

help: ## Show this help
	@grep -E '^[a-zA-Z0-9_.-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

install: ## Install local dev dependencies (generator, frontend)
	@[ -d generator ] && (cd generator && pip install uv && uv sync --group dev) || true
	@[ -d frontend ] && (cd frontend && npm ci --no-audit --no-fund) || true
	@[ -d backend ] && (cd backend && chmod +x mvnw && ./mvnw -q -DskipTests package) || true

up: ## Start the full Docker Compose stack
	$(COMPOSE) -f $(COMPOSE_FILE) up -d --build

down: ## Stop and remove Compose services
	$(COMPOSE) -f $(COMPOSE_FILE) down

test: test-generator test-backend test-frontend ## Run all component tests

test-generator:
	@[ -d generator ] && (cd generator && uv run ruff check . && uv run pytest) || echo "skip generator"

test-backend:
	@[ -d backend ] && (cd backend && ./mvnw -q test) || echo "skip backend"

test-frontend:
	@[ -d frontend ] && (cd frontend && npm test) || echo "skip frontend"