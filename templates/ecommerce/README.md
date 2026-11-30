# E-commerce store

An MCP server that combines a PostgreSQL product catalog with Redis shopping carts. Assistants
can search products, manage cart contents in real time, and — once the write tools are approved —
place orders that atomically check stock, decrement inventory and create the order record.

## Tools

| Tool | Kind | Integration | What it does |
| --- | --- | --- | --- |
| `search_products` | read | PostgreSQL | Name or description search with optional category, returning price and stock. |
| `get_product` | read | PostgreSQL | One product by SKU with full description and stock. |
| `cart_get` | read | Redis | All items in a cart (hash at `cart:<session_id>`). |
| `cart_add` | write | Redis | Set an item and quantity in the cart hash; refreshes a 24-hour TTL. |
| `cart_remove` | write | Redis | Remove one item from the cart hash. |
| `place_order` | write | PostgreSQL | Validate stock, decrement inventory and create the order in one statement. |

Resources: `store://categories` (categories with product counts), the template
`store://products/{sku}`. Prompts: `shopping_assistant` and `order_summary`.

## What it demonstrates

- **Multi-integration server.** One server talks to PostgreSQL for durable catalog and order
  data, and to Redis for ephemeral cart state. Each integration has its own environment variable
  (`STORE_DB_DSN`, `CARTS_URL`) and adapter.
- **Redis hash operations.** Carts use `hset`, `hgetall` and `hdel` on keys prefixed with
  `cart:`. The `cart_add` tool sets a 24-hour TTL so abandoned carts expire automatically.
- **Atomic order placement.** `place_order` uses a CTE chain: parse the cart JSON, check that
  every SKU has enough stock, insert the order and line items, decrement stock — all in one
  round trip. If any item is out of stock the entire statement returns no rows.
- **Write approval.** Cart and order mutations start as pending; the read tools work immediately.

## Data model

```
categories(id, name)
products(id, sku, name, description, category_id, price, stock)
orders(id, customer_email, status, total, item_count, created_at)
order_lines(id, order_id, product_id, sku, quantity, unit_price, amount)
Redis: cart:<session_id> → hash of { SKU: quantity }
```

## Try it

The generated project ships `docker-compose.dev.yml` with PostgreSQL (four categories, nine
products) and Redis (one demo cart):

```bash
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d store-db carts
uv run ecommerce-store
```

## Use your own databases

Set `STORE_DB_DSN` to a PostgreSQL connection string and `CARTS_URL` to a Redis URL
(`redis://host:6379/0`). Read tools need `SELECT` on the product tables; write tools also need
`INSERT`/`UPDATE` on `orders`, `order_lines` and `products`. Redis needs read/write access to keys
with the `cart:` prefix.
