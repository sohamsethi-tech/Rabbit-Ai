# Reusable Brand Setup Prompt & Workflow

This workflow takes any target D2C `BRAND_URL`, an inventory/sales upload file, and optional Shopify store credentials, then **(a)** sets up the base e-commerce site / Shopify export and **(b)** generates the agentic JSON version + MCP configuration.

## 1. CLI Command

```bash
npm run setup:brand -- --url https://blackberrys.com --upload ./sample-data/inventory_sample.xlsx
```

## 2. Copy-Paste Reusable AI Agent Prompt

```text
You are setting up AgentStock for a new D2C brand.

Inputs:
- BRAND_URL: {{BRAND_URL}}
- DB_UPLOAD: {{DB_UPLOAD}}
- SHOPIFY_DOMAIN: {{SHOPIFY_DOMAIN}}

Execute the 7-stage setup pipeline:
1. Run `npm run ingest:brand -- {{BRAND_URL}}` to detect Shopify `/products.json`, Sitemap+JSON-LD, or HTML fallback while respecting `robots.txt`, and cache raw responses in `sample-data/raw/`.
2. Normalize into Brand, Category, Product, Variant (SKU, price, currency), and InventoryLevel.
3. Verify PostgreSQL migrations (`npx --workspace=backend prisma migrate deploy`) and seed/provision the database.
4. Preview and transactionally commit `{{DB_UPLOAD}}` via `excel.service.ts` (idempotent by file hash).
5. Base e-commerce site: if `SHOPIFY_STORE_DOMAIN={{SHOPIFY_DOMAIN}}` and `SHOPIFY_ADMIN_TOKEN` are set, push products/variants via Shopify Admin GraphQL API; otherwise generate `sample-data/generated/products_export.csv`.
6. Agentic version: generate `sample-data/generated/agent.json`, `llms.txt`, `mcp.json`, and provision a fresh read-only agent credential.
7. Output the final report with Admin URL, Agentic JSON Base URL (`/agent/v1`), MCP URL (`/mcp`), and the fresh agent key.

Shortcut CLI:
`npm run setup:brand -- --url {{BRAND_URL}} --upload {{DB_UPLOAD}}`
```
