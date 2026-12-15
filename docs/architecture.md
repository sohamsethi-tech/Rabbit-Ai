# AgentStock Architecture

AgentStock separates human admin workflows, prompt-based natural-language execution, machine-readable Agentic JSON serving, and MCP tool execution behind a single **Typed Tool Registry** and **RBAC / Scope Security Layer**.

## System Architecture Diagram

```mermaid
flowchart LR
    subgraph Clients
        UI["Admin Web App (React + Vite + Tailwind)"]
        AgentExt["External AI Agent (REST / JSON-LD)"]
        MCPClient["Claude Desktop / Cursor / MCP Inspector"]
    end

    subgraph Edge["Auth & Security Layer"]
        HumanAuth["Human Auth (Argon2id + 15m JWT + Rotating httpOnly Cookie)"]
        AgentAuth["Agent Auth (OAuth2 client_credentials + Scoped JWT + Kill Switch)"]
    end

    subgraph Core["AgentStock Fastify Backend (:4000)"]
        RBAC["Central permissions.ts & Scope Middleware"]
        Registry["Typed Zod Tool Registry (No Raw SQL)"]
        LLM["LLM Wrapper (Gemini 2.5 Flash + Fallback + Injection Guard)"]
        Excel["Excel/CSV Validation & Streaming Engine"]
        Dash["DashboardSpec Compiler & AI Insights"]
        AgentAPI["/agent/v1/* Cursor JSON + ETag + JSON-LD"]
        Setup["7-Stage Brand Setup & Shopify Adapter"]
    end

    subgraph MCP["MCP Server (:4001 / stdio)"]
        MCPServer["@modelcontextprotocol/sdk (Streamable HTTP + stdio)"]
    end

    subgraph Data["Storage & External"]
        PG[("PostgreSQL 16 (Prisma ORM + AuditLog + StockMovement)")]
        Shopify["Shopify Admin GraphQL (or products_export.csv)"]
    end

    UI --> HumanAuth --> RBAC
    RBAC --> Registry
    RBAC --> Excel
    RBAC --> Dash
    UI --> LLM --> Registry

    AgentExt --> AgentAuth --> AgentAPI --> PG
    MCPClient --> MCPServer --> AgentAuth
    MCPServer --> Registry

    Registry --> PG
    Excel --> PG
    Dash --> PG
    Setup --> PG
    Setup --> Shopify
```

## Key Architectural Guarantees

1. **Zero Raw LLM SQL**: `llm.service.ts` selects only from typed Zod tools in `backend/src/tools/registry.ts`.
2. **Plan Preview & AuditLog Undo**: Every mutating prompt generates a before/after diff (`PromptRun.status = PLANNED`) requiring explicit confirmation, and writes `AuditLog` snapshots enabling one-click Undo/Revert.
3. **StockMovement Ledger Invariant**: Every inventory change (UI, Excel, Prompt, Agent API, or MCP) writes an immutable `StockMovement` row inside a PostgreSQL transaction.
4. **Prompt-Injection Defense**: Untrusted product descriptions and uploaded Excel cells are wrapped in `<untrusted_data>` delimiters and scanned for instruction overrides before reaching the LLM.
