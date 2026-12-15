# Authentication, RBAC & Agent Security

## 1. Human Authentication
- **Password Hashing**: `argon2id` (`memoryCost: 19456`, `timeCost: 2`).
- **Session Model**: Short-lived 15-minute Access JWT (`HS256` via `jose`) + 7-day rotating Refresh Token stored hashed in `RefreshToken` table and delivered in an `httpOnly`, `SameSite=Lax` cookie.
- **Brute-Force Protection**: Login rate-limiting + 5-minute account lockout after 5 consecutive failed attempts.

## 2. Human Role × Permission Matrix (`backend/src/lib/permissions.ts`)

| Capability | ADMIN | INVENTORY_MANAGER | ANALYST | VIEWER |
| :--- | :---: | :---: | :---: | :---: |
| Read Products, Inventory, Sales | ✅ | ✅ | ✅ | ✅ |
| Create/Update Products & Adjust Stock | ✅ | ✅ | ❌ | ❌ |
| Soft-Delete & Restore Products | ✅ | ✅ | ❌ | ❌ |
| Hard-Delete Products | ✅ | ❌ | ❌ | ❌ |
| Excel/CSV Upload & Commit | ✅ | ✅ | ❌ | ❌ |
| Excel/CSV Export | ✅ | ✅ | ✅ | ❌ |
| Create/Edit/Pin Dashboards | ✅ | ❌ | ✅ | ❌ |
| Manage Users, Agents & Revert Audit | ✅ | ❌ | ❌ | ❌ |

Every endpoint enforces `requirePermission(...)` in Fastify middleware—never UI-only.

## 3. AI Agent Authentication (OAuth2 Client-Credentials)
- **Token Endpoint**: `POST /agent/v1/auth/token` with `client_id` + `client_secret` (API key).
- **Key Storage**: API keys are shown once on creation, stored only as SHA-256 hashes with a visible prefix (`agsk_...`), and support rotation + instant kill-switch revocation.
- **Token Verification**: Every `/agent/v1/*` request verifies signature, expiry, agent `ACTIVE` status, unrevoked keys, per-agent rate limit, and required scope (`catalog:read`, `inventory:write`, etc.).
- **Self-Correction on Denial**: Scope failures return HTTP `403` JSON with `required_scope` and `granted_scopes`, and record an `AuditLog` entry with `channel=AGENT` or `channel=MCP`.

## 4. MCP Server Authentication
- The MCP server (`mcp-server/`) validates the Bearer JWT against `GET /agent/v1/auth/introspect` on every request.
- **Scope-Filtered Tool Listing**: `tools/list` returns only tools whose `requiredScope` is granted to the token—unauthorized tools are hidden and also blocked if invoked directly.
