# AI agent with memory

An MCP server that combines an LLM (OpenAI-compatible) with Redis-backed session memory.
Assistants can ask questions with contextual awareness, store and retrieve facts per session,
and summarize session histories — demonstrating how stateful AI tools work in MCPForge.

## Tools

| Tool | Kind | Integration | What it does |
| --- | --- | --- | --- |
| `ask` | read | LLM | Ask a question; optionally loads session facts as context. |
| `remember` | write | Redis | Store a fact in session memory (24-hour TTL). |
| `recall` | read | Redis | Retrieve remembered facts for a session. |
| `summarize_session` | read | LLM | Summarize all session facts into a paragraph. |

Resources: `agent://sessions/{session_id}` (session facts as JSON) and `agent://capabilities`
(static description of what the agent can do).
Prompts: `research_topic` and `session_handover`.

## What it demonstrates

- **LLM integration.** The `ask` and `summarize_session` tools use the `llm` handler type with
  an OpenAI-compatible provider. System prompts shape the AI's behavior, and `{{placeholders}}`
  inject user arguments into the prompt template.
- **Redis-backed memory.** Facts are stored as Redis lists (`lpush`, `lrange`) with a 24-hour
  TTL. Each session gets its own key (`mem:<session_id>`), so context is isolated.
- **Multi-integration pattern.** One server uses both an LLM for intelligence and Redis for
  persistence — the same pattern used in production AI agents.
- **Write approval on memory.** The `remember` tool needs approval before it can store facts,
  preventing unreviewed writes to the memory store.

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `BRAIN_API_KEY` | yes | OpenAI API key (or compatible provider key). |
| `MEMORY_URL` | yes | Redis URL, for example `redis://localhost:6379/0`. |
| `BRAIN_BASE_URL` | no | Override for OpenAI-compatible endpoints. |

## Try it

The generated project ships `docker-compose.dev.yml` with Redis seeded with a demo session:

```bash
cp .env.example .env
# Edit .env: set BRAIN_API_KEY to your OpenAI key
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d memory
uv run ai-agent-memory
```

## Adapting it

- **Different LLM provider.** Change `provider` to `anthropic` or `gemini` on the `brain`
  integration, update `model` and set the matching `BRAIN_API_KEY`. Use `BRAIN_BASE_URL` for
  self-hosted or proxy endpoints.
- **Longer memory.** Increase `ttlSeconds` on the `remember` tool or remove it for permanent
  storage. Adjust the `lrange` stop index on `recall` and the resource to retrieve more facts.
- **Structured memory.** Replace the Redis list with a hash (`hset`/`hgetall`) to store
  key-value pairs instead of a flat list of facts.
