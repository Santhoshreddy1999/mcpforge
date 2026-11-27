# MongoDB knowledge base

An MCP server for the help center of Beacon, a fictional uptime-monitoring service. Articles live in
one MongoDB collection with their comments and reader feedback embedded. Assistants can answer
product questions from published articles and audit the content for gaps and outdated pages. Once
you approve the write tools, they can also draft, publish, comment on and archive articles.

## Tools

| Tool | Kind | What it does |
| --- | --- | --- |
| `search_articles` | read | Full-text search with relevance scores (title matches count most). |
| `list_articles` | read | Filter by status, category, tag or author, most recently updated first. |
| `get_article` | read | One article with its Markdown body and feedback counts. |
| `list_comments` | read | Reader comments on an article, oldest first. |
| `category_overview` | read | Articles, views and share of helpful votes per category. |
| `feedback_report` | read | Least helpful articles first, ignoring articles with too few votes. |
| `popular_tags` | read | Tags by number of articles and views. |
| `stale_articles` | read | Published articles not updated for a number of days. |
| `create_article` | write | Saves a new draft; drafts are invisible to customers. |
| `update_article` | write | Partial update: only the fields you pass change. |
| `publish_article` | write | Publishes a draft or archived article. |
| `archive_article` | write | Hides an article without deleting it. |
| `add_comment` | write | Adds a comment to a published article. |
| `record_feedback` | write | Counts a helpful or not-helpful vote. |
| `delete_article` | destructive | Deletes an article, but only once it is archived. |

Resources: `kb://style-guide` (Markdown), `kb://categories` and the template
`kb://articles/{slug}`. Prompts: `answer_from_kb` (answers only from published articles and cites
them), `draft_article` (follows the style guide and checks for duplicates first) and
`content_audit`.

## What it demonstrates

- **Aggregation pipelines with optional stages.** Optional arguments such as `category` disappear
  from `$match` when they are not given, so one pipeline serves every combination of filters.
  `search_articles` combines `$text`, a `$meta: textScore` relevance score and a sort.
- **Built-in values.** Writes record `{$now}` as a real BSON date and `{$principal}` (the
  authenticated caller, or `local` over stdio) in `created_by`, `published_by` and `posted_by`.
  The `content_audit` prompt uses `{{$today}}`.
- **State checks in the filter.** `publish_article` only matches unpublished articles,
  `record_feedback` only published ones and `delete_article` only archived ones. With
  `requireMatch: true`, a write whose filter matches nothing fails with "No matching record was
  found." instead of quietly reporting `matched: 0`.
- **Indexes for development.** `devFixtures.mongoIndexes` creates a unique index on `slug` (so a
  duplicate slug is rejected with a clear message) and a weighted text index for search.
- **Partial updates.** `update_article` lists every editable field in `$set`; fields you don't
  pass are dropped from the update instead of being overwritten with null.

## Try it

`docker-compose.dev.yml` in the generated project starts MongoDB 8 with thirteen articles (one
draft, one archived) and the indexes above:

```bash
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d kb-db-mongo
uv run knowledge-base-mongo
```

## Use your own database

Set `KB_DB_URI` (`mongodb://user:password@host:27017/?authSource=admin`). The server uses the
`knowledge_base` database; change `database` on the `kb_db` integration to use another. Give the
user the `read` role while only the read tools are enabled, and `readWrite` on the database once you
approve write tools.

Your articles need the fields the tools use: `slug`, `title`, `summary`, `body`, `category`,
`tags`, `status` (`draft`, `published` or `archived`), `author.name`, `author.email`,
`published_at`, `updated_at`, `views`, `feedback.helpful`, `feedback.not_helpful` and `comments`.
`search_articles` needs a text index:

```js
db.articles.createIndex(
  { title: "text", summary: "text", body: "text", tags: "text" },
  { weights: { title: 10, tags: 5, summary: 3, body: 1 } }
);
```
