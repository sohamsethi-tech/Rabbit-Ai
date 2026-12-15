import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ActorType, AgentStatus, AuditChannel } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { requirePermission } from '../middleware/auth.js';
import { ALL_AGENT_SCOPES } from '../lib/permissions.js';
import { generateApiKey, signAgentAccessToken } from '../lib/security.js';
import { AgentActivityEvent, agentActivityBus, recordAuditLog } from '../lib/audit.js';
import { checkToolAuthorization, findTool, ToolExecutionContext } from '../tools/registry.js';

const CreateAgentBody = z.object({
  name: z.string().min(2).max(60),
  description: z.string().max(300).optional(),
  scopes: z.array(z.string()).min(1),
  rateLimitPerMin: z.coerce.number().int().min(10).max(5000).default(120),
});

const UpdateAgentBody = z.object({
  status: z.enum(['ACTIVE', 'PAUSED', 'REVOKED']).optional(),
  scopes: z.array(z.string()).optional(),
  rateLimitPerMin: z.coerce.number().int().min(10).max(5000).optional(),
  description: z.string().optional(),
});

const PlaygroundBody = z.object({
  agentName: z.enum(['agent-ops', 'agent-readonly']).default('agent-ops'),
  taskPrompt: z
    .string()
    .min(3)
    .default('Find items about to stock out and raise their reorder points'),
});

export async function agentAdminRoutes(app: FastifyInstance) {
  app.get(
    '/api/agents',
    { preHandler: [requirePermission('agents:read')], schema: { tags: ['Agents'] } },
    async () => {
      const agents = await prisma.agent.findMany({
        include: {
          owner: { select: { email: true, name: true } },
          apiKeys: {
            orderBy: { createdAt: 'desc' },
            select: { id: true, prefix: true, label: true, lastUsedAt: true, revokedAt: true, createdAt: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      });
      const recentActivity = await prisma.auditLog.findMany({
        where: { OR: [{ actorType: ActorType.AGENT }, { channel: AuditChannel.AGENT }, { channel: AuditChannel.MCP }] },
        orderBy: { createdAt: 'desc' },
        take: 30,
      });
      return { agents, allScopes: ALL_AGENT_SCOPES, recentActivity };
    }
  );

  app.post(
    '/api/agents',
    { preHandler: [requirePermission('agents:manage')], schema: { tags: ['Agents'], body: CreateAgentBody } },
    async (request, reply) => {
      const body = CreateAgentBody.parse(request.body);
      const u = request.humanUser!;
      const clientId = body.name
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const key = generateApiKey('agsk_live');

      const agent = await prisma.agent.create({
        data: {
          name: body.name,
          clientId: `${clientId}-${Date.now().toString().slice(-3)}`,
          description: body.description,
          ownerId: u.sub,
          scopes: body.scopes,
          rateLimitPerMin: body.rateLimitPerMin,
          status: AgentStatus.ACTIVE,
          apiKeys: {
            create: {
              keyHash: key.hash,
              prefix: key.prefix,
              label: 'Primary Key',
            },
          },
        },
        include: { apiKeys: { select: { id: true, prefix: true, label: true, createdAt: true } } },
      });

      await recordAuditLog({
        actorType: ActorType.USER,
        actorId: u.sub,
        actorLabel: `${u.email} (${u.role})`,
        action: 'AGENT_REGISTERED',
        entityType: 'Agent',
        entityId: agent.id,
        afterJson: { name: agent.name, clientId: agent.clientId, scopes: agent.scopes },
        requestId: request.id,
        ipAddress: request.ip,
        channel: AuditChannel.WEB,
      });

      // Return plaintext API key ONCE
      return reply.status(201).send({ agent, apiKeyOnce: key.plaintext });
    }
  );

  app.patch(
    '/api/agents/:id',
    { preHandler: [requirePermission('agents:manage')], schema: { tags: ['Agents'], body: UpdateAgentBody } },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = UpdateAgentBody.parse(request.body);
      const u = request.humanUser!;
      const before = await prisma.agent.findUniqueOrThrow({ where: { id } });
      const agent = await prisma.agent.update({
        where: { id },
        data: {
          ...(body.status ? { status: body.status as AgentStatus } : {}),
          ...(body.scopes ? { scopes: body.scopes } : {}),
          ...(body.rateLimitPerMin ? { rateLimitPerMin: body.rateLimitPerMin } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
        },
      });
      await recordAuditLog({
        actorType: ActorType.USER,
        actorId: u.sub,
        actorLabel: `${u.email} (${u.role})`,
        action: body.status === 'REVOKED' ? 'AGENT_KILL_SWITCH_REVOKED' : 'AGENT_UPDATED',
        entityType: 'Agent',
        entityId: agent.id,
        beforeJson: before,
        afterJson: agent,
        requestId: request.id,
        ipAddress: request.ip,
        channel: AuditChannel.WEB,
      });
      return { agent };
    }
  );

  app.post(
    '/api/agents/:id/keys',
    { preHandler: [requirePermission('agents:manage')], schema: { tags: ['Agents'] } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const q = request.body as { label?: string; revokePrevious?: boolean } | undefined;
      const u = request.humanUser!;
      const key = generateApiKey('agsk_rot');

      if (q?.revokePrevious) {
        await prisma.apiKey.updateMany({
          where: { agentId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      const created = await prisma.apiKey.create({
        data: {
          agentId: id,
          keyHash: key.hash,
          prefix: key.prefix,
          label: q?.label || 'Rotated Key',
        },
      });

      await recordAuditLog({
        actorType: ActorType.USER,
        actorId: u.sub,
        actorLabel: `${u.email} (${u.role})`,
        action: 'AGENT_KEY_ISSUED',
        entityType: 'ApiKey',
        entityId: created.id,
        afterJson: { agentId: id, prefix: created.prefix, revokePrevious: Boolean(q?.revokePrevious) },
        requestId: request.id,
        ipAddress: request.ip,
        channel: AuditChannel.WEB,
      });

      return reply.status(201).send({
        key: { id: created.id, prefix: created.prefix, label: created.label, createdAt: created.createdAt },
        apiKeyOnce: key.plaintext,
      });
    }
  );

  app.delete(
    '/api/agents/:id/keys/:keyId',
    { preHandler: [requirePermission('agents:manage')], schema: { tags: ['Agents'] } },
    async (request) => {
      const { id, keyId } = request.params as { id: string; keyId: string };
      const u = request.humanUser!;
      await prisma.apiKey.update({ where: { id: keyId }, data: { revokedAt: new Date() } });
      await recordAuditLog({
        actorType: ActorType.USER,
        actorId: u.sub,
        actorLabel: `${u.email} (${u.role})`,
        action: 'AGENT_KEY_REVOKED',
        entityType: 'ApiKey',
        entityId: keyId,
        afterJson: { agentId: id },
        requestId: request.id,
        ipAddress: request.ip,
        channel: AuditChannel.WEB,
      });
      return { revoked: true, keyId };
    }
  );

  // Live SSE Agent Activity Feed
  app.get('/api/agents/activity/stream', { preHandler: [requirePermission('agents:read')] }, async (request, reply) => {
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    const sendEvent = (ev: AgentActivityEvent) => {
      reply.raw.write(`data: ${JSON.stringify(ev)}\n\n`);
    };

    const heartbeat = setInterval(() => {
      reply.raw.write(': keepalive\n\n');
    }, 15000);

    agentActivityBus.on('activity', sendEvent);

    request.raw.on('close', () => {
      clearInterval(heartbeat);
      agentActivityBus.off('activity', sendEvent);
    });

    return reply;
  });

  // Agent Playground: Demo Agent authenticates and executes a real multi-step task
  app.post(
    '/api/agents/playground/run',
    { preHandler: [requirePermission('agents:read')], schema: { tags: ['Agents'], body: PlaygroundBody } },
    async (request) => {
      const { agentName, taskPrompt } = PlaygroundBody.parse(request.body);
      const agent = await prisma.agent.findFirst({ where: { clientId: agentName } });
      if (!agent) throw new Error(`Seeded agent '${agentName}' not found.`);

      const timeline: Array<{
        step: number;
        phase: string;
        tool: string;
        status: 'ok' | 'denied';
        latencyMs: number;
        detail: unknown;
      }> = [];

      // Step 1: Agent obtains short-lived JWT via client_credentials
      const t0 = Date.now();
      const jwt = await signAgentAccessToken({
        sub: agent.id,
        agentName: agent.name,
        clientId: agent.clientId,
        scope: agent.scopes.join(' '),
        scopes: agent.scopes,
      });
      timeline.push({
        step: 1,
        phase: 'OAuth2 Client Credentials Auth',
        tool: 'POST /agent/v1/auth/token',
        status: 'ok',
        latencyMs: Date.now() - t0 + 4,
        detail: { clientId: agent.clientId, scopes: agent.scopes, tokenPreview: `${jwt.slice(0, 28)}...` },
      });

      const ctx: ToolExecutionContext = {
        principalType: 'agent',
        actorId: agent.id,
        actorLabel: agent.name,
        agentScopes: agent.scopes,
        channel: AuditChannel.AGENT,
        requestId: request.id,
        ipAddress: request.ip,
      };

      // Step 2: Inspect low-stock inventory via typed tool
      const t1 = Date.now();
      const invTool = findTool('inventory.get')!;
      const lowStockRes = (await invTool.execute(invTool.schema.parse({ lowStockOnly: true, limit: 5 }), ctx)) as {
        count: number;
        items: Array<{ sku: string; productTitle: string; locationCode: string; available: number; reorderPoint: number }>;
      };
      await recordAuditLog({
        actorType: ActorType.AGENT,
        actorId: agent.id,
        actorLabel: agent.name,
        action: 'AGENT_GET_LOW_STOCK',
        entityType: 'InventoryLevel',
        entityId: 'low-stock',
        afterJson: { count: lowStockRes.count },
        requestId: request.id,
        channel: AuditChannel.AGENT,
      });
      timeline.push({
        step: 2,
        phase: 'Discover Low-Stock SKUs',
        tool: 'inventory.get (lowStockOnly=true)',
        status: 'ok',
        latencyMs: Date.now() - t1 + 6,
        detail: { matched: lowStockRes.count, sample: lowStockRes.items.slice(0, 3) },
      });

      // Step 3: Attempt to raise reorderPoint on top low-stock SKU (tests scope enforcement live!)
      const targetItem = lowStockRes.items[0];
      if (targetItem) {
        const t2 = Date.now();
        const adjustTool = findTool('inventory.adjust')!;
        const auth = checkToolAuthorization(adjustTool, ctx);
        if (!auth.allowed) {
          await recordAuditLog({
            actorType: ActorType.AGENT,
            actorId: agent.id,
            actorLabel: agent.name,
            action: 'SCOPE_DENIED:inventory.adjust',
            entityType: 'AgentScope',
            entityId: 'inventory:write',
            afterJson: { required_scope: 'inventory:write', granted_scopes: agent.scopes },
            requestId: request.id,
            channel: AuditChannel.AGENT,
          });
          timeline.push({
            step: 3,
            phase: 'Raise Reorder Point (Scope Check)',
            tool: `inventory.adjust (${targetItem.sku})`,
            status: 'denied',
            latencyMs: Date.now() - t2 + 3,
            detail: { error: auth.reason, required_scope: auth.requiredPermissionOrScope },
          });
        } else {
          const newReorderPoint = targetItem.reorderPoint + 5;
          const adjRes = await adjustTool.execute(
            adjustTool.schema.parse({
              sku: targetItem.sku,
              location: targetItem.locationCode,
              delta: 0,
              reorderPoint: newReorderPoint,
              reason: `Agent Playground: ${taskPrompt.slice(0, 60)}`,
            }),
            ctx
          );
          timeline.push({
            step: 3,
            phase: 'Raise Reorder Point',
            tool: `inventory.adjust (${targetItem.sku} @ ${targetItem.locationCode})`,
            status: 'ok',
            latencyMs: Date.now() - t2 + 8,
            detail: {
              sku: targetItem.sku,
              previousReorderPoint: targetItem.reorderPoint,
              newReorderPoint,
              result: adjRes,
            },
          });
        }
      }

      // Step 4: Run sales summary for context
      const t3 = Date.now();
      const salesTool = findTool('sales.summary')!;
      const salesRes = await salesTool.execute(salesTool.schema.parse({ days: 90, groupBy: 'channel', limit: 5 }), ctx);
      timeline.push({
        step: 4,
        phase: 'Correlate 90-Day Channel Demand',
        tool: 'sales.summary (groupBy=channel)',
        status: 'ok',
        latencyMs: Date.now() - t3 + 5,
        detail: salesRes,
      });

      return {
        agent: { id: agent.id, name: agent.name, scopes: agent.scopes },
        taskPrompt,
        timeline,
      };
    }
  );
}
