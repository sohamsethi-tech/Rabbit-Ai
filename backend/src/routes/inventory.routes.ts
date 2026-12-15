import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ActorType, AuditChannel } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { requirePermission } from '../middleware/auth.js';
import { adjustInventoryStock } from '../services/inventory.service.js';

const AdjustBody = z.object({
  sku: z.string().min(1),
  locationCodeOrCity: z.string().optional(),
  delta: z.coerce.number().int().optional(),
  setQuantity: z.coerce.number().int().nonnegative().optional(),
  reorderPoint: z.coerce.number().int().nonnegative().optional(),
  reorderQuantity: z.coerce.number().int().positive().optional(),
  reason: z.string().min(2),
});

export async function inventoryRoutes(app: FastifyInstance) {
  app.get(
    '/api/inventory',
    { preHandler: [requirePermission('inventory:read')], schema: { tags: ['Inventory'] } },
    async (request) => {
      const q = request.query as Record<string, string | undefined>;
      const levels = await prisma.inventoryLevel.findMany({
        where: {
          variant: {
            deletedAt: null,
            product: { deletedAt: null },
            ...(q.search
              ? {
                  OR: [
                    { sku: { contains: q.search, mode: 'insensitive' } },
                    { product: { title: { contains: q.search, mode: 'insensitive' } } },
                  ],
                }
              : {}),
          },
          ...(q.locationCode ? { location: { code: q.locationCode } } : {}),
        },
        include: {
          variant: { include: { product: { include: { category: true } } } },
          location: true,
        },
        orderBy: [{ quantityOnHand: 'asc' }, { variant: { sku: 'asc' } }],
      });

      const filtered = q.lowStockOnly === 'true'
        ? levels.filter((l) => l.quantityOnHand - l.reserved <= l.reorderPoint)
        : levels;

      const locations = await prisma.location.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } });

      return {
        items: filtered.map((l) => ({
          id: l.id,
          variantId: l.variantId,
          sku: l.variant.sku,
          productId: l.variant.productId,
          productTitle: l.variant.product.title,
          category: l.variant.product.category?.name ?? null,
          size: l.variant.size,
          colour: l.variant.colour,
          price: Number(l.variant.price),
          locationId: l.locationId,
          locationCode: l.location.code,
          city: l.location.city,
          quantityOnHand: l.quantityOnHand,
          reserved: l.reserved,
          available: l.quantityOnHand - l.reserved,
          reorderPoint: l.reorderPoint,
          reorderQuantity: l.reorderQuantity,
          isLowStock: l.quantityOnHand - l.reserved <= l.reorderPoint,
          updatedAt: l.updatedAt,
        })),
        locations,
      };
    }
  );

  app.post(
    '/api/inventory/adjust',
    { preHandler: [requirePermission('inventory:write')], schema: { tags: ['Inventory'], body: AdjustBody } },
    async (request) => {
      const body = AdjustBody.parse(request.body);
      const u = request.humanUser!;
      return adjustInventoryStock(body, {
        actorType: ActorType.USER,
        actorId: u.sub,
        actorLabel: `${u.email} (${u.role})`,
        channel: AuditChannel.WEB,
        requestId: request.id,
        ipAddress: request.ip,
      });
    }
  );

  app.get(
    '/api/inventory/movements',
    { preHandler: [requirePermission('inventory:read')], schema: { tags: ['Inventory'] } },
    async (request) => {
      const q = request.query as { sku?: string; limit?: string };
      const limit = Math.min(200, Number(q.limit || 50));
      const movements = await prisma.stockMovement.findMany({
        where: q.sku ? { variant: { sku: q.sku } } : undefined,
        include: { variant: { include: { product: true } }, location: true },
        orderBy: { createdAt: 'desc' },
        take: limit,
      });
      return { movements };
    }
  );
}
