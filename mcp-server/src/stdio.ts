import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createScopedMcpServer, validateAgentBearerWithBackend } from './server-factory.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const BACKEND_URL = process.env.AGENTSTOCK_API_URL || 'http://localhost:4000';

async function resolveBearerToken(): Promise<string> {
  if (process.env.AGENTSTOCK_AGENT_TOKEN) {
    return process.env.AGENTSTOCK_AGENT_TOKEN;
  }
  const clientId = process.env.AGENTSTOCK_AGENT_CLIENT_ID || 'agent-ops';
  const clientSecret = process.env.AGENTSTOCK_AGENT_CLIENT_SECRET || 'agsk_ops_demo_key_2026_soham';
  const res = await fetch(`${BACKEND_URL}/agent/v1/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-AgentStock-Channel': 'MCP' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
  });
  if (!res.ok) {
    throw new Error(`Failed to obtain agent token for stdio MCP (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

async function main() {
  const token = await resolveBearerToken();
  const session = await validateAgentBearerWithBackend(BACKEND_URL, token);
  const server = createScopedMcpServer(BACKEND_URL, session);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[agentstock-mcp stdio] Connected as ${session.agentName} (scopes: ${session.scopes.join(', ')})`);
}

main().catch((err) => {
  console.error('Failed to start stdio MCP server:', err);
  process.exit(1);
});
