import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const API_URL = process.env.AGENTSTOCK_API_URL || 'http://localhost:4000';
const MCP_URL = process.env.MCP_PUBLIC_URL || 'http://localhost:4001';

async function getToken(clientId: string, clientSecret: string): Promise<string> {
  const res = await fetch(`${API_URL}/agent/v1/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
  });
  if (!res.ok) throw new Error(`Auth failed for ${clientId}: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

async function connectMcp(token: string) {
  const transport = new StreamableHTTPClientTransport(new URL(`${MCP_URL}/mcp`), {
    requestInit: {
      headers: { Authorization: `Bearer ${token}` },
    },
  });
  const client = new Client({ name: 'agentstock-smoke-client', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

async function main() {
  console.log('1️⃣ Authenticating agent-ops and connecting via MCP Streamable HTTP...');
  const opsToken = await getToken('agent-ops', 'agsk_ops_demo_key_2026_soham');
  const opsClient = await connectMcp(opsToken);

  const opsTools = await opsClient.listTools();
  console.log(`✅ agent-ops sees ${opsTools.tools.length} scoped tools:`, opsTools.tools.map((t) => t.name).join(', '));

  const opsResources = await opsClient.listResources();
  console.log(`✅ Resources (${opsResources.resources.length}):`, opsResources.resources.map((r) => r.uri).join(', '));

  const opsPrompts = await opsClient.listPrompts();
  console.log(`✅ Prompts (${opsPrompts.prompts.length}):`, opsPrompts.prompts.map((p) => p.name).join(', '));

  // Call representative tools across catalog, inventory, sales, insights, export
  const prodRes = await opsClient.callTool({ name: 'list_products', arguments: { limit: 3 } });
  console.log('✅ list_products ok:', (prodRes.content as any)[0]?.text?.slice(0, 120));

  const searchRes = await opsClient.callTool({ name: 'search_products', arguments: { query: 'Chinos', limit: 3 } });
  console.log('✅ search_products ok:', (searchRes.content as any)[0]?.text?.slice(0, 120));

  const invRes = await opsClient.callTool({ name: 'get_inventory', arguments: { sku: 'BB-CHINO-BLK-32' } });
  console.log('✅ get_inventory ok:', (invRes.content as any)[0]?.text?.slice(0, 120));

  const lowRes = await opsClient.callTool({ name: 'list_low_stock', arguments: { limit: 3 } });
  console.log('✅ list_low_stock ok:', (lowRes.content as any)[0]?.text?.slice(0, 120));

  const adjRes = await opsClient.callTool({
    name: 'adjust_inventory',
    arguments: { sku: 'BB-CHINO-BLK-32', location: 'MUM-WH1', delta: 0, reorderPoint: 16, reason: 'MCP smoke test' },
  });
  console.log('✅ adjust_inventory ok:', !adjRes.isError);

  const salesRes = await opsClient.callTool({ name: 'sales_summary', arguments: { days: 90, groupBy: 'channel' } });
  console.log('✅ sales_summary ok:', (salesRes.content as any)[0]?.text?.slice(0, 120));

  const topRes = await opsClient.callTool({ name: 'top_sellers', arguments: { limit: 3 } });
  console.log('✅ top_sellers ok:', (topRes.content as any)[0]?.text?.slice(0, 120));

  const insRes = await opsClient.callTool({ name: 'run_inventory_insights', arguments: { focus: 'all' } });
  console.log('✅ run_inventory_insights ok:', !insRes.isError);

  const expRes = await opsClient.callTool({ name: 'export_inventory', arguments: { format: 'xlsx', lowStockOnly: true } });
  console.log('✅ export_inventory ok:', (expRes.content as any)[0]?.text?.slice(0, 120));

  await opsClient.close();

  console.log('\n2️⃣ Verifying scope isolation with agent-readonly...');
  const roToken = await getToken('agent-readonly', 'agsk_readonly_demo_key_2026_soham');
  const roClient = await connectMcp(roToken);
  const roTools = await roClient.listTools();
  const roNames = roTools.tools.map((t) => t.name);
  console.log(`✅ agent-readonly sees ${roNames.length} tools:`, roNames.join(', '));

  if (roNames.includes('adjust_inventory') || roNames.includes('delete_product')) {
    throw new Error('Scope leak: write tools should NOT be listed for agent-readonly!');
  }

  const deniedCall = await roClient.callTool({
    name: 'adjust_inventory',
    arguments: { sku: 'BB-CHINO-BLK-32', delta: -5, reason: 'unauthorized attempt' },
  });
  if (!deniedCall.isError) {
    throw new Error('Expected adjust_inventory to be blocked for agent-readonly!');
  }
  console.log('✅ agent-readonly adjust_inventory properly blocked:', (deniedCall.content as any)[0]?.text);
  await roClient.close();
  console.log('\n🎉 MCP Smoke Test PASSED!');
}

main().catch((err) => {
  console.error('❌ MCP smoke test failed:', err);
  process.exit(1);
});
