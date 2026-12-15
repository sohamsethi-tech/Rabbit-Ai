import ExcelJS from 'exceljs';
import { InsightSeverity, InsightType } from '@prisma/client';
import { prisma } from '../lib/prisma.js';

export interface ReorderSuggestion {
  variantId: string;
  sku: string;
  productTitle: string;
  locationId: string;
  locationCode: string;
  city: string;
  available: number;
  reorderPoint: number;
  movingAvgDailyDemand: number;
  daysOfCover: number;
  suggestedReorderQty: number;
  unitPrice: number;
  estimatedPoCost: number;
  riskSeverity: InsightSeverity;
}

export async function runInsightsEngine() {
  const now = new Date();
  const since30 = new Date(now.getTime() - 30 * 86400_000);
  const since90 = new Date(now.getTime() - 90 * 86400_000);

  const [levels, recentLines30, recentLines90, dailyOrders30] = await Promise.all([
    prisma.inventoryLevel.findMany({
      where: { variant: { deletedAt: null, product: { deletedAt: null, status: 'ACTIVE' } } },
      include: {
        variant: { include: { product: true } },
        location: true,
      },
    }),
    prisma.orderLine.findMany({
      where: { order: { orderDate: { gte: since30 } } },
      select: { variantId: true, locationId: true, quantity: true },
    }),
    prisma.orderLine.findMany({
      where: { order: { orderDate: { gte: since90 } } },
      select: { variantId: true, quantity: true },
    }),
    prisma.order.findMany({
      where: { orderDate: { gte: since30 } },
      select: { orderDate: true, totalAmount: true },
    }),
  ]);

  const sold30ByVarLoc = new Map<string, number>();
  for (const l of recentLines30) {
    const key = `${l.variantId}::${l.locationId ?? 'any'}`;
    sold30ByVarLoc.set(key, (sold30ByVarLoc.get(key) ?? 0) + l.quantity);
  }

  const sold90ByVar = new Map<string, number>();
  for (const l of recentLines90) {
    sold90ByVar.set(l.variantId, (sold90ByVar.get(l.variantId) ?? 0) + l.quantity);
  }

  const generatedInsights: Array<{
    type: InsightType;
    severity: InsightSeverity;
    title: string;
    explanation: string;
    variantId?: string;
    locationId?: string;
    metricValue: number;
    recommendedAction: string;
    payloadJson?: Record<string, unknown>;
  }> = [];

  const reorderDrafts: ReorderSuggestion[] = [];

  for (const lv of levels) {
    const available = Math.max(0, lv.quantityOnHand - lv.reserved);
    const units30 = sold30ByVarLoc.get(`${lv.variantId}::${lv.locationId}`) ?? 0;
    const movingAvgDaily = Math.max(0.15, units30 / 30);
    const daysOfCover = Math.round((available / movingAvgDaily) * 10) / 10;

    // 14-day lead time + 14-day safety buffer = 28-day target cover
    const suggestedReorderPoint = Math.max(10, Math.ceil(movingAvgDaily * 14));
    const targetStock = Math.ceil(movingAvgDaily * 35);
    const suggestedReorderQty = Math.max(lv.reorderQuantity, targetStock - available, 20);

    if (available === 0 || daysOfCover < 7 || available <= lv.reorderPoint) {
      const severity = available === 0 || daysOfCover < 4 ? InsightSeverity.CRITICAL : InsightSeverity.WARNING;
      reorderDrafts.push({
        variantId: lv.variantId,
        sku: lv.variant.sku,
        productTitle: lv.variant.product.title,
        locationId: lv.locationId,
        locationCode: lv.location.code,
        city: lv.location.city,
        available,
        reorderPoint: suggestedReorderPoint,
        movingAvgDailyDemand: Math.round(movingAvgDaily * 100) / 100,
        daysOfCover,
        suggestedReorderQty,
        unitPrice: Number(lv.variant.price),
        estimatedPoCost: Math.round(suggestedReorderQty * Number(lv.variant.price) * 0.55),
        riskSeverity: severity,
      });

      if (generatedInsights.filter((i) => i.type === InsightType.STOCKOUT_RISK).length < 10) {
        generatedInsights.push({
          type: InsightType.STOCKOUT_RISK,
          severity,
          title: `${available === 0 ? 'Stockout' : 'Low Stock Risk'}: ${lv.variant.product.title} (${lv.location.code})`,
          explanation: `SKU ${lv.variant.sku} has ${available} available units in ${lv.location.city}. At ${movingAvgDaily.toFixed(2)} units/day (30d moving average), estimated cover is ${daysOfCover} days.`,
          variantId: lv.variantId,
          locationId: lv.locationId,
          metricValue: daysOfCover,
          recommendedAction: `Raise reorder point to ${suggestedReorderPoint} and create PO for ${suggestedReorderQty} units.`,
          payloadJson: { sku: lv.variant.sku, locationCode: lv.location.code, available, daysOfCover, suggestedReorderQty },
        });
      }
    }

    // Dead-stock detection: >= 35 units on hand and 0 units sold across 90 days
    const totalSold90 = sold90ByVar.get(lv.variantId) ?? 0;
    if (available >= 35 && totalSold90 === 0 && generatedInsights.filter((i) => i.type === InsightType.DEAD_STOCK).length < 6) {
      generatedInsights.push({
        type: InsightType.DEAD_STOCK,
        severity: InsightSeverity.INFO,
        title: `Dead Stock Alert: ${lv.variant.product.title} (${lv.location.code})`,
        explanation: `${available} units sitting in ${lv.location.city} with 0 units sold over the last 90 days (locked capital: ₹${Math.round(available * Number(lv.variant.price))}).`,
        variantId: lv.variantId,
        locationId: lv.locationId,
        metricValue: available,
        recommendedAction: 'Run a 20% clearance bundle or transfer stock to high-velocity warehouse.',
        payloadJson: { sku: lv.variant.sku, locationCode: lv.location.code, available, lockedValue: available * Number(lv.variant.price) },
      });
    }
  }

  // Z-score sales anomaly detection on daily revenue over last 30 days
  const revByDay = new Map<string, number>();
  for (const o of dailyOrders30) {
    const day = o.orderDate.toISOString().slice(0, 10);
    revByDay.set(day, (revByDay.get(day) ?? 0) + Number(o.totalAmount));
  }
  const dayValues = Array.from(revByDay.entries());
  if (dayValues.length >= 5) {
    const mean = dayValues.reduce((a, [, v]) => a + v, 0) / dayValues.length;
    const variance = dayValues.reduce((a, [, v]) => a + (v - mean) ** 2, 0) / dayValues.length;
    const std = Math.sqrt(variance) || 1;
    for (const [day, val] of dayValues) {
      const z = (val - mean) / std;
      if (Math.abs(z) >= 2.0) {
        generatedInsights.push({
          type: InsightType.SALES_ANOMALY,
          severity: z > 0 ? InsightSeverity.INFO : InsightSeverity.WARNING,
          title: `Sales Anomaly on ${day} (z = ${z.toFixed(2)})`,
          explanation: `Daily revenue of ₹${Math.round(val).toLocaleString()} deviated by ${z.toFixed(2)}σ from the 30-day mean (₹${Math.round(mean).toLocaleString()}).`,
          metricValue: Math.round(z * 100) / 100,
          recommendedAction: z > 0 ? 'Inspect winning SKU velocity and verify warehouse replenishment.' : 'Check channel fulfillment & ad spend anomalies.',
          payloadJson: { day, revenue: val, mean: Math.round(mean), zScore: Math.round(z * 100) / 100 },
        });
      }
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.insight.deleteMany({ where: { resolvedAt: null } });
    if (generatedInsights.length > 0) {
      await tx.insight.createMany({
        data: generatedInsights.map((ins) => ({
          type: ins.type,
          severity: ins.severity,
          title: ins.title,
          explanation: ins.explanation,
          variantId: ins.variantId ?? null,
          locationId: ins.locationId ?? null,
          metricValue: ins.metricValue,
          recommendedAction: ins.recommendedAction,
          payloadJson: (ins.payloadJson ?? {}) as any,
        })),
      });
    }
  });

  const savedInsights = await prisma.insight.findMany({
    where: { resolvedAt: null },
    include: { variant: { include: { product: true } }, location: true },
    orderBy: [{ severity: 'asc' }, { createdAt: 'desc' }],
  });

  return {
    insights: savedInsights,
    reorderDrafts: reorderDrafts.sort((a, b) => a.daysOfCover - b.daysOfCover).slice(0, 25),
    summary: {
      totalInsights: savedInsights.length,
      criticalCount: savedInsights.filter((i) => i.severity === 'CRITICAL').length,
      warningCount: savedInsights.filter((i) => i.severity === 'WARNING').length,
      deadStockCount: savedInsights.filter((i) => i.type === 'DEAD_STOCK').length,
      anomalyCount: savedInsights.filter((i) => i.type === 'SALES_ANOMALY').length,
      reorderDraftCount: reorderDrafts.length,
    },
  };
}

export async function generateReorderDraftWorkbook(): Promise<Buffer> {
  const { reorderDrafts } = await runInsightsEngine();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('PurchaseOrderDraft');
  ws.columns = [
    { header: 'sku', key: 'sku', width: 20 },
    { header: 'product_title', key: 'productTitle', width: 38 },
    { header: 'location_code', key: 'locationCode', width: 14 },
    { header: 'city', key: 'city', width: 14 },
    { header: 'available_stock', key: 'available', width: 16 },
    { header: 'days_of_cover', key: 'daysOfCover', width: 14 },
    { header: 'recommended_reorder_point', key: 'reorderPoint', width: 24 },
    { header: 'order_qty', key: 'suggestedReorderQty', width: 12 },
    { header: 'est_po_cost_inr', key: 'estimatedPoCost', width: 18 },
    { header: 'severity', key: 'riskSeverity', width: 12 },
  ];
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.getRow(1).font = { bold: true };
  reorderDrafts.forEach((d) => ws.addRow(d));
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
