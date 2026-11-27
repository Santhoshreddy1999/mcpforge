# MySQL helpdesk

An MCP server for a customer-support database: customers, agents, tickets and the conversation on
each ticket. Assistants can triage the queue, summarise a ticket's history, report on workload and
draft replies. Once you approve the write tools, they can also open tickets, comment, assign and
resolve.

## Tools

| Tool | Kind | What it does |
| --- | --- | --- |
| `search_tickets` | read | Filter by status (including "unresolved"), priority, assignee, customer or text. |
| `get_ticket` | read | One ticket with customer company and plan, assignee and comment count. |
| `list_ticket_comments` | read | The conversation, with or without internal notes. |
| `find_customers` | read | Customers by name, email or company, with unresolved ticket counts. |
| `ticket_stats` | read | Counts by status and priority and average hours to resolution. |
| `agent_workload` | read | Open, pending and high-priority tickets per active agent. |
| `create_ticket` | write | Opens a ticket for an existing customer and returns its number. |
| `add_comment` | write | Adds a customer-visible reply or an internal note. |
| `update_ticket_status` | write | Moves a ticket between open, pending, resolved and closed. |
| `assign_ticket` | write | Assigns a ticket to an active agent. |

Resources: `helpdesk://agents` and the template `helpdesk://tickets/{ticket_id}` (ticket plus the
customer-visible conversation as JSON). Prompts: `triage_queue` and `draft_reply`, which reads
internal notes for context but never quotes them.

## What it demonstrates

- **Writes without `RETURNING`.** MySQL has no `RETURNING`, so the write tools use mode
  `execute`, which returns `rowcount` and `last_insert_id`. With `requireMatch: true`, a statement
  that matches nothing fails with "No matching record was found." instead of quietly reporting
  `rowcount: 0`. That covers commenting on a ticket that doesn't exist and assigning to an inactive
  agent. Row counts are matched rows, so resolving an already-resolved ticket still succeeds.
- **Lookups by natural keys.** Tools take customer and agent email addresses rather than internal
  ids, using `INSERT … SELECT` and `UPDATE … JOIN`.
- **Optional filters.** `(:status IS NULL OR t.status = :status)` makes every filter optional
  while the statement stays fully parameterized; `LOCATE()` gives literal substring search, so
  `%` and `_` in user input have no special meaning.

## Try it

`docker-compose.dev.yml` in the generated project starts MySQL 8.4 seeded with seven customers,
four agents, twelve tickets and their comments:

```bash
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d helpdesk-db
uv run helpdesk-mysql
```

## Use your own database

Set `HELPDESK_DB_DSN` (`mysql://user:password@host:3306/database`) to a user with `SELECT` on these
tables, plus `INSERT` and `UPDATE` on `tickets` and `ticket_comments` for the write tools. Sessions
run in UTC with a 10 second statement limit, and read tools use read-only transactions.
