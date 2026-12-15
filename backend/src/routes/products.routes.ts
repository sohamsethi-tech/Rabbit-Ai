import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ActorType, AuditChannel, ProductStatus } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { requirePermission } from '../middleware/auth.js';
import {
  createProductWithVariant,
  listProducts,
  restoreProduct,
  softDeleteProduct,
  updateProductOrVariant,
} from '../services/inventory.service.js';

const CreateProductBody = z.object({
  title: z.string().min(2),
  description: z.string().optional(),
  vendor: z.string().optional(),
  categoryName: z.string().optional(),
  tags: z.array(z.string()).optional(),
  images: z.array(z.string()).optional(),
  status: z.enum(['ACTIVE', 'DRAFT', 'DISCONTINUED']).optional(),
  sku: z.string().min(2),
  price: z.coerce.number().positive(),
  compareAtPrice: z.coerce.number().positive().nullable().optional(),
  size: z.string().optional(),
  colour: z.string().optional(),
  initialQuantity: z.coerce.number().int().nonnegative().optional(),
  locationCodeOrCity: z.string().optional(),
});

const UpdateProductBody = z.object({
  title: z.string().min(2).optional(),
  description: z.string().optional(),
  status: z.enum(['ACTIVE', 'DRAFT', 'DISCONTINUED']).optional(),
  tags: z.array(z.string()).optional(),
  price: z.coerce.number().positive().optional(),
  compareAtPrice: z.coerce.number().positive().nullable().optional(),
  size: z.string().optional(),
  colour: z.string().optional(),
});

const BulkStatusBody = z.object({
  productIds: z.array(z.string().min(1)).min(1),
  action: z.enum(['ACTIVATE', 'DISCONTINUE', 'SOFT_DELETE', 'RESTORE']),
});

export async function productRoutes(app: FastifyInstance) {
  app.get(
    '/api/products',
    { preHandler: [requirePermission('products:read')], schema: { tags: ['Products'] } },
    async (request) => {
      const q = request.query as Record<string, string | undefined>;
      const res = await listProducts({
        search: q.search,
        status: q.status as ProductStatus | undefined,
        categoryId: q.categoryId,
        includeDeleted: q.includeDeleted === 'true',
        page: q.page ? Number(q.page) : 1,
        pageSize: q.pageSize ? Number(q.pageSize) : 20,
        sortBy: (q.sortBy as 'title' | 'createdAt' | 'updatedAt') || 'updatedAt',
        sortDir: (q.sortDir as 'asc' | 'desc') || 'desc',
      });
      const categories = await prisma.category.findMany({ orderBy: { name: 'asc' } });
      return { ...res, categories };
    }
  );

  app.get(
    '/api/products/:id',
    { preHandler: [requirePermission('products:read')], schema: { tags: ['Products'] } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const product = await prisma.product.findFirst({
        where: { OR: [{ id }, { handle: id }] },
        include: {
          category: true,
          variants: { include: { inventoryLevels: { include: { location: true } } } },
        },
      });
      if (!product) return reply.status(404).send({ error: 'Product not found' });
      return { product };
    }
  );

  app.post(
    '/api/products',
    { preHandler: [requirePermission('products:write')], schema: { tags: ['Products'], body: CreateProductBody } },
    async (request, reply) => {
      const body = CreateProductBody.parse(request.body);
      const u = request.humanUser!;
      const created = await createProductWithVariant(
        { ...body, status: body.status as ProductStatus | undefined },
        {
          actorType: ActorType.USER,
          actorId: u.sub,
          actorLabel: `${u.email} (${u.role})`,
          channel: AuditChannel.WEB,
          requestId: request.id,
          ipAddress: request.ip,
        }
      );
      return reply.status(201).send({ product: created });
    }
  );

  app.patch(
    '/api/products/:id',
    { preHandler: [requirePermission('products:write')], schema: { tags: ['Products'], body: UpdateProductBody } },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = UpdateProductBody.parse(request.body);
      const u = request.humanUser!;
      const updated = await updateProductOrVariant(
        id,
        { ...body, status: body.status as ProductStatus | undefined },
        {
          actorType: ActorType.USER,
          actorId: u.sub,
          actorLabel: `${u.email} (${u.role})`,
          channel: AuditChannel.WEB,
          requestId: request.id,
          ipAddress: request.ip,
        }
      );
      return { product: updated };
    }
  );

  app.delete(
    '/api/products/:id',
    { preHandler: [requirePermission('products:soft_delete')], schema: { tags: ['Products'] } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { hard } = request.query as { hard?: string };
      const u = request.humanUser!;
      const isHard = hard === 'true';
      if (isHard && u.role !== 'ADMIN') {
        return reply.status(403).send({
          error: 'Only Admin can permanently delete products; Inventory Manager may soft-delete only.',
          required_permission: 'products:hard_delete',
        });
      }
      const res = await softDeleteProduct(
        id,
        {
          actorType: ActorType.USER,
          actorId: u.sub,
          actorLabel: `${u.email} (${u.role})`,
          channel: AuditChannel.WEB,
          requestId: request.id,
          ipAddress: request.ip,
        },
        isHard
      );
      return { result: res };
    }
  );

  app.post(
    '/api/products/:id/restore',
    { preHandler: [requirePermission('products:soft_delete')], schema: { tags: ['Products'] } },
    async (request) => {
      const { id } = request.params as { id: string };
      const u = request.humanUser!;
      const product = await restoreProduct(id, {
        actorType: ActorType.USER,
        actorId: u.sub,
        actorLabel: `${u.email} (${u.role})`,
        channel: AuditChannel.WEB,
        requestId: request.id,
        ipAddress: request.ip,
      });
      return { product };
    }
  );

  app.post(
    '/api/products/bulk',
    { preHandler: [requirePermission('products:soft_delete')], schema: { tags: ['Products'], body: BulkStatusBody } },
    async (request) => {
      const body = BulkStatusBody.parse(request.body);
      const u = request.humanUser!;
      const actor = {
        actorType: ActorType.USER,
        actorId: u.sub,
        actorLabel: `${u.email} (${u.role})`,
        channel: AuditChannel.WEB,
        requestId: request.id,
        ipAddress: request.ip,
      };
      for (const id of body.productIds) {
        if (body.action === 'SOFT_DELETE') await softDeleteProduct(id, actor, false);
        else if (body.action === 'RESTORE') await restoreProduct(id, actor);
        else {
          await updateProductOrVariant(
            id,
            { status: body.action === 'ACTIVATE' ? ProductStatus.ACTIVE : ProductStatus.DISCONTINUED },
            actor
          );
        }
      }
      return { updatedCount: body.productIds.length };
    }
  );
}
