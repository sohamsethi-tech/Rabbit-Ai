import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createScopedMcpServer, validateAgentBearerWithBackend } from './server-factory.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const PORT = Number(process.env.MCP_PORT || 4001);
const BACKEND_URL = process.env.AGENTSTOCK_API_URL || 'http://localhost:4000';

// Simple sliding-window rate limiter per token subject
const hits = new Map<string, number[]>();

const app = express();
app.use(express.json({ limit: '1mb' }));

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok', service: 'agentstock-mcp-server', backendUrl: BACKEND_URL });
});

app.all('/mcp', async (req, res) => {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Missing Bearer agent JWT. Obtain token via POST /agent/v1/auth/token.',
      code: 'UNAUTHORIZED',
    });
    return;
  }

  const token = auth.slice(7).trim();
  try {
    const session = await validateAgentBearerWithBackend(BACKEND_URL, token);

    const now = Date.now();
    const list = (hits.get(session.agentId) ?? []).filter((t) => now - t < 60_000);
    if (list.length >= 180) {
      res.status(429).json({ error: 'MCP rate limit exceeded', code: 'RATE_LIMITED' });
      return;
    }
    list.push(now);
    hits.set(session.agentId, list);

    const server = createScopedMcpServer(BACKEND_URL, session);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    res.on('close', () => {
      transport.close().catch(() => undefined);
      server.close().catch(() => undefined);
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'MCP authentication failed',
      code: 'AGENT_UNAUTHORIZED',
    });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🔌 AgentStock MCP Server (Streamable HTTP) listening on http://localhost:${PORT}/mcp`);
});
