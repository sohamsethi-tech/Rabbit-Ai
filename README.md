# AgentStock — Agentic D2C E-Commerce Admin & Inventory Platform

> Built by **Soham Sethi** (`sohamsethi-tech`) for the **Rabbit AI FDE Technical Assessment**.

AgentStock is an admin-only D2C inventory and operations platform (no customer storefront) featuring:
1. **Prompt-Ready Interface**: Natural-language CRUD, file uploads/exports, and Recharts dashboards via a **Typed Zod Tool Registry** (zero raw SQL from LLMs), complete with Plan Preview diffs, explicit confirmation, AuditLog-backed Undo, and prompt-injection defense.
2. **Agent-Ready Serving (`/agent/v1/*`)**: Cursor-paginated JSON API with `ETag`/`If-None-Match`, `?fields=` selection, `application/ld+json` Product schema, `/.well-known/agent.json`, `/llms.txt`, `/openapi.json`, and an interactive `/agent-site` explorer.
3. **MCP Server (`mcp-server/`)**: Official `@modelcontextprotocol/sdk` server supporting both **Streamable HTTP** (`:4001/mcp`) and **stdio**, with scope-filtered tool listing, 14 tools, 3 resources, and reusable prompt templates.
4. **RBAC & Agent Auth**: `argon2id` + 15m JWT + rotating `httpOnly` refresh cookies for 4 human roles (`ADMIN`, `INVENTORY_MANAGER`, `ANALYST`, `VIEWER`), plus OAuth2 `client_credentials` scoped JWTs, hashed API keys, and instant kill-switch revocation for AI agents.

---

## Live Deployed Links (Fill After Deployment)

| Service | URL |
| :--- | :--- |
| **Admin Web App (Vercel)** | `https://agentstock-soham.vercel.app` *(placeholder)* |
| **Agentic JSON Base URL (Render)** | `https://agentstock-api.onrender.com/agent/v1` *(placeholder)* |
| **MCP Server URL (Render)** | `https://agentstock-mcp.onrender.com/mcp` *(placeholder)* |
| **OpenAPI 3.1 Docs** | `https://agentstock-api.onrender.com/docs` *(placeholder)* |

---

## Tech Stack

- **Frontend (`frontend/`)**: React 19, TypeScript, Vite, Tailwind CSS v4, TanStack Query, Recharts, React Router, Lucide Icons, `html2canvas`, `jspdf`
- **Backend (`backend/`)**: Node.js 20+, TypeScript, Fastify 5, Prisma ORM, PostgreSQL 16, Zod, `jose`, `argon2`, `exceljs`, `csv-parse`/`csv-stringify`, `pino`, `@fastify/swagger` (OpenAPI 3.1)
- **MCP Server (`mcp-server/`)**: TypeScript, `@modelcontextprotocol/sdk` (Streamable HTTP + stdio), Express, Zod
- **LLM Layer**: `gemini-2.5-flash` (default) + pluggable `LLM_PROVIDER` + deterministic rule-based fallback parser

---

## Test Credentials

### Human Roles
| Role | Email | Password |
| :--- | :--- | :--- |
| **Admin** | `admin@agentstock.dev` | `Admin@AgentStock2026!` |
| **Inventory Manager** | `manager@agentstock.dev` | `Manager@AgentStock2026!` |
| **Analyst** | `analyst@agentstock.dev` | `Analyst@AgentStock2026!` |
| **Viewer** | `viewer@agentstock.dev` | `Viewer@AgentStock2026!` |

### AI Agents (OAuth2 `client_credentials`)
| Client ID | API Key (`client_secret`) | Scopes |
| :--- | :--- | :--- |
| `agent-readonly` | `agsk_readonly_demo_key_2026_soham` | `catalog:read`, `inventory:read`, `sales:read` |
| `agent-ops` | `agsk_ops_demo_key_2026_soham` | `catalog:read`, `inventory:read`, `inventory:write`, `sales:read`, `dashboard:create`, `insights:run` |

---

## Local Setup & One-Command Start

### Option A: Docker Compose
```bash
cp .env.example .env
docker compose up --build
```

### Option B: Local Node + PostgreSQL
```bash
cp .env.example .env
npm install
npx --workspace=backend prisma migrate deploy
npm run seed
npm run dev
```
- **Frontend**: `http://localhost:5173` (visit `/evaluate` for 1-click Evaluator Mode)
- **Backend API & OpenAPI Docs**: `http://localhost:4000` & `http://localhost:4000/docs`
- **MCP Server**: `http://localhost:4001/mcp` (or `npm --workspace=mcp-server run start:stdio`)

---

## Example Prompts to Try

- `"Add a new product Oxford Shirt Blue, SKU BB-OX-001, price 2499, 40 units in Delhi"`
- `"Show all products with fewer than 10 units"`
- `"Update the price of SKU BB-OX-001 to 2299"`
- `"Reduce stock of the black chinos in Mumbai by 5, reason damaged"`
- `"Delete all discontinued products with zero stock"`
- `"Export low stock items for Mumbai as Excel"`
- `"Show monthly revenue by category for the last 6 months"`
- `"Top 10 products by units sold with current stock"`

---

## Sample `curl` Agent Requests

```bash
# 1. Obtain Agent JWT (agent-readonly)
TOKEN=$(curl -s -X POST http://localhost:4000/agent/v1/auth/token \
  -H "Content-Type: application/json" \
  -d '{"grant_type":"client_credentials","client_id":"agent-readonly","client_secret":"agsk_readonly_demo_key_2026_soham"}' \
  | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(d.access_token)")

# 2. Read cursor-paginated catalog
curl -s "http://localhost:4000/agent/v1/catalog/products?limit=5&fields=id,title,handle" \
  -H "Authorization: Bearer $TOKEN"

# 3. Attempt unauthorized write (returns 403 with required_scope)
curl -i -X PATCH http://localhost:4000/agent/v1/inventory/BB-CHINO-BLK-32 \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"delta":-1,"reason":"test"}'
```

---

## Documentation Index

- [Architecture & Diagram](docs/architecture.md) ([SVG](docs/architecture.svg))
- [Auth, RBAC & Agent Security](docs/auth-rbac.md)
- [Reusable Brand Setup Prompt](docs/setup-prompt.md)
- [5-Minute Demo Script](docs/demo-script.md)
- [MCP Client Configs](mcp-server/mcp.json)
