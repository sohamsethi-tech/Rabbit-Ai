import { z } from 'zod';
import { ActorType, AuditChannel, ProductStatus, Role, SalesChannel } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import {
  AgentScope,
  HumanPermission,
  hasAgentScope,
  hasHumanPermission,
} from '../lib/permissions.js';
import {
  ActorContext,
  adjustInventoryStock,
  createProductWithVariant,
  softDeleteProduct,
  updateProductOrVariant,
} from '../services/inventory.service.js';
import { compileDashboardSpec, DashboardSpecSchema, saveDashboardRecord } from '../services/dashboard.service.js';
import { runInsightsEngine } from '../services/insights.service.js';
import { recordAuditLog } from '../lib/audit.js';

export interface ToolExecutionContext {
  principalType: 'human' | 'agent';
  actorId: string;
  actorLabel: string;
  humanRole?: Role;
  agentScopes?: string[];
  channel: AuditChannel;
  requestId: string;
  ipAddress?: string;
}

export interface ToolPreviewDiff {
  tool: string;
  summary: string;
  affectedCount: number;
  isDestructive: boolean;
  affectedRecords: Array<{ id: string; label: string; before?: unknown; after?: unknown }>;
}

export interface RegisteredTool<TInput extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  mcpName: string;
  description: string;
  schema: TInput;
  humanPermission: HumanPermission;
  agentScope: AgentScope;
  isMutating: boolean;
  isDestructive?: boolean;
  preview?: (input: z.infer<TInput>, ctx: ToolExecutionContext) => Promise<ToolPreviewDiff>;
  execute: (input: z.infer<TInput>, ctx: ToolExecutionContext) => Promise<unknown>;
}

function toActorContext(ctx: ToolExecutionContext): ActorContext {
  return {
    actorType: ctx.principalType === 'agent' ? ActorType.AGENT : ActorType.USER,
    actorId: ctx.actorId,
    actorLabel: ctx.actorLabel,
    channel: ctx.channel,
    requestId: ctx.requestId,
    ipAddress: ctx.ipAddress,
  };
}

export function checkToolAuthorization(tool: RegisteredTool, ctx: ToolExecutionContext): {
  allowed: boolean;
  reason?: string;
  requiredPermissionOrScope?: string;
} {
  if (ctx.principalType === 'human') {
    const role = ctx.humanRole ?? Role.VIEWER;
    if (!hasHumanPermission(role, tool.humanPermission)) {
      return {
        allowed: false,
        reason: `Your role (${role}) lacks permission '${tool.humanPermission}' required for '${tool.name}'.`,
        requiredPermissionOrScope: tool.humanPermission,
      };
    }
    return { allowed: true };
  }
  const scopes = ctx.agentScopes ?? [];
  if (!hasAgentScope(scopes, tool.agentScope)) {
    return {
      allowed: false,
      reason: `Agent lacks scope '${tool.agentScope}' required for '${tool.name}'.`,
      requiredPermissionOrScope: tool.agentScope,
    };
  }
  return { allowed: true };
}

const ProductsSearchSchema = z.object({
  query: z.string().optional(),
  status: z.enum(['ACTIVE', 'DRAFT', 'DISCONTINUED']).optional(),
  maxTotalStock: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(50).optional().default(20),
});

const ProductsGetSchema = z.object({
  idOrHandleOrSku: z.string().min(1),
});

const ProductsCreateSchema = z.object({
  title: z.string().min(1),
  sku: z.string().min(1),
  price: z.number().positive(),
  initialQuantity: z.number().int().nonnegative().optional().default(0),
  location: z.string().optional().default('Delhi'),
  categoryName: z.string().optional(),
  description: z.string().optional(),
  size: z.string().optional(),
  colour: z.string().optional(),
  status: z.enum(['ACTIVE', 'DRAFT', 'DISCONTINUED']).optional().default('ACTIVE'),
});

const ProductsUpdateSchema = z.object({
  idOrSku: z.string().min(1),
  title: z.string().optional(),
  description: z.string().optional(),
  price: z.number().positive().optional(),
  status: z.enum(['ACTIVE', 'DRAFT', 'DISCONTINUED']).optional(),
});

const ProductsDeleteSchema = z.object({
  productId: z.string().optional(),
  discontinuedZeroStockOnly: z.boolean().optional().default(false),
});

const VariantsCreateSchema = z.object({
  productIdOrHandle: z.string().min(1),
  sku: z.string().min(1),
  price: z.number().positive(),
  size: z.string().optional().default('M'),
  colour: z.string().optional().default('Classic'),
});

const VariantsUpdateSchema = z.object({
  sku: z.string().min(1),
  price: z.number().positive().optional(),
  compareAtPrice: z.number().positive().nullable().optional(),
  size: z.string().optional(),
  colour: z.string().optional(),
});

const InventoryGetSchema = z.object({
  sku: z.string().optional(),
  search: z.string().optional(),
  location: z.string().optional(),
  belowUnits: z.number().int().nonnegative().optional(),
  lowStockOnly: z.boolean().optional().default(false),
  limit: z.number().int().min(1).max(100).optional().default(30),
});

const InventoryAdjustSchema = z.object({
  sku: z.string().min(1),
  location: z.string().optional().default('DEL-WH1'),
  delta: z.number().int(),
  reason: z.string().min(2).default('Prompt/Agent stock adjustment'),
  reorderPoint: z.number().int().nonnegative().optional(),
});

const InventorySetSchema = z.object({
  sku: z.string().min(1),
  location: z.string().optional().default('DEL-WH1'),
  quantity: z.number().int().nonnegative(),
  reorderPoint: z.number().int().nonnegative().optional(),
  reorderQuantity: z.number().int().positive().optional(),
  reason: z.string().min(2).default('Stock count override'),
});

const SalesQuerySchema = z.object({
  channel: z.enum(['WEB', 'APP', 'MARKETPLACE', 'RETAIL']).optional(),
  days: z.number().int().min(1).max(365).optional().default(30),
  limit: z.number().int().min(1).max(50).optional().default(20),
});

const SalesSummarySchema = z.object({
  days: z.number().int().min(1).max(365).optional().default(90),
  groupBy: z.enum(['channel', 'month', 'category', 'product']).optional().default('channel'),
  limit: z.number().int().min(1).max(25).optional().default(10),
});

const ImportStartSchema = z.object({
  type: z.enum(['INVENTORY', 'SALES']).default('INVENTORY'),
  note: z.string().optional(),
});

const ExportGenerateSchema = z.object({
  resource: z.enum(['inventory', 'sales']).default('inventory'),
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
  location: z.string().optional(),
  lowStockOnly: z.boolean().optional().default(false),
});

const DashboardCreateSchema = z.object({
  name: z.string().min(1),
  spec: DashboardSpecSchema,
  isPinned: z.boolean().optional().default(false),
});

const DashboardUpdateSchema = z.object({
  dashboardId: z.string().optional(),
  name: z.string().optional(),
  addWidget: DashboardSpecSchema.shape.widgets.element.optional(),
});

const InsightsRunSchema = z.object({
  focus: z.enum(['all', 'stockout', 'dead_stock', 'anomalies']).optional().default('all'),
});

export const TOOL_REGISTRY: RegisteredTool<any>[] = [
  {
    name: 'products.search',
    mcpName: 'search_products',
    description: 'Search products by title, SKU, status, or maximum stock threshold.',
    schema: ProductsSearchSchema,
    humanPermission: 'products:read',
    agentScope: 'catalog:read',
    isMutating: false,
    execute: async (input: z.infer<typeof ProductsSearchSchema>) => {
      const products = await prisma.product.findMany({
        where: {
          deletedAt: null,
          ...(input.status ? { status: input.status as ProductStatus } : {}),
          ...(input.query
            ? {
                OR: [
                  { title: { contains: input.query, mode: 'insensitive' } },
                  { handle: { contains: input.query, mode: 'insensitive' } },
                  { variants: { some: { sku: { contains: input.query, mode: 'insensitive' } } } },
                ],
              }
            : {}),
        },
        include: {
          category: true,
          variants: {
            where: { deletedAt: null },
            include: { inventoryLevels: { include: { location: true } } },
          },
        },
        take: 100,
      });

      const mapped = products
        .map((p) => {
          const totalStock = p.variants.reduce(
            (s, v) => s + v.inventoryLevels.reduce((ls, lv) => ls + lv.quantityOnHand, 0),
            0
          );
          return {
            id: p.id,
            title: p.title,
            handle: p.handle,
            status: p.status,
            category: p.category?.name ?? null,
            totalStock,
            variants: p.variants.map((v) => ({
              sku: v.sku,
              price: Number(v.price),
              currency: v.currency,
              stockByLocation: v.inventoryLevels.map((lv) => ({
                location: lv.location.code,
                city: lv.location.city,
                onHand: lv.quantityOnHand,
                reorderPoint: lv.reorderPoint,
              })),
            })),
          };
        })
        .filter((p) => (input.maxTotalStock !== undefined ? p.totalStock < input.maxTotalStock : true))
        .slice(0, input.limit);

      return { count: mapped.length, products: mapped };
    },
  },
  {
    name: 'products.get',
    mcpName: 'get_product',
    description: 'Get full product details, variants, and inventory levels by product ID, handle, or SKU.',
    schema: ProductsGetSchema,
    humanPermission: 'products:read',
    agentScope: 'catalog:read',
    isMutating: false,
    execute: async (input: z.infer<typeof ProductsGetSchema>) => {
      const product = await prisma.product.findFirst({
        where: {
          deletedAt: null,
          OR: [
            { id: input.idOrHandleOrSku },
            { handle: input.idOrHandleOrSku },
            { variants: { some: { sku: input.idOrHandleOrSku } } },
          ],
        },
        include: {
          category: true,
          variants: { include: { inventoryLevels: { include: { location: true } } } },
        },
      });
      if (!product) throw new Error(`Product '${input.idOrHandleOrSku}' not found.`);
      return product;
    },
  },
  {
    name: 'products.create',
    mcpName: 'create_product',
    description: 'Create a new product with primary variant SKU, price, and optional initial warehouse stock.',
    schema: ProductsCreateSchema,
    humanPermission: 'products:write',
    agentScope: 'catalog:write',
    isMutating: true,
    preview: async (input: z.infer<typeof ProductsCreateSchema>) => ({
      tool: 'products.create',
      summary: `Create product '${input.title}' (SKU ${input.sku}) at ₹${input.price} with ${input.initialQuantity} units in ${input.location}`,
      affectedCount: 1,
      isDestructive: false,
      affectedRecords: [
        {
          id: input.sku,
          label: input.title,
          before: null,
          after: { title: input.title, sku: input.sku, price: input.price, quantity: input.initialQuantity, location: input.location },
        },
      ],
    }),
    execute: async (input: z.infer<typeof ProductsCreateSchema>, ctx) =>
      createProductWithVariant(
        {
          title: input.title,
          sku: input.sku,
          price: input.price,
          initialQuantity: input.initialQuantity,
          locationCodeOrCity: input.location,
          categoryName: input.categoryName,
          description: input.description,
          size: input.size,
          colour: input.colour,
          status: input.status as ProductStatus,
        },
        toActorContext(ctx)
      ),
  },
  {
    name: 'products.update',
    mcpName: 'update_product',
    description: 'Update product title, status, description, or variant price by product ID or SKU.',
    schema: ProductsUpdateSchema,
    humanPermission: 'products:write',
    agentScope: 'catalog:write',
    isMutating: true,
    preview: async (input: z.infer<typeof ProductsUpdateSchema>) => {
      const variant = await prisma.variant.findUnique({ where: { sku: input.idOrSku }, include: { product: true } });
      const product = variant
        ? variant.product
        : await prisma.product.findFirst({ where: { OR: [{ id: input.idOrSku }, { handle: input.idOrSku }] } });
      return {
        tool: 'products.update',
        summary: `Update '${product?.title ?? input.idOrSku}' (${input.idOrSku})`,
        affectedCount: product ? 1 : 0,
        isDestructive: false,
        affectedRecords: product
          ? [
              {
                id: product.id,
                label: product.title,
                before: { title: product.title, status: product.status, price: variant ? Number(variant.price) : undefined },
                after: {
                  title: input.title ?? product.title,
                  status: input.status ?? product.status,
                  price: input.price ?? (variant ? Number(variant.price) : undefined),
                },
              },
            ]
          : [],
      };
    },
    execute: async (input: z.infer<typeof ProductsUpdateSchema>, ctx) =>
      updateProductOrVariant(
        input.idOrSku,
        {
          title: input.title,
          description: input.description,
          price: input.price,
          status: input.status as ProductStatus | undefined,
        },
        toActorContext(ctx)
      ),
  },
  {
    name: 'products.delete',
    mcpName: 'delete_product',
    description: 'Soft-delete a specific product or all discontinued products with zero total stock.',
    schema: ProductsDeleteSchema,
    humanPermission: 'products:soft_delete',
    agentScope: 'catalog:write',
    isMutating: true,
    isDestructive: true,
    preview: async (input: z.infer<typeof ProductsDeleteSchema>) => {
      if (input.discontinuedZeroStockOnly) {
        const candidates = await prisma.product.findMany({
          where: { deletedAt: null, status: ProductStatus.DISCONTINUED },
          include: { variants: { include: { inventoryLevels: true } } },
        });
        const zeroStock = candidates.filter(
          (p) =>
            p.variants.reduce(
              (s, v) => s + v.inventoryLevels.reduce((ls, lv) => ls + lv.quantityOnHand, 0),
              0
            ) === 0
        );
        return {
          tool: 'products.delete',
          summary: `Soft-delete ${zeroStock.length} discontinued product(s) with 0 stock`,
          affectedCount: zeroStock.length,
          isDestructive: true,
          affectedRecords: zeroStock.map((p) => ({
            id: p.id,
            label: p.title,
            before: { status: p.status, deletedAt: null },
            after: { status: 'DISCONTINUED', deletedAt: 'NOW' },
          })),
        };
      }
      const p = input.productId
        ? await prisma.product.findUnique({ where: { id: input.productId } })
        : null;
      return {
        tool: 'products.delete',
        summary: p ? `Soft-delete product '${p.title}'` : 'No matching product found',
        affectedCount: p ? 1 : 0,
        isDestructive: true,
        affectedRecords: p ? [{ id: p.id, label: p.title, before: { deletedAt: null }, after: { deletedAt: 'NOW' } }] : [],
      };
    },
    execute: async (input: z.infer<typeof ProductsDeleteSchema>, ctx) => {
      const actor = toActorContext(ctx);
      if (input.discontinuedZeroStockOnly) {
        const candidates = await prisma.product.findMany({
          where: { deletedAt: null, status: ProductStatus.DISCONTINUED },
          include: { variants: { include: { inventoryLevels: true } } },
        });
        const zeroStock = candidates.filter(
          (p) =>
            p.variants.reduce(
              (s, v) => s + v.inventoryLevels.reduce((ls, lv) => ls + lv.quantityOnHand, 0),
              0
            ) === 0
        );
        const deletedIds: string[] = [];
        for (const p of zeroStock) {
          await softDeleteProduct(p.id, actor, false);
          deletedIds.push(p.id);
        }
        return { deletedCount: deletedIds.length, deletedIds };
      }
      if (!input.productId) throw new Error('Specify productId or discontinuedZeroStockOnly=true');
      return softDeleteProduct(input.productId, actor, false);
    },
  },
  {
    name: 'variants.create',
    mcpName: 'create_variant',
    description: 'Create a new SKU variant under an existing product.',
    schema: VariantsCreateSchema,
    humanPermission: 'products:write',
    agentScope: 'catalog:write',
    isMutating: true,
    execute: async (input: z.infer<typeof VariantsCreateSchema>, ctx) => {
      const product = await prisma.product.findFirst({
        where: { OR: [{ id: input.productIdOrHandle }, { handle: input.productIdOrHandle }] },
      });
      if (!product) throw new Error('Product not found');
      const variant = await prisma.variant.create({
        data: {
          productId: product.id,
          sku: input.sku,
          title: `${input.size} / ${input.colour}`,
          size: input.size,
          colour: input.colour,
          price: input.price,
          currency: 'INR',
        },
      });
      await recordAuditLog({
        ...toActorContext(ctx),
        action: 'VARIANT_CREATED',
        entityType: 'Variant',
        entityId: variant.id,
        afterJson: variant,
      });
      return variant;
    },
  },
  {
    name: 'variants.update',
    mcpName: 'update_variant',
    description: 'Update variant price, compare-at MRP, size, or colour by SKU.',
    schema: VariantsUpdateSchema,
    humanPermission: 'products:write',
    agentScope: 'catalog:write',
    isMutating: true,
    execute: async (input: z.infer<typeof VariantsUpdateSchema>, ctx) =>
      updateProductOrVariant(
        input.sku,
        { price: input.price, compareAtPrice: input.compareAtPrice, size: input.size, colour: input.colour },
        toActorContext(ctx)
      ),
  },
  {
    name: 'inventory.get',
    mcpName: 'get_inventory',
    description: 'Query warehouse inventory levels by SKU, product search, location, or low-stock threshold.',
    schema: InventoryGetSchema,
    humanPermission: 'inventory:read',
    agentScope: 'inventory:read',
    isMutating: false,
    execute: async (input: z.infer<typeof InventoryGetSchema>) => {
      const levels = await prisma.inventoryLevel.findMany({
        where: {
          variant: {
            deletedAt: null,
            ...(input.sku ? { sku: input.sku } : {}),
            ...(input.search
              ? {
                  OR: [
                    { sku: { contains: input.search, mode: 'insensitive' } },
                    { product: { title: { contains: input.search, mode: 'insensitive' } } },
                  ],
                }
              : {}),
          },
          ...(input.location
            ? {
                location: {
                  OR: [
                    { code: { equals: input.location, mode: 'insensitive' } },
                    { city: { contains: input.location, mode: 'insensitive' } },
                  ],
                },
              }
            : {}),
        },
        include: {
          variant: { include: { product: true } },
          location: true,
        },
        orderBy: { quantityOnHand: 'asc' },
      });

      const filtered = levels
        .filter((l) => {
          const avail = l.quantityOnHand - l.reserved;
          if (input.belowUnits !== undefined && avail >= input.belowUnits) return false;
          if (input.lowStockOnly && avail > l.reorderPoint) return false;
          return true;
        })
        .slice(0, input.limit)
        .map((l) => ({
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
        }));

      return { count: filtered.length, items: filtered };
    },
  },
  {
    name: 'inventory.adjust',
    mcpName: 'adjust_inventory',
    description: 'Adjust stock quantity by delta (+/-) and/or update reorderPoint for a SKU at a warehouse location.',
    schema: InventoryAdjustSchema,
    humanPermission: 'inventory:write',
    agentScope: 'inventory:write',
    isMutating: true,
    preview: async (input: z.infer<typeof InventoryAdjustSchema>) => {
      const levels = await prisma.inventoryLevel.findMany({
        where: {
          variant: { sku: input.sku },
          location: {
            OR: [
              { code: { equals: input.location, mode: 'insensitive' } },
              { city: { contains: input.location, mode: 'insensitive' } },
            ],
          },
        },
        include: { variant: { include: { product: true } }, location: true },
      });
      const current = levels[0];
      const beforeQty = current?.quantityOnHand ?? 0;
      const afterQty = beforeQty + input.delta;
      return {
        tool: 'inventory.adjust',
        summary: `Adjust ${input.sku} in ${current?.location.city ?? input.location} by ${input.delta >= 0 ? `+${input.delta}` : input.delta} (${beforeQty} -> ${afterQty}), reason: ${input.reason}`,
        affectedCount: current ? 1 : 0,
        isDestructive: afterQty < 0,
        affectedRecords: current
          ? [
              {
                id: current.id,
                label: `${current.variant.product.title} (${current.variant.sku} @ ${current.location.code})`,
                before: { quantityOnHand: beforeQty, reorderPoint: current.reorderPoint },
                after: {
                  quantityOnHand: afterQty,
                  reorderPoint: input.reorderPoint ?? current.reorderPoint,
                  reason: input.reason,
                },
              },
            ]
          : [],
      };
    },
    execute: async (input: z.infer<typeof InventoryAdjustSchema>, ctx) =>
      adjustInventoryStock(
        {
          sku: input.sku,
          locationCodeOrCity: input.location,
          delta: input.delta,
          reorderPoint: input.reorderPoint,
          reason: input.reason,
        },
        toActorContext(ctx)
      ),
  },
  {
    name: 'inventory.set',
    mcpName: 'set_inventory',
    description: 'Set absolute stock quantity or reorder thresholds for a SKU at a warehouse location.',
    schema: InventorySetSchema,
    humanPermission: 'inventory:write',
    agentScope: 'inventory:write',
    isMutating: true,
    preview: async (input: z.infer<typeof InventorySetSchema>) => {
      const current = await prisma.inventoryLevel.findFirst({
        where: {
          variant: { sku: input.sku },
          location: {
            OR: [
              { code: { equals: input.location, mode: 'insensitive' } },
              { city: { contains: input.location, mode: 'insensitive' } },
            ],
          },
        },
        include: { variant: { include: { product: true } }, location: true },
      });
      return {
        tool: 'inventory.set',
        summary: `Set ${input.sku} in ${current?.location.city ?? input.location} to ${input.quantity} units`,
        affectedCount: current ? 1 : 0,
        isDestructive: false,
        affectedRecords: current
          ? [
              {
                id: current.id,
                label: `${current.variant.product.title} (${current.variant.sku})`,
                before: { quantityOnHand: current.quantityOnHand, reorderPoint: current.reorderPoint },
                after: { quantityOnHand: input.quantity, reorderPoint: input.reorderPoint ?? current.reorderPoint },
              },
            ]
          : [],
      };
    },
    execute: async (input: z.infer<typeof InventorySetSchema>, ctx) =>
      adjustInventoryStock(
        {
          sku: input.sku,
          locationCodeOrCity: input.location,
          setQuantity: input.quantity,
          reorderPoint: input.reorderPoint,
          reorderQuantity: input.reorderQuantity,
          reason: input.reason,
        },
        toActorContext(ctx)
      ),
  },
  {
    name: 'sales.query',
    mcpName: 'sales_query',
    description: 'Query recent sales orders with optional channel and date window filters.',
    schema: SalesQuerySchema,
    humanPermission: 'sales:read',
    agentScope: 'sales:read',
    isMutating: false,
    execute: async (input: z.infer<typeof SalesQuerySchema>) => {
      const since = new Date(Date.now() - input.days * 86400_000);
      const orders = await prisma.order.findMany({
        where: {
          orderDate: { gte: since },
          ...(input.channel ? { channel: input.channel as SalesChannel } : {}),
        },
        include: { lines: true },
        orderBy: { orderDate: 'desc' },
        take: input.limit,
      });
      return {
        count: orders.length,
        orders: orders.map((o) => ({
          orderNumber: o.orderNumber,
          date: o.orderDate.toISOString().slice(0, 10),
          channel: o.channel,
          region: o.region,
          status: o.status,
          totalAmount: Number(o.totalAmount),
          lineCount: o.lines.length,
        })),
      };
    },
  },
  {
    name: 'sales.summary',
    mcpName: 'sales_summary',
    description: 'Aggregate sales revenue and units sold by channel, month, category, or top products.',
    schema: SalesSummarySchema,
    humanPermission: 'sales:read',
    agentScope: 'sales:read',
    isMutating: false,
    execute: async (input: z.infer<typeof SalesSummarySchema>) => {
      const since = new Date(Date.now() - input.days * 86400_000);
      const lines = await prisma.orderLine.findMany({
        where: { order: { orderDate: { gte: since } } },
        include: { order: true, variant: { include: { product: { include: { category: true } } } } },
      });

      const buckets = new Map<string, { revenue: number; units: number; orders: Set<string> }>();
      let totalRevenue = 0;
      let totalUnits = 0;

      for (const l of lines) {
        totalRevenue += Number(l.lineTotal);
        totalUnits += l.quantity;
        let key = l.order.channel as string;
        if (input.groupBy === 'month') key = l.order.orderDate.toISOString().slice(0, 7);
        else if (input.groupBy === 'category') key = l.variant.product.category?.name ?? 'Uncategorized';
        else if (input.groupBy === 'product') key = l.productTitle;

        const b = buckets.get(key) ?? { revenue: 0, units: 0, orders: new Set<string>() };
        b.revenue += Number(l.lineTotal);
        b.units += l.quantity;
        b.orders.add(l.orderId);
        buckets.set(key, b);
      }

      const breakdown = Array.from(buckets.entries())
        .map(([key, b]) => ({
          key,
          revenue: Math.round(b.revenue * 100) / 100,
          unitsSold: b.units,
          ordersCount: b.orders.size,
        }))
        .sort((a, b) => (input.groupBy === 'month' ? a.key.localeCompare(b.key) : b.revenue - a.revenue))
        .slice(0, input.limit);

      return {
        windowDays: input.days,
        totalRevenue: Math.round(totalRevenue * 100) / 100,
        totalUnits,
        groupBy: input.groupBy,
        breakdown,
      };
    },
  },
  {
    name: 'import.start',
    mcpName: 'start_import',
    description: 'Initiate an Excel/CSV upload validation preview flow in the Import/Export Centre.',
    schema: ImportStartSchema,
    humanPermission: 'excel:import',
    agentScope: 'inventory:write',
    isMutating: false,
    execute: async (input: z.infer<typeof ImportStartSchema>) => ({
      action: 'OPEN_IMPORT_FLOW',
      type: input.type,
      uploadEndpoint: `/api/excel/preview?type=${input.type}`,
      message: `Ready for ${input.type} Excel/CSV file upload & validation preview.`,
    }),
  },
  {
    name: 'export.generate',
    mcpName: 'export_inventory',
    description: 'Generate a downloadable Excel (.xlsx) or CSV export for inventory or sales with optional location/low-stock filters.',
    schema: ExportGenerateSchema,
    humanPermission: 'excel:export',
    agentScope: 'inventory:read',
    isMutating: false,
    execute: async (input: z.infer<typeof ExportGenerateSchema>) => {
      const qs = new URLSearchParams({ format: input.format });
      if (input.location) qs.set('locationCode', input.location);
      if (input.lowStockOnly) qs.set('lowStockOnly', 'true');
      const downloadUrl =
        input.resource === 'inventory'
          ? `/api/excel/export/inventory?${qs.toString()}`
          : `/api/excel/export/sales?${qs.toString()}`;
      return {
        resource: input.resource,
        format: input.format,
        downloadUrl,
        message: `Generated ${input.resource} ${input.format.toUpperCase()} export link.`,
      };
    },
  },
  {
    name: 'dashboard.create',
    mcpName: 'generate_dashboard',
    description: 'Compile and save a validated DashboardSpec JSON into a Recharts analytics dashboard.',
    schema: DashboardCreateSchema,
    humanPermission: 'dashboards:write',
    agentScope: 'dashboard:create',
    isMutating: true,
    execute: async (input: z.infer<typeof DashboardCreateSchema>, ctx) => {
      const compiled = await compileDashboardSpec(input.spec);
      let ownerId = ctx.actorId;
      if (ctx.principalType === 'agent') {
        const agent = await prisma.agent.findUnique({ where: { id: ctx.actorId } });
        ownerId = agent?.ownerId ?? (await prisma.user.findFirstOrThrow()).id;
      }
      const saved = await saveDashboardRecord({
        name: input.name,
        spec: compiled.spec,
        ownerId,
        isPinned: input.isPinned,
      });
      await recordAuditLog({
        ...toActorContext(ctx),
        action: 'DASHBOARD_CREATED',
        entityType: 'Dashboard',
        entityId: saved.id,
        afterJson: { name: saved.name, widgetCount: compiled.spec.widgets.length },
      });
      return { dashboard: saved, compiledWidgets: compiled.compiledWidgets };
    },
  },
  {
    name: 'dashboard.update',
    mcpName: 'update_dashboard',
    description: 'Update an existing dashboard (rename or append a new Recharts widget).',
    schema: DashboardUpdateSchema,
    humanPermission: 'dashboards:write',
    agentScope: 'dashboard:create',
    isMutating: true,
    execute: async (input: z.infer<typeof DashboardUpdateSchema>, ctx) => {
      const existing = input.dashboardId
        ? await prisma.dashboard.findUnique({ where: { id: input.dashboardId } })
        : await prisma.dashboard.findFirst({ orderBy: { updatedAt: 'desc' } });
      if (!existing) throw new Error('No dashboard found to update.');

      const spec = DashboardSpecSchema.parse(existing.specJson);
      if (input.name) spec.title = input.name;
      if (input.addWidget) spec.widgets.push(input.addWidget);

      const compiled = await compileDashboardSpec(spec);
      const updated = await saveDashboardRecord({
        id: existing.id,
        name: input.name ?? existing.name,
        spec: compiled.spec,
        ownerId: existing.ownerId,
      });
      await recordAuditLog({
        ...toActorContext(ctx),
        action: 'DASHBOARD_UPDATED',
        entityType: 'Dashboard',
        entityId: updated.id,
        beforeJson: existing.specJson,
        afterJson: updated.specJson,
      });
      return { dashboard: updated, compiledWidgets: compiled.compiledWidgets };
    },
  },
  {
    name: 'insights.run',
    mcpName: 'run_inventory_insights',
    description: 'Run the AI insights engine (days-of-cover, stockout risks, reorder suggestions, dead stock, z-score sales anomalies).',
    schema: InsightsRunSchema,
    humanPermission: 'insights:run',
    agentScope: 'insights:run',
    isMutating: false,
    execute: async () => runInsightsEngine(),
  },
];

export function findTool(nameOrMcpName: string): RegisteredTool | undefined {
  return TOOL_REGISTRY.find((t) => t.name === nameOrMcpName || t.mcpName === nameOrMcpName);
}
