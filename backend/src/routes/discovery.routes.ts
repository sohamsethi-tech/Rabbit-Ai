import { FastifyInstance } from 'fastify';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { buildAgentManifest, buildLlmsTxt } from '../services/setup.service.js';
import { requireHumanAuth } from '../middleware/auth.js';

export async function discoveryRoutes(app: FastifyInstance) {
  app.get('/healthz', async () => {
    await prisma.$queryRaw`SELECT 1`;
    return {
      status: 'ok',
      service: 'agentstock-backend',
      timestamp: new Date().toISOString(),
    };
  });

  app.get('/.well-known/agent.json', async () => {
    const brand = await prisma.brand.findFirst();
    return buildAgentManifest(env.PUBLIC_API_URL, env.MCP_PUBLIC_URL, brand?.name ?? 'Blackberrys');
  });

  app.get('/llms.txt', async (_request, reply) => {
    const brand = await prisma.brand.findFirst();
    reply.header('Content-Type', 'text/plain; charset=utf-8');
    return reply.send(buildLlmsTxt(env.PUBLIC_API_URL, env.MCP_PUBLIC_URL, brand?.name ?? 'Blackberrys'));
  });

  app.get('/api/overview', { preHandler: [requireHumanAuth] }, async () => {
    const [brand, productsCount, variantsCount, levels, orders, recentAudits, insights] = await Promise.all([
      prisma.brand.findFirst(),
      prisma.product.count({ where: { deletedAt: null } }),
      prisma.variant.count({ where: { deletedAt: null } }),
      prisma.inventoryLevel.findMany({ where: { variant: { deletedAt: null } }, include: { location: true } }),
      prisma.order.findMany({ select: { totalAmount: true, channel: true, orderDate: true } }),
      prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 8 }),
      prisma.insight.findMany({ where: { resolvedAt: null }, take: 5, orderBy: { severity: 'asc' } }),
    ]);

    const totalStock = levels.reduce((s, l) => s + l.quantityOnHand, 0);
    const lowStockCount = levels.filter((l) => l.quantityOnHand - l.reserved <= l.reorderPoint).length;
    const stockoutCount = levels.filter((l) => l.quantityOnHand - l.reserved <= 0).length;
    const totalRevenue = orders.reduce((s, o) => s + Number(o.totalAmount), 0);

    const byLocationMap = new Map<string, { location: string; stock: number; lowStock: number }>();
    for (const lv of levels) {
      const cur = byLocationMap.get(lv.location.code) ?? { location: lv.location.city, stock: 0, lowStock: 0 };
      cur.stock += lv.quantityOnHand;
      if (lv.quantityOnHand - lv.reserved <= lv.reorderPoint) cur.lowStock += 1;
      byLocationMap.set(lv.location.code, cur);
    }

    return {
      brand,
      kpis: {
        productsCount,
        variantsCount,
        totalStock,
        lowStockCount,
        stockoutCount,
        totalOrders: orders.length,
        totalRevenue: Math.round(totalRevenue),
      },
      stockByLocation: Array.from(byLocationMap.values()),
      recentAudits,
      topInsights: insights,
    };
  });
}
