import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { PrismaClient, Role, ProductStatus, SalesChannel, OrderStatus, ActorType, AuditChannel, InsightType, InsightSeverity } from '@prisma/client';
import { hashPassword, sha256Hex } from '../src/lib/security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const prisma = new PrismaClient();

function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DEMO_CREDENTIALS = {
  users: [
    { email: 'admin@agentstock.dev', password: 'Admin@AgentStock2026!', name: 'Soham Sethi (Admin)', role: Role.ADMIN },
    { email: 'manager@agentstock.dev', password: 'Manager@AgentStock2026!', name: 'Aarav Mehta (Inventory Manager)', role: Role.INVENTORY_MANAGER },
    { email: 'analyst@agentstock.dev', password: 'Analyst@AgentStock2026!', name: 'Priya Nair (Lead Analyst)', role: Role.ANALYST },
    { email: 'viewer@agentstock.dev', password: 'Viewer@AgentStock2026!', name: 'Kabir Rao (Viewer)', role: Role.VIEWER },
  ],
  agents: [
    {
      name: 'agent-readonly',
      clientId: 'agent-readonly',
      apiKey: 'agsk_readonly_demo_key_2026_soham',
      description: 'Read-only analytics & catalog discovery AI agent',
      scopes: ['catalog:read', 'inventory:read', 'sales:read'],
      rateLimitPerMin: 120,
    },
    {
      name: 'agent-ops',
      clientId: 'agent-ops',
      apiKey: 'agsk_ops_demo_key_2026_soham',
      description: 'Operations AI agent with inventory write & insights permissions',
      scopes: ['catalog:read', 'inventory:read', 'inventory:write', 'sales:read', 'dashboard:create', 'insights:run'],
      rateLimitPerMin: 180,
    },
  ],
};

async function main() {
  const existingUserCount = await prisma.user.count();
  if (existingUserCount > 0) {
    console.log('Database already seeded; skipping startup seed.');
    return;
  }

  console.log('🌱 Seeding AgentStock database...');
  const rng = createRng(42026);

  // Clean existing operational data for deterministic idempotent re-seed
  await prisma.insight.deleteMany();
  await prisma.stockMovement.deleteMany();
  await prisma.orderLine.deleteMany();
  await prisma.order.deleteMany();
  await prisma.inventoryLevel.deleteMany();
  await prisma.variant.deleteMany();
  await prisma.product.deleteMany();
  await prisma.category.deleteMany();
  await prisma.brand.deleteMany();
  await prisma.location.deleteMany();
  await prisma.promptRun.deleteMany();
  await prisma.dashboard.deleteMany();
  await prisma.importJob.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.apiKey.deleteMany();
  await prisma.agent.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.user.deleteMany();

  // 1. Seed Human Users
  const createdUsers: Record<string, { id: string; email: string; role: Role }> = {};
  for (const u of DEMO_CREDENTIALS.users) {
    const passwordHash = await hashPassword(u.password);
    const created = await prisma.user.create({
      data: {
        email: u.email,
        name: u.name,
        passwordHash,
        role: u.role,
        isActive: true,
      },
    });
    createdUsers[u.role] = { id: created.id, email: created.email, role: created.role };
  }
  const adminUser = createdUsers[Role.ADMIN];
  const analystUser = createdUsers[Role.ANALYST];

  // 2. Seed AI Agents + API Keys
  for (const a of DEMO_CREDENTIALS.agents) {
    const agent = await prisma.agent.create({
      data: {
        name: a.name,
        clientId: a.clientId,
        description: a.description,
        ownerId: adminUser.id,
        scopes: a.scopes,
        rateLimitPerMin: a.rateLimitPerMin,
        status: 'ACTIVE',
      },
    });
    await prisma.apiKey.create({
      data: {
        agentId: agent.id,
        keyHash: sha256Hex(a.apiKey),
        prefix: a.apiKey.slice(0, 16),
        label: 'Demo Evaluation Key',
      },
    });
  }

  // 3. Seed Warehouses / Locations
  const locations = await Promise.all([
    prisma.location.create({
      data: { name: 'Delhi NCR Hub', code: 'DEL-WH1', city: 'Delhi', state: 'Delhi', address: 'Okhla Phase III, New Delhi' },
    }),
    prisma.location.create({
      data: { name: 'Mumbai West Hub', code: 'MUM-WH1', city: 'Mumbai', state: 'Maharashtra', address: 'Bhiwandi Logistics Park, Mumbai' },
    }),
    prisma.location.create({
      data: { name: 'Bengaluru South Hub', code: 'BLR-WH1', city: 'Bengaluru', state: 'Karnataka', address: 'Peenya Industrial Area, Bengaluru' },
    }),
  ]);

  // 4. Load Real Brand Catalog (cached in sample-data/raw/active-catalog.json)
  const catalogRaw = await fs.readFile(path.join(ROOT_DIR, 'sample-data', 'raw', 'active-catalog.json'), 'utf8');
  const catalog = JSON.parse(catalogRaw);

  const brand = await prisma.brand.create({
    data: {
      name: catalog.brand.name,
      slug: catalog.brand.slug,
      url: catalog.brand.url,
      platform: catalog.brand.platform,
      currency: catalog.brand.currency || 'INR',
      description: catalog.brand.description,
      logoUrl: catalog.brand.logoUrl,
      dataSourceNote: catalog.brand.dataSourceNote,
    },
  });

  const categoryMap = new Map<string, string>();
  for (const cat of catalog.categories) {
    const c = await prisma.category.create({
      data: {
        brandId: brand.id,
        name: cat.name,
        slug: cat.slug,
        description: cat.description,
      },
    });
    categoryMap.set(cat.slug, c.id);
  }

  const seededVariants: Array<{
    id: string;
    sku: string;
    productTitle: string;
    price: number;
    category: string;
    archetype: 'bestseller' | 'normal' | 'lowstock' | 'stockout' | 'deadstock' | 'discontinued';
  }> = [];

  const seenSkus = new Set<string>();
  const seenHandles = new Set<string>();

  for (let i = 0; i < catalog.products.length; i++) {
    const p = catalog.products[i];
    if (seenHandles.has(p.handle)) continue;
    seenHandles.add(p.handle);

    const product = await prisma.product.create({
      data: {
        brandId: brand.id,
        categoryId: categoryMap.get(p.categorySlug) ?? null,
        title: p.title,
        handle: p.handle,
        description: p.description,
        vendor: p.vendor,
        tags: p.tags || [],
        images: p.images || [],
        status: ProductStatus.ACTIVE,
      },
    });

    for (let vIdx = 0; vIdx < (p.variants || []).length; vIdx++) {
      const v = p.variants[vIdx];
      let sku = String(v.sku);
      if (seenSkus.has(sku)) {
        sku = `${sku}-${i}-${vIdx}`;
      }
      seenSkus.add(sku);

      const variant = await prisma.variant.create({
        data: {
          productId: product.id,
          sku,
          title: v.title || 'Standard',
          size: v.size || 'M',
          colour: v.colour || 'Classic',
          price: v.price,
          compareAtPrice: v.compareAtPrice ?? null,
          currency: v.currency || 'INR',
        },
      });

      let archetype: (typeof seededVariants)[number]['archetype'] = 'normal';
      if (i < 4) archetype = 'bestseller';
      else if (i >= 4 && i < 8) archetype = 'lowstock';
      else if (i === 8 || i === 9) archetype = 'stockout';
      else if (i >= 10 && i < 13) archetype = 'deadstock';

      seededVariants.push({
        id: variant.id,
        sku: variant.sku,
        productTitle: product.title,
        price: Number(v.price),
        category: p.categoryName,
        archetype,
      });
    }
  }

  // Ensure prompt CRUD demo items work smoothly:
  // - Black Chinos (with stock in Mumbai)
  // - 2 Discontinued items with 0 stock (for "Delete all discontinued products with zero stock")
  const trousersCatId = categoryMap.get('men-trousers') ?? categoryMap.get('khakis') ?? Array.from(categoryMap.values())[0];
  const chinosProduct = await prisma.product.create({
    data: {
      brandId: brand.id,
      categoryId: trousersCatId ?? null,
      title: 'Black Chinos - TechPro Slim Fit',
      handle: 'black-chinos-techpro-slim-fit',
      description: 'Blackberrys TechPro stretch black chinos crafted for sharp daily wear.',
      vendor: 'Blackberrys',
      tags: ['CHINOS', 'BLACK', 'TECHPRO', 'SYNTHETIC_DEMO_ITEM'],
      images: [catalog.products[1]?.images?.[0] || catalog.brand.logoUrl].filter(Boolean),
      status: ProductStatus.ACTIVE,
    },
  });
  const chinosVariant = await prisma.variant.create({
    data: {
      productId: chinosProduct.id,
      sku: 'BB-CHINO-BLK-32',
      title: '32 / Black',
      size: '32',
      colour: 'Black',
      price: 2799,
      currency: 'INR',
    },
  });
  seededVariants.push({
    id: chinosVariant.id,
    sku: chinosVariant.sku,
    productTitle: chinosProduct.title,
    price: 2799,
    category: 'men-trousers',
    archetype: 'bestseller',
  });

  const discontinuedSpecs = [
    { title: 'Legacy Linen Blazer - Archive (Discontinued)', handle: 'legacy-linen-blazer-archive', sku: 'BB-DISC-001', price: 4999 },
    { title: 'Season 22 Knit Polo - Archive (Discontinued)', handle: 'season-22-knit-polo-archive', sku: 'BB-DISC-002', price: 1899 },
  ];
  for (const d of discontinuedSpecs) {
    const dp = await prisma.product.create({
      data: {
        brandId: brand.id,
        categoryId: trousersCatId ?? null,
        title: d.title,
        handle: d.handle,
        description: 'End-of-life discontinued catalog SKU with zero remaining warehouse inventory.',
        vendor: 'Blackberrys',
        tags: ['DISCONTINUED', 'ARCHIVE'],
        images: [],
        status: ProductStatus.DISCONTINUED,
      },
    });
    const dv = await prisma.variant.create({
      data: {
        productId: dp.id,
        sku: d.sku,
        title: 'Standard',
        size: 'L',
        colour: 'Charcoal',
        price: d.price,
        currency: 'INR',
      },
    });
    seededVariants.push({
      id: dv.id,
      sku: dv.sku,
      productTitle: dp.title,
      price: d.price,
      category: 'Archive',
      archetype: 'discontinued',
    });
  }

  // 5. Seed Inventory Levels & Initial StockMovement ledger rows
  const movementRows: Array<{
    variantId: string;
    locationId: string;
    inventoryLevelId: string;
    delta: number;
    previousQty: number;
    newQty: number;
    reason: string;
    actorType: ActorType;
    actorId: string;
  }> = [];

  for (const v of seededVariants) {
    for (const loc of locations) {
      let qty = Math.floor(22 + rng() * 58);
      let reserved = Math.floor(rng() * 4);
      let reorderPoint = 15;
      let reorderQuantity = 50;

      if (v.archetype === 'lowstock') {
        qty = Math.floor(2 + rng() * 6);
        reserved = 1;
        reorderPoint = 18;
      } else if (v.archetype === 'stockout') {
        qty = loc.code === 'DEL-WH1' ? 0 : 3;
        reserved = 0;
        reorderPoint = 20;
        reorderQuantity = 60;
      } else if (v.archetype === 'deadstock') {
        qty = Math.floor(45 + rng() * 40);
        reserved = 0;
      } else if (v.archetype === 'discontinued') {
        qty = 0;
        reserved = 0;
        reorderPoint = 0;
        reorderQuantity = 0;
      } else if (v.sku === 'BB-CHINO-BLK-32') {
        qty = loc.code === 'MUM-WH1' ? 42 : 28;
        reserved = 2;
      }

      const level = await prisma.inventoryLevel.create({
        data: {
          variantId: v.id,
          locationId: loc.id,
          quantityOnHand: qty,
          reserved,
          reorderPoint,
          reorderQuantity,
        },
      });

      if (qty > 0) {
        movementRows.push({
          variantId: v.id,
          locationId: loc.id,
          inventoryLevelId: level.id,
          delta: qty,
          previousQty: 0,
          newQty: qty,
          reason: 'Initial synthetic seed stock',
          actorType: ActorType.SYSTEM,
          actorId: 'seed-script',
        });
      }
    }
  }

  await prisma.stockMovement.createMany({ data: movementRows });

  // 6. Seed 12 Months of Synthetic Sales Orders (seasonality, best-sellers, dead stock, z-score anomaly)
  const channels: SalesChannel[] = [SalesChannel.WEB, SalesChannel.APP, SalesChannel.MARKETPLACE, SalesChannel.RETAIL];
  const regions = ['North', 'West', 'South', 'East'];
  const activeForSales = seededVariants.filter((v) => v.archetype !== 'deadstock' && v.archetype !== 'discontinued');
  const now = new Date();
  let orderCounter = 10001;

  for (let daysAgo = 360; daysAgo >= 0; daysAgo--) {
    const date = new Date(now.getTime() - daysAgo * 86400_000);
    const month = date.getUTCMonth(); // 0-11
    // Seasonality: Oct-Dec (9,10,11) festive spike
    const seasonalOrders = month >= 9 ? 4 : month >= 6 ? 3 : 2;
    // Inject deliberate sales anomaly 6 days ago for z-score anomaly detection
    const isAnomalyDay = daysAgo === 6;
    const ordersToday = isAnomalyDay ? 14 : seasonalOrders + (rng() > 0.6 ? 1 : 0);

    for (let o = 0; o < ordersToday; o++) {
      const channel = channels[Math.floor(rng() * channels.length)];
      const region = regions[Math.floor(rng() * regions.length)];
      const lineCount = isAnomalyDay ? 2 : 1 + (rng() > 0.65 ? 1 : 0);
      const selectedLines: Array<{
        variantId: string;
        skuSnapshot: string;
        productTitle: string;
        locationId: string;
        quantity: number;
        unitPrice: number;
        discount: number;
        lineTotal: number;
      }> = [];

      let subtotal = 0;
      let discountTotal = 0;

      for (let l = 0; l < lineCount; l++) {
        // Weight towards bestsellers
        const pool =
          rng() > 0.45
            ? activeForSales.filter((x) => x.archetype === 'bestseller' || x.archetype === 'stockout')
            : activeForSales;
        const v = (pool.length > 0 ? pool : activeForSales)[Math.floor(rng() * (pool.length > 0 ? pool.length : activeForSales.length))];
        const loc = locations[Math.floor(rng() * locations.length)];
        const qty = isAnomalyDay ? 4 + Math.floor(rng() * 4) : 1 + (rng() > 0.75 ? 1 : 0);
        const unitPrice = v.price;
        const discount = rng() > 0.72 ? Math.round(unitPrice * qty * 0.1) : 0;
        const lineTotal = unitPrice * qty - discount;
        subtotal += unitPrice * qty;
        discountTotal += discount;

        selectedLines.push({
          variantId: v.id,
          skuSnapshot: v.sku,
          productTitle: v.productTitle,
          locationId: loc.id,
          quantity: qty,
          unitPrice,
          discount,
          lineTotal,
        });
      }

      await prisma.order.create({
        data: {
          orderNumber: `BB-SYN-${orderCounter++}`,
          channel,
          region,
          customerSegment: rng() > 0.35 ? 'Repeat' : 'New',
          orderDate: date,
          status: rng() > 0.04 ? OrderStatus.FULFILLED : OrderStatus.RETURNED,
          currency: 'INR',
          subtotal,
          discountAmount: discountTotal,
          totalAmount: Math.max(0, subtotal - discountTotal),
          isSynthetic: true,
          lines: { create: selectedLines },
        },
      });
    }
  }

  // 7. Seed Initial Saved Dashboards
  await prisma.dashboard.create({
    data: {
      name: 'Executive Revenue & Stock Health',
      description: 'Monthly revenue performance, channel mix, and regional warehouse stock distribution.',
      ownerId: analystUser.id,
      isPinned: true,
      shareToken: 'exec-stock-health-demo',
      specJson: {
        title: 'Executive Revenue & Stock Health',
        dateRange: '180d',
        widgets: [
          { id: 'w1', title: 'Total Revenue (INR)', type: 'kpi', metric: 'revenue', aggregation: 'sum' },
          { id: 'w2', title: 'Units Sold', type: 'kpi', metric: 'units_sold', aggregation: 'sum' },
          { id: 'w3', title: 'Monthly Revenue by Channel', type: 'bar', metric: 'revenue', dimension: 'month', aggregation: 'sum' },
          { id: 'w4', title: 'Revenue Share by Channel', type: 'pie', metric: 'revenue', dimension: 'channel', aggregation: 'sum' },
          { id: 'w5', title: 'Stock On Hand by Warehouse', type: 'bar', metric: 'stock_on_hand', dimension: 'location', aggregation: 'sum' },
        ],
      },
    },
  });

  // 8. Seed Initial Insights & AuditLog
  const sampleInsightVariant = seededVariants.find((v) => v.archetype === 'stockout') ?? seededVariants[0];
  await prisma.insight.create({
    data: {
      type: InsightType.STOCKOUT_RISK,
      severity: InsightSeverity.CRITICAL,
      title: `Immediate stockout risk on ${sampleInsightVariant.productTitle}`,
      explanation: `SKU ${sampleInsightVariant.sku} is at 0 available units in Delhi NCR Hub while averaging sustained 30-day sales velocity.`,
      variantId: sampleInsightVariant.id,
      locationId: locations[0].id,
      metricValue: 0,
      recommendedAction: 'Create purchase order draft for 60 units to DEL-WH1.',
    },
  });

  await prisma.auditLog.create({
    data: {
      actorType: ActorType.SYSTEM,
      actorId: 'seed-script',
      actorLabel: 'Seed Pipeline',
      action: 'CATALOG_SEEDED',
      entityType: 'Brand',
      entityId: brand.id,
      afterJson: { brand: brand.name, productsCount: catalog.products.length + 3, variantsCount: seededVariants.length },
      requestId: 'seed-init-001',
      channel: AuditChannel.SETUP,
    },
  });

  console.log(`✅ Seeded ${catalog.products.length + 3} products, ${seededVariants.length} variants, 3 warehouses, 4 human users, and 2 agents.`);
}

main()
  .catch((err) => {
    console.error('❌ Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
