# Team handbook (Markdown files)

An MCP server for a folder of Markdown notes: the on-call handbook of Beacon, a fictional uptime
monitoring service, with runbooks, postmortems, architecture decision records and a daily on-call
log. An assistant can find the right runbook during an incident, draft postmortems from the log,
and prepare shift handovers. Point it at your own docs folder, Obsidian vault or git checkout
instead.

## Tools

| Tool | What it does | Access |
| --- | --- | --- |
| `list_notes` | Files and folders in the handbook or one folder, with size and last change | read |
| `read_note` | The full text of one note | read |
| `search_notes` | Notes whose name or text contains the query, or whose name matches a wildcard such as `2026-11-*` | read |
| `create_note` | A new note with front matter; never overwrites an existing note | write, needs approval |
| `update_note` | Replaces the text of an existing note; never creates one | write, needs approval |
| `log_oncall_event` | Appends a timestamped line to today's on-call log | write, needs approval |
| `delete_note` | Deletes one note | destructive, needs approval |

**Resources:** `handbook://index` (top-level listing), `handbook://oncall/today` (today's log) and
`handbook://guide` (where notes go and which sections they have).

**Prompts:** `write_runbook`, `write_postmortem` and `shift_handover`. The write prompts show a
draft and only save it after you confirm.

## What it demonstrates

- **A sandboxed folder.** Every path is resolved inside `HANDBOOK_ROOT`. Absolute paths, `..`,
  symlinks that lead outside, hidden files such as `.env` or `.git`, and file types other than
  `.md`, `.markdown` and `.txt` are refused, and notes are capped at 256 KiB. The input patterns
  reject the same paths early with a clear message.
- **Write modes.** `create_note` uses `writeMode: create`, so it fails instead of replacing a note
  that already exists. `update_note` uses `writeMode: replace`, so a mistyped path fails instead
  of creating a stray file. `log_oncall_event` appends and creates the day's log when needed.
- **Built-in values.** `{$today}` names the log file, `{$time}` stamps each entry and
  `{$principal}` records who wrote it. `create_note` fills in the front matter the same way.
- **Optional segments.** `{?tags: [{tags}]...}` adds the tags line only when tags are given, and
  `{? [{service}]}` adds the service to a log entry only when it is known.
- **A static resource.** `handbook://guide` serves the writing conventions without touching the
  folder.
- **Sample data.** `devFixtures.files` is a small handbook that generated projects get in
  `fixtures/handbook`, so the server and its tests work right away.

## Try it

In MCPForge, choose **New project** and pick **Team handbook (Markdown files)**. You can also
generate the server with the CLI:

```bash
mcpforge-gen generate templates/filesystem-notes/manifest.yaml -o ./team-handbook
cd team-handbook
cp .env.example .env            # HANDBOOK_ROOT=./fixtures/handbook, the sample handbook
uv sync && uv run pytest        # the tests run against a temporary copy of the sample
uv run team-handbook            # stdio; set MCP_TRANSPORT=streamable-http for HTTP
```

## Use your own folder

Set `HANDBOOK_ROOT` to the folder's absolute path, for example
`HANDBOOK_ROOT=/home/me/notes`. In MCPForge, set it on the project's **Environment** tab.

- **Different folders or file types.** Change `allowedExtensions` on the integration, and the
  `folder` enum of `create_note` and the tool descriptions to match your structure. MCPForge
  regenerates the server and its tests.
- **Docker Compose.** The generated `docker-compose.yml` keeps notes in the named volume
  `handbook-data`. To serve an existing folder, replace it with a bind mount such as
  `/home/me/notes:/data/handbook`.
- **Kubernetes.** The manifests mount a PersistentVolumeClaim at `/data/handbook`. Fill it from
  your notes repository, for example with an init container that runs `git clone`.
- **Read-only.** For a folder that must never change, set `readOnly: true` on the integration and
  leave the write tools pending. The server then refuses writes even if a tool is enabled later.

## Enabling the write tools

The project's **MCP Builder** overview shows how many tools are waiting for approval. Its
**Review** link opens the Tools tab filtered to those tools. An admin reviews each one and approves
it, and the approver and time are recorded in the manifest. Then generate a new version.

Approved write tools also check scopes. `create_note`, `update_note` and `log_oncall_event` need
`handbook:write`, and `delete_note` needs `handbook:delete`. Over HTTP, give each client only the
scopes it should have in `MCP_API_KEYS`:

```bash
# reader: read tools only (empty scope list), editor: can write but not delete
MCP_API_KEYS="<reader key>=;<editor key>=handbook:write"
```

A key listed without `=` gets every scope, including `handbook:delete`. Over stdio,
`MCP_LOCAL_SCOPES` sets the scopes of the local user (default `*`). Set it to `handbook:write` to
keep deletes off.

The write prompts ask before saving. `delete_note` is marked destructive, so clients that honor MCP
tool annotations ask before calling it.
