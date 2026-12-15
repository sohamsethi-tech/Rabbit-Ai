import crypto from 'node:crypto';
import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ActorType, AuditChannel, ProductStatus } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { sha256Hex, signAgentAccessToken } from '../lib/security.js';
import { requireAgentAuth, requireAgentScope } from '../middleware/auth.js';
import { recordAuditLog } from '../lib/audit.js';
import {
  adjustInventoryStock,
  createProductWithVariant,
  softDeleteProduct,
  updateProductOrVariant,
} from '../services/inventory.service.js';
import { checkToolAuthorization, findTool } from '../tools/registry.js';

const TokenBody = z.object({
  grant_type: z.string().optional().default('client_credentials'),
  client_id: z.string().min(1),
  client_secret: z.string().min(1),
});

function pickFields<T extends Record<string, any>>(item: T, fieldsParam?: string): Partial<T> | T {
  if (!fieldsParam) return item;
  const cols = fieldsParam
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (cols.length === 0) return item;
  const out: Record<string, unknown> = {};
  for (const col of cols) {
    if (col in item) out[col] = item[col];
  }
  return out as Partial<T>;
}

function sendWithEtag(
  request: FastifyRequest,
  reply: FastifyReply,
  payload: Record<string, unknown>
) {
  const hashable = { data: payload.data, links: payload.links };
  const json = JSON.stringify(hashable);
  const etag = `"${crypto.createHash('sha256').update(json).digest('hex').slice(0, 20)}"`;
  reply.header('ETag', etag);
  reply.header('Cache-Control', 'private, max-age=15');
  const ifNoneMatch = request.headers['if-none-match'];
  if (ifNoneMatch && ifNoneMatch === etag) {
    return reply.status(304).send();
  }
  return reply.send(payload);
}

function toProductJsonLd(p: {
  id: string;
  title: string;
  handle: string;
  description: string | null;
  vendor: string | null;
  images: string[];
  variants: Array<{ sku: string; price: unknown; currency: string }>;
}) {
  const firstVar = p.variants[0];
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `urn:agentstock:product:${p.id}`,
    name: p.title,
    description: p.description ?? p.title,
    sku: firstVar?.sku,
    brand: { '@type': 'Brand', name: p.vendor ?? 'Blackberrys' },
    image: p.images,
    offers: firstVar
      ? {
          '@type': 'Offer',
          priceCurrency: firstVar.currency,
          price: Number(firstVar.price),
          availability: 'https://schema.org/InStock',
        }
      : undefined,
  };
}

function getAgentChannel(request: FastifyRequest): AuditChannel {
  return String(request.headers['x-agentstock-channel'] || '').toUpperCase() === 'MCP'
    ? AuditChannel.MCP
    : AuditChannel.AGENT;
}

export async function agentV1Routes(app: FastifyInstance) {
  // OAuth2 Client-Credentials Grant
  app.post(
    '/agent/v1/auth/token',
    {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags: ['Agent Auth'],
        summary: 'OAuth2 client_credentials token grant for AI agents',
        body: TokenBody,
      },
    },
    async (request, reply) => {
      const body = TokenBody.parse(request.body);
      const agent = await prisma.agent.findUnique({
        where: { clientId: body.client_id },
        include: { apiKeys: { where: { revokedAt: null } } },
      });

      if (!agent || agent.status !== 'ACTIVE' || (agent.expiresAt && agent.expiresAt < new Date())) {
        return reply.status(401).send({ error: 'invalid_client', error_description: 'Agent not found, paused, or revoked.' });
      }

      const providedHash = sha256Hex(body.client_secret.trim());
      const matchedKey = agent.apiKeys.find((k) => k.keyHash === providedHash);
      if (!matchedKey) {
        return reply.status(401).send({ error: 'invalid_client', error_description: 'Invalid API key / client_secret.' });
      }

      await prisma.apiKey.update({
        where: { id: matchedKey.id },
        data: { lastUsedAt: new Date() },
      });

      const token = await signAgentAccessToken({
        sub: agent.id,
        agentName: agent.name,
        clientId: agent.clientId,
        scope: agent.scopes.join(' '),
        scopes: agent.scopes,
      });

      await recordAuditLog({
        actorType: ActorType.AGENT,
        actorId: agent.id,
        actorLabel: agent.name,
        action: 'AGENT_TOKEN_ISSUED',
        entityType: 'Agent',
        entityId: agent.id,
        afterJson: { scopes: agent.scopes, keyPrefix: matchedKey.prefix },
        requestId: request.id,
        ipAddress: request.ip,
        channel: getAgentChannel(request),
      });

      return {
        access_token: token,
        token_type: 'Bearer',
        expires_in: 1800,
        scope: agent.scopes.join(' '),
        agent_id: agent.id,
        client_id: agent.clientId,
      };
    }
  );

  // Token Introspection for MCP Server
  app.get(
    '/agent/v1/auth/introspect',
    { preHandler: [requireAgentAuth], schema: { tags: ['Agent Auth'] } },
    async (request) => {
      const p = request.agentPrincipal!;
      return {
        active: true,
        agentId: p.sub,
        agentName: p.agentName,
        clientId: p.clientId,
        scopes: p.scopes,
      };
    }
  );

  // GET /agent/v1/catalog/products
  app.get(
    '/agent/v1/catalog/products',
    { preHandler: [requireAgentScope('catalog:read')], schema: { tags: ['Agent API'] } },
    async (request, reply) => {
      const q = request.query as Record<string, string | undefined>;
      const limit = Math.min(50, Math.max(1, Number(q.limit || 20)));
      const products = await prisma.product.findMany({
        where: {
          deletedAt: null,
          ...(q.status ? { status: q.status as ProductStatus } : {}),
          ...(q.search
            ? {
                OR: [
                  { title: { contains: q.search, mode: 'insensitive' } },
                  { variants: { some: { sku: { contains: q.search, mode: 'insensitive' } } } },
                ],
              }
            : {}),
        },
        include: { category: true, variants: { where: { deletedAt: null } } },
        take: limit + 1,
        ...(q.cursor ? { skip: 1, cursor: { id: q.cursor } } : {}),
        orderBy: { id: 'asc' },
      });

      const hasMore = products.length > limit;
      const slice = hasMore ? products.slice(0, limit) : products;
      const nextCursor = hasMore ? slice[slice.length - 1].id : null;

      await recordAuditLog({
        actorType: ActorType.AGENT,
        actorId: request.agentPrincipal!.sub,
        actorLabel: request.agentPrincipal!.agentName,
        action: 'AGENT_READ_PRODUCTS',
        entityType: 'Product',
        entityId: 'list',
        afterJson: { count: slice.length },
        requestId: request.id,
        ipAddress: request.ip,
        channel: getAgentChannel(request),
      });

      const data = slice.map((p) => {
        const record = {
          id: p.id,
          title: p.title,
          handle: p.handle,
          description: p.description,
          vendor: p.vendor,
          status: p.status,
          category: p.category?.name ?? null,
          tags: p.tags,
          images: p.images,
          variants: p.variants.map((v) => ({
            id: v.id,
            sku: v.sku,
            title: v.title,
            size: v.size,
            colour: v.colour,
            price: Number(v.price),
            currency: v.currency,
          })),
          jsonLd: toProductJsonLd(p),
        };
        return pickFields(record, q.fields);
      });

      if (request.headers.accept?.includes('application/ld+json')) {
        reply.header('Content-Type', 'application/ld+json; charset=utf-8');
        return reply.send({
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          itemListElement: slice.map((p) => toProductJsonLd(p)),
        });
      }

      return sendWithEtag(request, reply, {
        data,
        meta: { next_cursor: nextCursor, count: data.length, request_id: request.id },
        links: {
          self: request.url,
          next: nextCursor ? `/agent/v1/catalog/products?cursor=${nextCursor}&limit=${limit}` : null,
        },
      });
    }
  );

  // GET /agent/v1/catalog/products/:id
  app.get(
    '/agent/v1/catalog/products/:id',
    { preHandler: [requireAgentScope('catalog:read')], schema: { tags: ['Agent API'] } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const q = request.query as { fields?: string };
      const p = await prisma.product.findFirst({
        where: { deletedAt: null, OR: [{ id }, { handle: id }, { variants: { some: { sku: id } } }] },
        include: { category: true, variants: { include: { inventoryLevels: { include: { location: true } } } } },
      });
      if (!p) return reply.status(404).send({ error: 'Product not found' });

      const item = pickFields(
        {
          ...p,
          variants: p.variants.map((v) => ({ ...v, price: Number(v.price), compareAtPrice: v.compareAtPrice ? Number(v.compareAtPrice) : null })),
          jsonLd: toProductJsonLd(p),
        },
        q.fields
      );

      if (request.headers.accept?.includes('application/ld+json')) {
        reply.header('Content-Type', 'application/ld+json; charset=utf-8');
        return reply.send(toProductJsonLd(p));
      }

      return sendWithEtag(request, reply, {
        data: item,
        meta: { next_cursor: null, count: 1, request_id: request.id },
        links: { self: request.url, next: null },
      });
    }
  );

  // POST /agent/v1/products (catalog:write)
  app.post(
    '/agent/v1/products',
    { preHandler: [requireAgentScope('catalog:write')], schema: { tags: ['Agent API'] } },
    async (request, reply) => {
      const body = z
        .object({
          title: z.string().min(2),
          sku: z.string().min(2),
          price: z.coerce.number().positive(),
          initialQuantity: z.coerce.number().int().nonnegative().optional(),
          locationCodeOrCity: z.string().optional(),
          description: z.string().optional(),
        })
        .parse(request.body);
      const principal = request.agentPrincipal!;
      const created = await createProductWithVariant(body, {
        actorType: ActorType.AGENT,
        actorId: principal.sub,
        actorLabel: principal.agentName,
        channel: getAgentChannel(request),
        requestId: request.id,
        ipAddress: request.ip,
      });
      return reply.status(201).send({
        data: created,
        meta: { next_cursor: null, count: 1, request_id: request.id },
        links: { self: `/agent/v1/catalog/products/${created.id}`, next: null },
      });
    }
  );

  // PATCH /agent/v1/products/:id (catalog:write)
  app.patch(
    '/agent/v1/products/:id',
    { preHandler: [requireAgentScope('catalog:write')], schema: { tags: ['Agent API'] } },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = z
        .object({
          title: z.string().optional(),
          description: z.string().optional(),
          price: z.coerce.number().positive().optional(),
          status: z.enum(['ACTIVE', 'DRAFT', 'DISCONTINUED']).optional(),
        })
        .parse(request.body);
      const principal = request.agentPrincipal!;
      const updated = await updateProductOrVariant(
        id,
        { ...body, status: body.status as ProductStatus | undefined },
        {
          actorType: ActorType.AGENT,
          actorId: principal.sub,
          actorLabel: principal.agentName,
          channel: getAgentChannel(request),
          requestId: request.id,
          ipAddress: request.ip,
        }
      );
      return {
        data: updated,
        meta: { next_cursor: null, count: 1, request_id: request.id },
        links: { self: request.url, next: null },
      };
    }
  );

  // DELETE /agent/v1/products/:id (catalog:write)
  app.delete(
    '/agent/v1/products/:id',
    { preHandler: [requireAgentScope('catalog:write')], schema: { tags: ['Agent API'] } },
    async (request) => {
      const { id } = request.params as { id: string };
      const principal = request.agentPrincipal!;
      const res = await softDeleteProduct(
        id,
        {
          actorType: ActorType.AGENT,
          actorId: principal.sub,
          actorLabel: principal.agentName,
          channel: getAgentChannel(request),
          requestId: request.id,
          ipAddress: request.ip,
        },
        false
      );
      return {
        data: res,
        meta: { next_cursor: null, count: 1, request_id: request.id },
        links: { self: request.url, next: null },
      };
    }
  );

  // GET /agent/v1/inventory
  app.get(
    '/agent/v1/inventory',
    { preHandler: [requireAgentScope('inventory:read')], schema: { tags: ['Agent API'] } },
    async (request, reply) => {
      const q = request.query as Record<string, string | undefined>;
      const limit = Math.min(100, Math.max(1, Number(q.limit || 25)));
      const levels = await prisma.inventoryLevel.findMany({
        where: {
          variant: { deletedAt: null },
          ...(q.locationCode ? { location: { code: q.locationCode } } : {}),
        },
        include: { variant: { include: { product: true } }, location: true },
        take: limit + 1,
        ...(q.cursor ? { skip: 1, cursor: { id: q.cursor } } : {}),
        orderBy: { id: 'asc' },
      });

      const hasMore = levels.length > limit;
      const slice = hasMore ? levels.slice(0, limit) : levels;
      const nextCursor = hasMore ? slice[slice.length - 1].id : null;

      await recordAuditLog({
        actorType: ActorType.AGENT,
        actorId: request.agentPrincipal!.sub,
        actorLabel: request.agentPrincipal!.agentName,
        action: 'AGENT_READ_INVENTORY',
        entityType: 'InventoryLevel',
        entityId: 'list',
        afterJson: { count: slice.length },
        requestId: request.id,
        ipAddress: request.ip,
        channel: getAgentChannel(request),
      });

      const data = slice.map((l) =>
        pickFields(
          {
            id: l.id,
            sku: l.variant.sku,
            productTitle: l.variant.product.title,
            locationCode: l.location.code,
            city: l.location.city,
            quantityOnHand: l.quantityOnHand,
            reserved: l.reserved,
            available: l.quantityOnHand - l.reserved,
            reorderPoint: l.reorderPoint,
            reorderQuantity: l.reorderQuantity,
            price: Number(l.variant.price),
          },
          q.fields
        )
      );

      return sendWithEtag(request, reply, {
        data,
        meta: { next_cursor: nextCursor, count: data.length, request_id: request.id },
        links: {
          self: request.url,
          next: nextCursor ? `/agent/v1/inventory?cursor=${nextCursor}&limit=${limit}` : null,
        },
      });
    }
  );

  // GET /agent/v1/inventory/low-stock
  app.get(
    '/agent/v1/inventory/low-stock',
    { preHandler: [requireAgentScope('inventory:read')], schema: { tags: ['Agent API'] } },
    async (request, reply) => {
      const q = request.query as { fields?: string };
      const all = await prisma.inventoryLevel.findMany({
        where: { variant: { deletedAt: null } },
        include: { variant: { include: { product: true } }, location: true },
        orderBy: { quantityOnHand: 'asc' },
      });
      const low = all
        .filter((l) => l.quantityOnHand - l.reserved <= l.reorderPoint)
        .map((l) =>
          pickFields(
            {
              id: l.id,
              sku: l.variant.sku,
              productTitle: l.variant.product.title,
              locationCode: l.location.code,
              city: l.location.city,
              quantityOnHand: l.quantityOnHand,
              reserved: l.reserved,
              available: l.quantityOnHand - l.reserved,
              reorderPoint: l.reorderPoint,
              reorderQuantity: l.reorderQuantity,
            },
            q.fields
          )
        );
      return sendWithEtag(request, reply, {
        data: low,
        meta: { next_cursor: null, count: low.length, request_id: request.id },
        links: { self: request.url, next: null },
      });
    }
  );

  // GET /agent/v1/inventory/:sku
  app.get(
    '/agent/v1/inventory/:sku',
    { preHandler: [requireAgentScope('inventory:read')], schema: { tags: ['Agent API'] } },
    async (request, reply) => {
      const { sku } = request.params as { sku: string };
      const levels = await prisma.inventoryLevel.findMany({
        where: { variant: { sku } },
        include: { variant: { include: { product: true } }, location: true },
      });
      if (levels.length === 0) return reply.status(404).send({ error: `SKU '${sku}' not found.` });
      const data = levels.map((l) => ({
        id: l.id,
        sku: l.variant.sku,
        productTitle: l.variant.product.title,
        locationCode: l.location.code,
        city: l.location.city,
        quantityOnHand: l.quantityOnHand,
        reserved: l.reserved,
        available: l.quantityOnHand - l.reserved,
        reorderPoint: l.reorderPoint,
        reorderQuantity: l.reorderQuantity,
      }));
      return sendWithEtag(request, reply, {
        data,
        meta: { next_cursor: null, count: data.length, request_id: request.id },
        links: { self: request.url, next: null },
      });
    }
  );

  // PATCH /agent/v1/inventory/:sku (inventory:write)
  app.patch(
    '/agent/v1/inventory/:sku',
    { preHandler: [requireAgentScope('inventory:write')], schema: { tags: ['Agent API'] } },
    async (request) => {
      const { sku } = request.params as { sku: string };
      const body = z
        .object({
          locationCodeOrCity: z.string().optional().default('DEL-WH1'),
          delta: z.coerce.number().int().optional(),
          setQuantity: z.coerce.number().int().nonnegative().optional(),
          reorderPoint: z.coerce.number().int().nonnegative().optional(),
          reorderQuantity: z.coerce.number().int().positive().optional(),
          reason: z.string().min(2).default('Agent API inventory update'),
        })
        .parse(request.body);
      const principal = request.agentPrincipal!;
      const result = await adjustInventoryStock(
        { sku, ...body },
        {
          actorType: ActorType.AGENT,
          actorId: principal.sub,
          actorLabel: principal.agentName,
          channel: getAgentChannel(request),
          requestId: request.id,
          ipAddress: request.ip,
        }
      );
      return {
        data: result,
        meta: { next_cursor: null, count: 1, request_id: request.id },
        links: { self: request.url, next: null },
      };
    }
  );

  // GET /agent/v1/sales/summary
  app.get(
    '/agent/v1/sales/summary',
    { preHandler: [requireAgentScope('sales:read')], schema: { tags: ['Agent API'] } },
    async (request, reply) => {
      const q = request.query as { days?: string };
      const days = Math.min(365, Math.max(7, Number(q.days || 90)));
      const since = new Date(Date.now() - days * 86400_000);
      const orders = await prisma.order.findMany({ where: { orderDate: { gte: since } }, include: { lines: true } });

      const byChannel = new Map<string, { revenue: number; orders: number; units: number }>();
      let totalRevenue = 0;
      for (const o of orders) {
        const rev = Number(o.totalAmount);
        totalRevenue += rev;
        const units = o.lines.reduce((s, l) => s + l.quantity, 0);
        const cur = byChannel.get(o.channel) ?? { revenue: 0, orders: 0, units: 0 };
        cur.revenue += rev;
        cur.orders += 1;
        cur.units += units;
        byChannel.set(o.channel, cur);
      }

      return sendWithEtag(request, reply, {
        data: {
          days,
          isSynthetic: true,
          totalRevenue: Math.round(totalRevenue),
          totalOrders: orders.length,
          byChannel: Array.from(byChannel.entries()).map(([channel, v]) => ({ channel, ...v })),
        },
        meta: { next_cursor: null, count: orders.length, request_id: request.id },
        links: { self: request.url, next: null },
      });
    }
  );

  // GET /agent/v1/sales/orders
  app.get(
    '/agent/v1/sales/orders',
    { preHandler: [requireAgentScope('sales:read')], schema: { tags: ['Agent API'] } },
    async (request, reply) => {
      const q = request.query as Record<string, string | undefined>;
      const limit = Math.min(50, Math.max(1, Number(q.limit || 20)));
      const orders = await prisma.order.findMany({
        include: { lines: true },
        take: limit + 1,
        ...(q.cursor ? { skip: 1, cursor: { id: q.cursor } } : {}),
        orderBy: { orderDate: 'desc' },
      });
      const hasMore = orders.length > limit;
      const slice = hasMore ? orders.slice(0, limit) : orders;
      const nextCursor = hasMore ? slice[slice.length - 1].id : null;
      const data = slice.map((o) =>
        pickFields(
          {
            id: o.id,
            orderNumber: o.orderNumber,
            channel: o.channel,
            region: o.region,
            orderDate: o.orderDate,
            status: o.status,
            totalAmount: Number(o.totalAmount),
            isSynthetic: o.isSynthetic,
            lineCount: o.lines.length,
          },
          q.fields
        )
      );
      return sendWithEtag(request, reply, {
        data,
        meta: { next_cursor: nextCursor, count: data.length, request_id: request.id },
        links: {
          self: request.url,
          next: nextCursor ? `/agent/v1/sales/orders?cursor=${nextCursor}&limit=${limit}` : null,
        },
      });
    }
  );

  // GET /agent/v1/admin/stats (admin:read)
  app.get(
    '/agent/v1/admin/stats',
    { preHandler: [requireAgentScope('admin:read')], schema: { tags: ['Agent API'] } },
    async (request) => {
      const [products, variants, orders, agents, auditLogs] = await Promise.all([
        prisma.product.count({ where: { deletedAt: null } }),
        prisma.variant.count({ where: { deletedAt: null } }),
        prisma.order.count(),
        prisma.agent.count({ where: { status: 'ACTIVE' } }),
        prisma.auditLog.count(),
      ]);
      return {
        data: { products, variants, orders, activeAgents: agents, auditLogs },
        meta: { next_cursor: null, count: 1, request_id: request.id },
        links: { self: request.url, next: null },
      };
    }
  );

  // GET /agent/v1/admin/audit (admin:read)
  app.get(
    '/agent/v1/admin/audit',
    { preHandler: [requireAgentScope('admin:read')], schema: { tags: ['Agent API'] } },
    async (request) => {
      const logs = await prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 30 });
      return {
        data: logs,
        meta: { next_cursor: null, count: logs.length, request_id: request.id },
        links: { self: request.url, next: null },
      };
    }
  );

  // Shared MCP -> Backend Tool Execution Bridge (Bearer Agent JWT + Scope verified!)
  app.post(
    '/agent/v1/tools/:toolName',
    { preHandler: [requireAgentAuth], schema: { tags: ['Agent API'] } },
    async (request, reply) => {
      const { toolName } = request.params as { toolName: string };
      const tool = findTool(toolName);
      if (!tool) return reply.status(404).send({ error: `Tool '${toolName}' not found` });

      const principal = request.agentPrincipal!;
      const channel = getAgentChannel(request);
      const ctx = {
        principalType: 'agent' as const,
        actorId: principal.sub,
        actorLabel: principal.agentName,
        agentScopes: principal.scopes,
        channel,
        requestId: request.id,
        ipAddress: request.ip,
      };

      const auth = checkToolAuthorization(tool, ctx);
      if (!auth.allowed) {
        await recordAuditLog({
          actorType: ActorType.AGENT,
          actorId: principal.sub,
          actorLabel: principal.agentName,
          action: `SCOPE_DENIED:${tool.mcpName}`,
          entityType: 'Tool',
          entityId: tool.mcpName,
          afterJson: { required_scope: auth.requiredPermissionOrScope, granted_scopes: principal.scopes },
          requestId: request.id,
          ipAddress: request.ip,
          channel,
        });
        return reply.status(403).send({
          error: auth.reason,
          code: 'INSUFFICIENT_SCOPE',
          required_scope: auth.requiredPermissionOrScope,
          granted_scopes: principal.scopes,
          requestId: request.id,
        });
      }

      const parsed = tool.schema.parse(request.body ?? {});
      const result = await tool.execute(parsed, ctx);

      await recordAuditLog({
        actorType: ActorType.AGENT,
        actorId: principal.sub,
        actorLabel: principal.agentName,
        action: `TOOL_CALLED:${tool.mcpName}`,
        entityType: 'Tool',
        entityId: tool.mcpName,
        afterJson: { args: parsed },
        requestId: request.id,
        ipAddress: request.ip,
        channel,
      });

      return {
        data: result,
        meta: { tool: tool.name, mcpName: tool.mcpName, request_id: request.id },
      };
    }
  );
}
