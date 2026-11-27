# GitHub assistant

Gives an assistant read access to GitHub (repositories, code, issues, pull requests, commits,
releases and Actions runs), plus issue, label and review write tools that stay off until someone
approves them. Ask it "what changed in this repo last week?", "which open bugs have no owner?" or
"review pull request 128".

It works without a token for public repositories. GitHub allows 60 anonymous requests per hour,
which is enough to try it out.

## Tools

| Tool | What it does |
| --- | --- |
| `search_repositories` | Find repositories by keywords, owner, language or topic. |
| `get_repository` | Description, default branch, language, topics, license, stars and last push. |
| `list_directory` | Files and folders at a path (or the root) on any branch, tag or commit. |
| `get_file_contents` | The raw text of a file on any branch, tag or commit. |
| `search_code` | Files in a repository that contain some terms (needs `GITHUB_TOKEN`). |
| `search_issues` | Issues or pull requests by state, label, author, assignee and keywords. |
| `get_issue` | An issue or pull request with body, labels, assignees and milestone. |
| `list_issue_comments` | The discussion on an issue or pull request. |
| `list_pull_requests` | Pull requests by state and target branch. |
| `get_pull_request` | Merge state, reviewers, head commit, and how many files and lines changed. |
| `list_pull_request_files` | Changed files with their unified diff patches. |
| `list_commits` | Commits on a branch, filtered by path, author or time range. |
| `list_releases` | Releases with their notes. |
| `list_workflow_runs` | GitHub Actions runs by branch, status or event, with their conclusion. |
| `list_labels` | The labels a repository uses, for triage. |
| `create_issue` | Write, off until approved: open an issue with labels and assignees. |
| `update_issue` | Write, off until approved: edit, close or reopen an issue. |
| `add_issue_comment` | Write, off until approved: comment on an issue or pull request. |
| `add_labels` | Write, off until approved: add labels to an issue or pull request. |
| `create_pull_request_review` | Write, off until approved: comment on, approve or request changes on a pull request. |

Resources: `github://repos/{owner}/{repo}/readme` (a repository's README as Markdown) and
`github://rate-limit` (remaining requests). Prompts: `triage_issues`, `review_pull_request` and
`activity_report`.

## What it demonstrates

- **Optional credentials.** The integration uses `bearer` auth marked `optional`, so the token is
  sent only when `GITHUB_TOKEN` is set. Public data works without one, and with one the server can
  reach private repositories and use code search, with 5,000 requests per hour.
- **Optional segments in search queries.** GitHub search takes one `q` string. The
  `search_issues` template is
  `repo:{owner}/{repo} is:{kind}{? state:{state}}{? label:"{label}"}{? {query}}`, and each
  `{? ...}` part is left out when its argument is missing or empty, so leaving out a filter never
  sends a broken qualifier like `label:""`. `list_directory` uses the same syntax for its path:
  `/repos/{owner}/{repo}/contents{?/{path}}` lists the root when no path is given.
- **Input validation before any request.** Owners, repository names, paths, branches and
  timestamps are checked against patterns. Values that could add search qualifiers (a `"` in a
  label) or climb directories (`..` in a path) are rejected. The REST adapter also refuses any path
  parameter that is `.` or `..`.
- **Media types per tool.** The integration sends `Accept: application/vnd.github+json` and pins
  `X-GitHub-Api-Version`. `get_file_contents` and the README resource override `Accept` with
  GitHub's raw media type, so they return text instead of base64.
- **Errors that say what to do.** `errorMessages` turn GitHub's bare `Not Found` into a hint about
  private repositories and tokens, and the write tools explain missing write access. For other
  statuses, GitHub's own message is passed on, for example
  `GitHub API returned HTTP 403: API rate limit exceeded for …`.
- **Approval-gated writes.** All five write tools are declared `operation: write` with
  `approval: pending`, so generated servers do not register them until a reviewer approves each one.
  They also require the `github:write` scope when the server runs with authentication.
- **YAML anchors.** Shared input schemas (`*owner`, `*repo`, `*limit`) and error messages
  (`*errors`) are written once and reused.

## Try it

In MCPForge, choose **New project** and pick **GitHub assistant**. You can also generate the server
with the CLI:

```bash
mcpforge-gen generate templates/github/manifest.yaml -o ./github-assistant
cd github-assistant
uv sync && uv run pytest        # the generated test-suite uses recorded responses
uv run github-assistant         # stdio; set MCP_TRANSPORT=streamable-http for HTTP
```

In the Playground, try `get_repository` with `modelcontextprotocol` / `python-sdk`, then
`search_issues` with `kind: pr` and `query: is:merged`.

## Configure a token

Create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens)
limited to the repositories the assistant should see:

| Use | Repository permissions |
| --- | --- |
| Read tools on private repositories | Contents, Issues, Pull requests, Actions, Metadata: read |
| `create_issue`, `update_issue`, `add_issue_comment`, `add_labels` | Issues: read and write |
| `create_pull_request_review` | Pull requests: read and write |

In MCPForge, add it as `GITHUB_TOKEN` on the project's **Environment** tab. Values are encrypted
and never shown again. For a server you run yourself, put it in the generated `.env` file or in a
Kubernetes secret. Never put it in the manifest. For GitHub Enterprise Server, also set
`GITHUB_BASE_URL=https://<your-host>/api/v3`.

## Enabling the write tools

The project's **MCP Builder** overview shows how many tools are waiting for approval. Its
**Review** link opens the Tools tab filtered to those tools. An admin reviews each one and approves
it, and the approver and time are recorded in the manifest. Generate a new version, then give the
server a token with write access.

Approval is a deliberate step because these tools act on GitHub as the token's owner. Even after
approval, `review_pull_request` and `triage_issues` tell the model to ask before submitting
anything.
