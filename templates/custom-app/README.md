# Custom app (Python code)

An MCP server built entirely with Python code handlers — no external databases or APIs required.
It provides a safe math evaluator, unit converter, text analyzer, URL extractor and password
generator. This template shows how to implement custom business logic in MCPForge using the
`CodeHandler` pattern.

## Tools

| Tool | What it does |
| --- | --- |
| `evaluate` | Safely evaluate math expressions (arithmetic, `sqrt`, `sin`, `cos`, `log`, `pi`, etc.) using AST parsing. |
| `convert_units` | Convert between length, weight, temperature and volume units. |
| `word_count` | Count words, characters, sentences, lines and paragraphs. |
| `extract_urls` | Find and deduplicate URLs in text with occurrence counts. |
| `generate_password` | Generate cryptographically random passwords with configurable character classes. |

Resources: `toolkit://functions` (what each tool does) and `toolkit://supported-units` (units for
the converter). Prompts: `calculate` and `analyze_text`.

All tools are read-only pure functions — no write approval needed, no external services required.

## What it demonstrates

- **CodeHandler pattern.** Every tool uses `handler.type: code` with `status: complete` and real
  Python implementations in the `source` field. Generated servers place each handler in its own
  `handlers/` module.
- **Safe expression evaluation.** The `evaluate` tool parses expressions with Python's `ast`
  module and walks the tree with an allowlist of operators and functions — no `eval()`, no
  imports, no side effects.
- **Typed I/O schemas.** Each tool declares its input and output schemas, so MCPForge validates
  arguments before the handler runs and trims the result to the declared shape.
- **No integrations.** The server has no `integrations` section — it is self-contained. This is
  the simplest way to add custom logic to an MCP server.

## Try it

No database or external service is needed:

```bash
mcpforge-gen generate templates/custom-app/manifest.yaml -o ./toolkit
cd toolkit
uv sync && uv run pytest
uv run toolkit                     # stdio; set MCP_TRANSPORT=streamable-http for HTTP
```

## Extending it

Add more tools by writing a new entry in `tools:` with `handler.type: code` and
`language: python`. The `source` must define `async def handler(args, ctx)` where `args` is a
dict of validated arguments and `ctx` is a `HandlerContext` with access to adapters, logging and
other tools via `ctx.call_tool(name, args)`. Set `status: complete` when the implementation is
ready, or `scaffold` to generate a placeholder.
