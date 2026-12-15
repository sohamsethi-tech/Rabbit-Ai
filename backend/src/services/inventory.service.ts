import { ActorType, AuditChannel, Prisma, ProductStatus } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { recordAuditLog } from '../lib/audit.js';

export interface ActorContext {
  actorType: ActorType;
  actorId: string;
  actorLabel: string;
  channel: AuditChannel;
  requestId: string;
  ipAddress?: string;
}

function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export async function listProducts(params: {
  search?: string;
  status?: ProductStatus;
  categoryId?: string;
  includeDeleted?: boolean;
  page?: number;
  pageSize?: number;
  sortBy?: 'title' | 'createdAt' | 'updatedAt';
  sortDir?: 'asc' | 'desc';
}) {
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
  const where: Prisma.ProductWhereInput = {
    ...(params.includeDeleted ? {} : { deletedAt: null }),
    ...(params.status ? { status: params.status } : {}),
    ...(params.categoryId ? { categoryId: params.categoryId } : {}),
    ...(params.search
      ? {
          OR: [
            { title: { contains: params.search, mode: 'insensitive' } },
            { handle: { contains: params.search, mode: 'insensitive' } },
            { vendor: { contains: params.search, mode: 'insensitive' } },
            { variants: { some: { sku: { contains: params.search, mode: 'insensitive' } } } },
          ],
        }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      include: {
        category: true,
        variants: {
          where: params.includeDeleted ? {} : { deletedAt: null },
          include: {
            inventoryLevels: {
              include: { location: true },
            },
          },
        },
      },
      orderBy: { [params.sortBy ?? 'updatedAt']: params.sortDir ?? 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return { total, page, pageSize, items };
}

export async function createProductWithVariant(
  input: {
    title: string;
    description?: string;
    vendor?: string;
    categoryName?: string;
    tags?: string[];
    images?: string[];
    status?: ProductStatus;
    sku: string;
    price: number;
    compareAtPrice?: number | null;
    size?: string;
    colour?: string;
    initialQuantity?: number;
    locationCodeOrCity?: string;
  },
  actor: ActorContext
) {
  return prisma.$transaction(async (tx) => {
    const brand = await tx.brand.findFirst();
    if (!brand) throw new Error('No brand configured in database. Run seed or brand setup first.');

    let categoryId: string | null = null;
    if (input.categoryName) {
      const catSlug = slugify(input.categoryName);
      const cat = await tx.category.upsert({
        where: { brandId_slug: { brandId: brand.id, slug: catSlug } },
        update: {},
        create: { brandId: brand.id, name: input.categoryName, slug: catSlug },
      });
      categoryId = cat.id;
    }

    const baseHandle = slugify(input.title);
    const existingHandle = await tx.product.findUnique({ where: { handle: baseHandle } });
    const handle = existingHandle ? `${baseHandle}-${Date.now().toString().slice(-4)}` : baseHandle;

    const product = await tx.product.create({
      data: {
        brandId: brand.id,
        categoryId,
        title: input.title,
        handle,
        description: input.description ?? `${input.title} managed in AgentStock.`,
        vendor: input.vendor ?? brand.name,
        tags: input.tags ?? [],
        images: input.images ?? [],
        status: input.status ?? ProductStatus.ACTIVE,
      },
    });

    const variant = await tx.variant.create({
      data: {
        productId: product.id,
        sku: input.sku,
        title: [input.size, input.colour].filter(Boolean).join(' / ') || 'Standard',
        size: input.size ?? 'M',
        colour: input.colour ?? 'Default',
        price: input.price,
        compareAtPrice: input.compareAtPrice ?? null,
        currency: brand.currency,
      },
    });

    const locations = await tx.location.findMany({ where: { isActive: true } });
    const targetLoc = input.locationCodeOrCity
      ? locations.find(
          (l) =>
            l.code.toLowerCase() === input.locationCodeOrCity!.toLowerCase() ||
            l.city.toLowerCase().includes(input.locationCodeOrCity!.toLowerCase()) ||
            l.name.toLowerCase().includes(input.locationCodeOrCity!.toLowerCase())
        ) ?? locations[0]
      : locations[0];

    for (const loc of locations) {
      const qty = targetLoc && loc.id === targetLoc.id ? Math.max(0, input.initialQuantity ?? 0) : 0;
      const level = await tx.inventoryLevel.create({
        data: {
          variantId: variant.id,
          locationId: loc.id,
          quantityOnHand: qty,
          reserved: 0,
          reorderPoint: 15,
          reorderQuantity: 50,
        },
      });
      if (qty > 0) {
        await tx.stockMovement.create({
          data: {
            variantId: variant.id,
            locationId: loc.id,
            inventoryLevelId: level.id,
            delta: qty,
            previousQty: 0,
            newQty: qty,
            reason: 'Initial stock on product creation',
            referenceType: 'Product',
            referenceId: product.id,
            actorType: actor.actorType,
            actorId: actor.actorId,
          },
        });
      }
    }

    await recordAuditLog(
      {
        ...actor,
        action: 'PRODUCT_CREATED',
        entityType: 'Product',
        entityId: product.id,
        beforeJson: null,
        afterJson: { product, variant, initialQuantity: input.initialQuantity ?? 0, location: targetLoc?.code },
      },
      tx
    );

    return tx.product.findUniqueOrThrow({
      where: { id: product.id },
      include: { category: true, variants: { include: { inventoryLevels: { include: { location: true } } } } },
    });
  });
}

export async function updateProductOrVariant(
  idOrSku: string,
  updates: {
    title?: string;
    description?: string;
    status?: ProductStatus;
    tags?: string[];
    price?: number;
    compareAtPrice?: number | null;
    size?: string;
    colour?: string;
  },
  actor: ActorContext
) {
  return prisma.$transaction(async (tx) => {
    const byVariant = await tx.variant.findUnique({ where: { sku: idOrSku }, include: { product: true } });
    const product = byVariant
      ? byVariant.product
      : await tx.product.findFirst({ where: { OR: [{ id: idOrSku }, { handle: idOrSku }] }, include: { variants: true } });

    if (!product) throw new Error(`Product or SKU '${idOrSku}' not found.`);

    const before = await tx.product.findUnique({ where: { id: product.id }, include: { variants: true } });

    if (updates.title !== undefined || updates.description !== undefined || updates.status !== undefined || updates.tags !== undefined) {
      await tx.product.update({
        where: { id: product.id },
        data: {
          ...(updates.title !== undefined ? { title: updates.title } : {}),
          ...(updates.description !== undefined ? { description: updates.description } : {}),
          ...(updates.status !== undefined ? { status: updates.status } : {}),
          ...(updates.tags !== undefined ? { tags: updates.tags } : {}),
        },
      });
    }

    if (updates.price !== undefined || updates.compareAtPrice !== undefined || updates.size !== undefined || updates.colour !== undefined) {
      const targetVariantId = byVariant?.id ?? (await tx.variant.findFirst({ where: { productId: product.id } }))?.id;
      if (targetVariantId) {
        await tx.variant.update({
          where: { id: targetVariantId },
          data: {
            ...(updates.price !== undefined ? { price: updates.price } : {}),
            ...(updates.compareAtPrice !== undefined ? { compareAtPrice: updates.compareAtPrice } : {}),
            ...(updates.size !== undefined ? { size: updates.size } : {}),
            ...(updates.colour !== undefined ? { colour: updates.colour } : {}),
          },
        });
      }
    }

    const after = await tx.product.findUniqueOrThrow({
      where: { id: product.id },
      include: { category: true, variants: { include: { inventoryLevels: { include: { location: true } } } } },
    });

    await recordAuditLog(
      {
        ...actor,
        action: 'PRODUCT_UPDATED',
        entityType: 'Product',
        entityId: product.id,
        beforeJson: before,
        afterJson: after,
      },
      tx
    );

    return after;
  });
}

export async function softDeleteProduct(id: string, actor: ActorContext, hard = false) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.product.findUnique({ where: { id }, include: { variants: true } });
    if (!before) throw new Error(`Product '${id}' not found.`);

    if (hard) {
      await tx.product.delete({ where: { id } });
      await recordAuditLog(
        {
          ...actor,
          action: 'PRODUCT_HARD_DELETED',
          entityType: 'Product',
          entityId: id,
          beforeJson: before,
          afterJson: null,
        },
        tx
      );
      return { deleted: true, hard: true, id };
    }

    const updated = await tx.product.update({
      where: { id },
      data: { deletedAt: new Date(), status: ProductStatus.DISCONTINUED },
    });
    await tx.variant.updateMany({
      where: { productId: id },
      data: { deletedAt: new Date(), isActive: false },
    });
    await recordAuditLog(
      {
        ...actor,
        action: 'PRODUCT_SOFT_DELETED',
        entityType: 'Product',
        entityId: id,
        beforeJson: before,
        afterJson: updated,
      },
      tx
    );
    return updated;
  });
}

export async function restoreProduct(id: string, actor: ActorContext) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.product.findUnique({ where: { id } });
    if (!before) throw new Error(`Product '${id}' not found.`);

    const updated = await tx.product.update({
      where: { id },
      data: { deletedAt: null, status: ProductStatus.ACTIVE },
    });
    await tx.variant.updateMany({
      where: { productId: id },
      data: { deletedAt: null, isActive: true },
    });
    await recordAuditLog(
      {
        ...actor,
        action: 'PRODUCT_RESTORED',
        entityType: 'Product',
        entityId: id,
        beforeJson: before,
        afterJson: updated,
      },
      tx
    );
    return updated;
  });
}

export async function adjustInventoryStock(
  params: {
    sku: string;
    locationCodeOrCity?: string;
    delta?: number;
    setQuantity?: number;
    reorderPoint?: number;
    reorderQuantity?: number;
    reason: string;
  },
  actor: ActorContext
) {
  return prisma.$transaction(async (tx) => {
    const variant = await tx.variant.findUnique({
      where: { sku: params.sku },
      include: { product: true },
    });
    if (!variant) throw new Error(`SKU '${params.sku}' not found.`);

    const locations = await tx.location.findMany({ where: { isActive: true } });
    const location = params.locationCodeOrCity
      ? locations.find(
          (l) =>
            l.code.toLowerCase() === params.locationCodeOrCity!.toLowerCase() ||
            l.city.toLowerCase().includes(params.locationCodeOrCity!.toLowerCase()) ||
            l.name.toLowerCase().includes(params.locationCodeOrCity!.toLowerCase())
        )
      : locations[0];

    if (!location) {
      throw new Error(`Location '${params.locationCodeOrCity}' not found.`);
    }

    const existing = await tx.inventoryLevel.findUnique({
      where: { variantId_locationId: { variantId: variant.id, locationId: location.id } },
    });

    const previousQty = existing?.quantityOnHand ?? 0;
    let newQty = previousQty;
    if (params.setQuantity !== undefined) {
      newQty = params.setQuantity;
    } else if (params.delta !== undefined) {
      newQty = previousQty + params.delta;
    }

    if (newQty < 0) {
      throw new Error(`Insufficient stock at ${location.code}: current ${previousQty}, requested delta ${params.delta}`);
    }

    const delta = newQty - previousQty;

    const updated = await tx.inventoryLevel.upsert({
      where: { variantId_locationId: { variantId: variant.id, locationId: location.id } },
      update: {
        quantityOnHand: newQty,
        ...(params.reorderPoint !== undefined ? { reorderPoint: params.reorderPoint } : {}),
        ...(params.reorderQuantity !== undefined ? { reorderQuantity: params.reorderQuantity } : {}),
      },
      create: {
        variantId: variant.id,
        locationId: location.id,
        quantityOnHand: newQty,
        reserved: 0,
        reorderPoint: params.reorderPoint ?? 15,
        reorderQuantity: params.reorderQuantity ?? 50,
      },
      include: {
        variant: { include: { product: true } },
        location: true,
      },
    });

    const movement = await tx.stockMovement.create({
      data: {
        variantId: variant.id,
        locationId: location.id,
        inventoryLevelId: updated.id,
        delta,
        previousQty,
        newQty,
        reason: params.reason,
        referenceType: 'InventoryAdjustment',
        referenceId: updated.id,
        actorType: actor.actorType,
        actorId: actor.actorId,
      },
    });

    await recordAuditLog(
      {
        ...actor,
        action: params.setQuantity !== undefined ? 'INVENTORY_SET' : 'INVENTORY_ADJUSTED',
        entityType: 'InventoryLevel',
        entityId: updated.id,
        beforeJson: existing ?? { variantId: variant.id, locationId: location.id, quantityOnHand: 0, reorderPoint: 15 },
        afterJson: updated,
      },
      tx
    );

    return { level: updated, movement };
  });
}
