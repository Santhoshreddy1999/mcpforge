# PostgreSQL inventory

An MCP server for a stock-keeping database: products, warehouses, stock levels per warehouse and
an append-only ledger of stock movements. Assistants can answer "what is running low in Munich?",
explain where stock went, and — once you approve the write tools — book goods in and out.

## Tools

| Tool | Kind | What it does |
| --- | --- | --- |
| `search_products` | read | Name or SKU fragment and category search, with total stock per product. |
| `get_product` | read | One product with its quantity in each warehouse. |
| `list_low_stock` | read | Products at or below their reorder level, optionally for one warehouse. |
| `stock_by_warehouse` | read | Units, distinct products and stock value per warehouse. |
| `movement_history` | read | The movement ledger of one product, filtered by warehouse and dates. |
| `record_stock_movement` | write | Books a receipt, shipment, return or adjustment and updates the stock level in one statement. |
| `set_reorder_level` | write | Changes the reorder level of a product. |

Resources: `inventory://warehouses`, `inventory://categories` and the template
`inventory://products/{sku}`. Prompts: `restock_plan` and `investigate_stock_discrepancy`.

The two write tools start as **pending approval** and are left out of generated servers until
someone approves them in the Tool Registry.

## Data model

```
warehouses(id, code, name, city)
products(id, sku, name, category, unit_price, reorder_level, active, created_at, updated_at)
stock_levels(product_id, warehouse_id, quantity >= 0, updated_at)        -- one row per product and warehouse
stock_movements(id, product_id, warehouse_id, quantity <> 0, reason, reference, created_at)
```

`record_stock_movement` inserts the movement and upserts the stock level in a single statement, so
a shipment that would take stock below zero fails on the `stock_levels_quantity_check` constraint
and nothing is written. The error returned to the assistant names that constraint.

## Try it

The generated project ships `docker-compose.dev.yml`, which starts PostgreSQL seeded with eleven
products in three warehouses and six weeks of movements:

```bash
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d inventory-db
uv run inventory-postgres            # stdio; or MCP_TRANSPORT=streamable-http
```

## Use your own database

1. Set `INVENTORY_DB_DSN` to a connection string for a database user that can read these tables
   (and write `stock_levels` / `stock_movements` if you enable the write tools).
2. Adapt the statements in the Visual Tool Builder. Statements use named `:parameters`, which the
   server binds as query parameters; values are never interpolated into SQL.
3. Regenerate. Hand edits in the generated project are detected and not overwritten silently.

Every statement runs with a 10 second timeout, and read tools run in read-only transactions.
