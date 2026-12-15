import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';

export const DashboardWidgetSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(120),
  type: z.enum(['kpi', 'bar', 'line', 'area', 'pie', 'table']),
  metric: z.enum([
    'revenue',
    'units_sold',
    'orders',
    'stock_on_hand',
    'low_stock_count',
    'sell_through_rate',
    'days_of_cover',
  ]),
  dimension: z
    .enum(['month', 'category', 'product', 'location', 'channel', 'region', 'none'])
    .optional()
    .default('none'),
  aggregation: z.enum(['sum', 'avg', 'count']).optional().default('sum'),
  limit: z.number().int().min(1).max(50).optional().default(12),
  filters: z
    .object({
      channel: z.enum(['WEB', 'APP', 'MARKETPLACE', 'RETAIL']).optional(),
      locationCode: z.string().optional(),
      category: z.string().optional(),
    })
    .optional(),
});

export const DashboardSpecSchema = z.object({
  title: z.string().min(1).max(140),
  description: z.string().max(400).optional(),
  dateRange: z.enum(['30d', '90d', '180d', '365d']).default('180d'),
  widgets: z.array(DashboardWidgetSchema).min(1).max(12),
});

export type DashboardSpec = z.infer<typeof DashboardSpecSchema>;
export type DashboardWidget = z.infer<typeof DashboardWidgetSchema>;

export interface CompiledWidgetResult {
  id: string;
  title: string;
  type: DashboardWidget['type'];
  metric: DashboardWidget['metric'];
  dimension: DashboardWidget['dimension'];
  scalarValue?: number;
  rows: Array<Record<string, string | number>>;
}

function daysFromRange(range: DashboardSpec['dateRange']): number {
  switch (range) {
    case '30d':
      return 30;
    case '90d':
      return 90;
    case '180d':
      return 180;
    case '365d':
    default:
      return 365;
  }
}

export async function compileDashboardSpec(specInput: unknown): Promise<{
  spec: DashboardSpec;
  compiledWidgets: CompiledWidgetResult[];
}> {
  const spec = DashboardSpecSchema.parse(specInput);
  const days = daysFromRange(spec.dateRange);
  const since = new Date(Date.now() - days * 86400_000);

  const [orderLines, inventoryLevels] = await Promise.all([
    prisma.orderLine.findMany({
      where: {
        order: { orderDate: { gte: since } },
      },
      include: {
        order: true,
        location: true,
        variant: { include: { product: { include: { category: true } } } },
      },
    }),
    prisma.inventoryLevel.findMany({
      where: { variant: { deletedAt: null } },
      include: {
        location: true,
        variant: { include: { product: { include: { category: true } } } },
      },
    }),
  ]);

  const compiledWidgets: CompiledWidgetResult[] = [];

  for (const w of spec.widgets) {
    const filteredLines = orderLines.filter((l) => {
      if (w.filters?.channel && l.order.channel !== w.filters.channel) return false;
      if (w.filters?.locationCode && l.location?.code !== w.filters.locationCode) return false;
      if (
        w.filters?.category &&
        l.variant.product.category?.name.toLowerCase() !== w.filters.category.toLowerCase()
      ) {
        return false;
      }
      return true;
    });

    const filteredInv = inventoryLevels.filter((lv) => {
      if (w.filters?.locationCode && lv.location.code !== w.filters.locationCode) return false;
      if (
        w.filters?.category &&
        lv.variant.product.category?.name.toLowerCase() !== w.filters.category.toLowerCase()
      ) {
        return false;
      }
      return true;
    });

    if (w.type === 'kpi' || w.dimension === 'none') {
      let val = 0;
      if (w.metric === 'revenue') {
        val = filteredLines.reduce((acc, l) => acc + Number(l.lineTotal), 0);
      } else if (w.metric === 'units_sold') {
        val = filteredLines.reduce((acc, l) => acc + l.quantity, 0);
      } else if (w.metric === 'orders') {
        val = new Set(filteredLines.map((l) => l.orderId)).size;
      } else if (w.metric === 'stock_on_hand') {
        val = filteredInv.reduce((acc, lv) => acc + lv.quantityOnHand, 0);
      } else if (w.metric === 'low_stock_count') {
        val = filteredInv.filter((lv) => lv.quantityOnHand - lv.reserved <= lv.reorderPoint).length;
      } else if (w.metric === 'sell_through_rate') {
        const sold = filteredLines.reduce((acc, l) => acc + l.quantity, 0);
        const stock = filteredInv.reduce((acc, lv) => acc + lv.quantityOnHand, 0);
        val = sold + stock > 0 ? Math.round((sold / (sold + stock)) * 1000) / 10 : 0;
      } else if (w.metric === 'days_of_cover') {
        const sold = filteredLines.reduce((acc, l) => acc + l.quantity, 0);
        const daily = sold / Math.max(1, days);
        const stock = filteredInv.reduce((acc, lv) => acc + lv.quantityOnHand, 0);
        val = daily > 0 ? Math.round((stock / daily) * 10) / 10 : 999;
      }

      compiledWidgets.push({
        id: w.id,
        title: w.title,
        type: w.type,
        metric: w.metric,
        dimension: w.dimension,
        scalarValue: Math.round(val * 100) / 100,
        rows: [{ label: w.title, value: Math.round(val * 100) / 100 }],
      });
      continue;
    }

    // Grouped aggregation by dimension
    const buckets = new Map<
      string,
      { revenue: number; unitsSold: number; orders: Set<string>; stock: number; lowStock: number }
    >();

    const ensureBucket = (key: string) => {
      let b = buckets.get(key);
      if (!b) {
        b = { revenue: 0, unitsSold: 0, orders: new Set(), stock: 0, lowStock: 0 };
        buckets.set(key, b);
      }
      return b;
    };

    for (const l of filteredLines) {
      let key = 'Other';
      if (w.dimension === 'month') key = l.order.orderDate.toISOString().slice(0, 7);
      else if (w.dimension === 'category') key = l.variant.product.category?.name ?? 'Uncategorized';
      else if (w.dimension === 'product') key = l.productTitle.slice(0, 32);
      else if (w.dimension === 'location') key = l.location?.city ?? 'Unassigned';
      else if (w.dimension === 'channel') key = l.order.channel;
      else if (w.dimension === 'region') key = l.order.region;

      const b = ensureBucket(key);
      b.revenue += Number(l.lineTotal);
      b.unitsSold += l.quantity;
      b.orders.add(l.orderId);
    }

    for (const lv of filteredInv) {
      if (w.dimension === 'month' || w.dimension === 'channel' || w.dimension === 'region') continue;
      let key = 'Other';
      if (w.dimension === 'category') key = lv.variant.product.category?.name ?? 'Uncategorized';
      else if (w.dimension === 'product') key = lv.variant.product.title.slice(0, 32);
      else if (w.dimension === 'location') key = lv.location.city;
      const b = ensureBucket(key);
      b.stock += lv.quantityOnHand;
      if (lv.quantityOnHand - lv.reserved <= lv.reorderPoint) b.lowStock += 1;
    }

    let rows = Array.from(buckets.entries()).map(([label, b]) => {
      let value = 0;
      if (w.metric === 'revenue') value = Math.round(b.revenue * 100) / 100;
      else if (w.metric === 'units_sold') value = b.unitsSold;
      else if (w.metric === 'orders') value = b.orders.size;
      else if (w.metric === 'stock_on_hand') value = b.stock;
      else if (w.metric === 'low_stock_count') value = b.lowStock;
      else if (w.metric === 'sell_through_rate') {
        value = b.unitsSold + b.stock > 0 ? Math.round((b.unitsSold / (b.unitsSold + b.stock)) * 1000) / 10 : 0;
      } else if (w.metric === 'days_of_cover') {
        const daily = b.unitsSold / Math.max(1, days);
        value = daily > 0 ? Math.round((b.stock / daily) * 10) / 10 : 999;
      }

      return {
        label,
        value,
        unitsSold: b.unitsSold,
        stockOnHand: b.stock,
        revenue: Math.round(b.revenue),
      };
    });

    if (w.dimension === 'month') {
      rows.sort((a, b) => String(a.label).localeCompare(String(b.label)));
    } else {
      rows.sort((a, b) => Number(b.value) - Number(a.value));
    }
    rows = rows.slice(0, w.limit);

    compiledWidgets.push({
      id: w.id,
      title: w.title,
      type: w.type,
      metric: w.metric,
      dimension: w.dimension,
      rows,
    });
  }

  return { spec, compiledWidgets };
}

export async function saveDashboardRecord(params: {
  id?: string;
  name: string;
  description?: string;
  spec: DashboardSpec;
  ownerId: string;
  isPinned?: boolean;
}) {
  if (params.id) {
    return prisma.dashboard.update({
      where: { id: params.id },
      data: {
        name: params.name,
        description: params.description,
        specJson: params.spec as any,
        ...(params.isPinned !== undefined ? { isPinned: params.isPinned } : {}),
      },
    });
  }

  return prisma.dashboard.create({
    data: {
      name: params.name,
      description: params.description ?? params.spec.description,
      specJson: params.spec as any,
      ownerId: params.ownerId,
      isPinned: params.isPinned ?? false,
      shareToken: crypto.randomBytes(8).toString('hex'),
    },
  });
}
