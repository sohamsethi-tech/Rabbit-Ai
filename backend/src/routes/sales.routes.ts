import { FastifyInstance } from 'fastify';
import { OrderStatus, SalesChannel } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { requirePermission } from '../middleware/auth.js';

export async function salesRoutes(app: FastifyInstance) {
  app.get(
    '/api/sales/orders',
    { preHandler: [requirePermission('sales:read')], schema: { tags: ['Sales'] } },
    async (request) => {
      const q = request.query as Record<string, string | undefined>;
      const page = Math.max(1, Number(q.page || 1));
      const pageSize = Math.min(100, Math.max(1, Number(q.pageSize || 25)));
      const where = {
        ...(q.channel ? { channel: q.channel as SalesChannel } : {}),
        ...(q.status ? { status: q.status as OrderStatus } : {}),
        ...(q.region ? { region: q.region } : {}),
        ...(q.search
          ? {
              OR: [
                { orderNumber: { contains: q.search, mode: 'insensitive' as const } },
                { lines: { some: { skuSnapshot: { contains: q.search, mode: 'insensitive' as const } } } },
              ],
            }
          : {}),
      };

      const [total, orders] = await Promise.all([
        prisma.order.count({ where }),
        prisma.order.findMany({
          where,
          include: { lines: true },
          orderBy: { orderDate: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);

      return {
        total,
        page,
        pageSize,
        items: orders.map((o) => ({
          ...o,
          subtotal: Number(o.subtotal),
          discountAmount: Number(o.discountAmount),
          totalAmount: Number(o.totalAmount),
          lines: o.lines.map((l) => ({
            ...l,
            unitPrice: Number(l.unitPrice),
            discount: Number(l.discount),
            lineTotal: Number(l.lineTotal),
          })),
        })),
      };
    }
  );

  app.get(
    '/api/sales/summary',
    { preHandler: [requirePermission('sales:read')], schema: { tags: ['Sales'] } },
    async (request) => {
      const q = request.query as { days?: string };
      const days = Math.min(365, Math.max(7, Number(q.days || 180)));
      const since = new Date(Date.now() - days * 86400_000);

      const orders = await prisma.order.findMany({
        where: { orderDate: { gte: since } },
        include: { lines: true },
      });

      const byChannel = new Map<string, { revenue: number; orders: number; units: number }>();
      const byMonth = new Map<string, { revenue: number; orders: number; units: number }>();

      let totalRevenue = 0;
      let totalUnits = 0;

      for (const o of orders) {
        const amt = Number(o.totalAmount);
        const units = o.lines.reduce((s, l) => s + l.quantity, 0);
        totalRevenue += amt;
        totalUnits += units;

        const ch = byChannel.get(o.channel) ?? { revenue: 0, orders: 0, units: 0 };
        ch.revenue += amt;
        ch.orders += 1;
        ch.units += units;
        byChannel.set(o.channel, ch);

        const mo = o.orderDate.toISOString().slice(0, 7);
        const mb = byMonth.get(mo) ?? { revenue: 0, orders: 0, units: 0 };
        mb.revenue += amt;
        mb.orders += 1;
        mb.units += units;
        byMonth.set(mo, mb);
      }

      return {
        days,
        isSyntheticNote: 'Orders & revenue are seeded synthetic data paired with real Blackberrys catalog SKUs.',
        kpis: {
          totalRevenue: Math.round(totalRevenue),
          totalOrders: orders.length,
          totalUnits,
          avgOrderValue: orders.length ? Math.round(totalRevenue / orders.length) : 0,
        },
        byChannel: Array.from(byChannel.entries()).map(([channel, v]) => ({
          channel,
          revenue: Math.round(v.revenue),
          orders: v.orders,
          units: v.units,
        })),
        byMonth: Array.from(byMonth.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, v]) => ({
            month,
            revenue: Math.round(v.revenue),
            orders: v.orders,
            units: v.units,
          })),
      };
    }
  );
}
