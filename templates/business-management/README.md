# Business management

An MCP server for a small accounting database: customers, invoices with line items, and payments.
Assistants can look up customer balances, view invoices, list unpaid receivables, generate an
aging report and — once you approve the write tools — record payments and create invoices.

## Tools

| Tool | Kind | What it does |
| --- | --- | --- |
| `search_customers` | read | Name, email or company search with each customer's outstanding balance. |
| `get_invoice` | read | One invoice with line items, payment history and balance due. |
| `list_unpaid_invoices` | read | Invoices in sent or overdue status, optionally for one customer, oldest due first. |
| `aging_report` | read | Accounts receivable bucketed by days past due (current, 1-30, 31-60, 61-90, 90+). |
| `record_payment` | write | Records a payment and auto-marks the invoice as paid when fully settled. |
| `create_invoice` | write | Creates a draft invoice with line items and computed tax. |

Resources: `accounts://customers` (all customers with balances), the template
`accounts://invoices/{invoice_number}` and `accounts://payment-methods`.
Prompts: `collection_plan` and `monthly_revenue_summary`.

The two write tools start as **pending approval** and are left out of generated servers until
someone approves them in the Tool Registry.

## Data model

```
customers(id, name, email, company, phone, created_at)
invoices(id, customer_id, invoice_number, status, issued_on, due_on, subtotal, tax, total, paid_on)
invoice_lines(id, invoice_id, line_number, description, quantity, unit_price, amount)
payments(id, invoice_id, amount, method, reference, paid_on, created_at)
```

`record_payment` atomically inserts a payment, checks the remaining balance and flips the invoice
status to `paid` when the total is covered. Overpayments are rejected — the amount must not exceed
the remaining balance.

## What it demonstrates

- **Multi-table joins with aggregates.** `search_customers` computes each customer's outstanding
  balance across all unpaid invoices in one query. `aging_report` buckets receivables by days past
  due using `LATERAL` joins.
- **Write tools with approval.** Both write tools need approval before they are registered.
  `record_payment` uses a CTE chain: insert payment, conditionally update invoice status, return
  the result — all in one round trip.
- **Parameterized SQL.** Every user value is bound as a parameter (`:param`); nothing is
  interpolated into the SQL text.
- **Invoice number sequence.** `create_invoice` derives the next `INV-NNNN` from the current
  maximum in a CTE, so it works without a separate sequence object.

## Try it

The generated project ships `docker-compose.dev.yml` with PostgreSQL seeded with five customers,
three invoices and two payments:

```bash
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d accounts-db
uv run business-management
```

## Use your own database

Set `ACCOUNTS_DB_DSN` to a connection string for a user that can read these tables (and write
`invoices`, `invoice_lines` and `payments` if you enable the write tools). Statements use named
`:parameters`, bound as query parameters — values are never interpolated into SQL. Every statement
runs with a 10 second timeout, and read tools use read-only transactions.
