import crypto from 'node:crypto';
import { PassThrough } from 'node:stream';
import ExcelJS from 'exceljs';
import { parse as parseCsv } from 'csv-parse/sync';
import { stringify as stringifyCsv } from 'csv-stringify/sync';
import { AuditChannel, ImportStatus, ImportType, OrderStatus, SalesChannel } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { recordAuditLog } from '../lib/audit.js';
import { sanitizeUntrustedText } from '../lib/security.js';
import { ActorContext } from './inventory.service.js';

export type RowSeverity = 'VALID' | 'WARNING' | 'ERROR';

export interface CellIssue {
  field: string;
  severity: 'WARNING' | 'ERROR';
  reason: string;
}

export interface ParsedPreviewRow {
  rowNumber: number;
  severity: RowSeverity;
  raw: Record<string, unknown>;
  normalized?: Record<string, unknown>;
  issues: CellIssue[];
}

async function parseUploadedBuffer(buffer: Buffer, fileName: string): Promise<Array<Record<string, unknown>>> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.csv')) {
    const records = parseCsv(buffer.toString('utf8'), {
      columns: true,
      skip_empty_lines: true,
      trim: true,
    }) as Array<Record<string, unknown>>;
    return records;
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);
  const ws = wb.worksheets[0];
  if (!ws) return [];

  const headers: string[] = [];
  ws.getRow(1).eachCell((cell, colNumber) => {
    headers[colNumber] = String(cell.value ?? '').trim().toLowerCase();
  });

  const rows: Array<Record<string, unknown>> = [];
  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const obj: Record<string, unknown> = {};
    let hasAny = false;
    row.eachCell((cell, colNumber) => {
      const key = headers[colNumber];
      if (!key) return;
      const val = cell.value && typeof cell.value === 'object' && 'result' in cell.value
        ? (cell.value as any).result
        : cell.value;
      if (val !== null && val !== undefined && String(val).trim() !== '') {
        hasAny = true;
      }
      obj[key] = val;
    });
    if (hasAny) rows.push(obj);
  });
  return rows;
}

export async function previewExcelImport(params: {
  type: ImportType;
  fileName: string;
  buffer: Buffer;
  userId?: string;
}) {
  const fileHash = crypto.createHash('sha256').update(params.buffer).digest('hex');
  const alreadyCommitted = await prisma.importJob.findFirst({
    where: { fileHash, type: params.type, status: ImportStatus.COMMITTED },
    orderBy: { createdAt: 'desc' },
  });

  const rawRows = await parseUploadedBuffer(params.buffer, params.fileName);
  const [variants, locations] = await Promise.all([
    prisma.variant.findMany({ where: { deletedAt: null }, select: { id: true, sku: true, price: true } }),
    prisma.location.findMany({ where: { isActive: true }, select: { id: true, code: true, city: true } }),
  ]);
  const variantBySku = new Map(variants.map((v) => [v.sku.toLowerCase(), v]));
  const locationByCode = new Map(locations.map((l) => [l.code.toLowerCase(), l]));

  const previewRows: ParsedPreviewRow[] = [];
  let validRows = 0;
  let warningRows = 0;
  let errorRows = 0;

  for (let i = 0; i < rawRows.length; i++) {
    const raw = rawRows[i];
    const rowNumber = i + 2;
    const issues: CellIssue[] = [];

    const sku = sanitizeUntrustedText(String(raw.sku ?? '')).trim();
    const locCode = sanitizeUntrustedText(String(raw.location_code ?? raw.location ?? '')).trim();
    const variant = sku ? variantBySku.get(sku.toLowerCase()) : undefined;
    const location = locCode ? locationByCode.get(locCode.toLowerCase()) : undefined;

    if (!sku) {
      issues.push({ field: 'sku', severity: 'ERROR', reason: 'Missing SKU' });
    } else if (!variant) {
      issues.push({ field: 'sku', severity: 'ERROR', reason: `Unknown SKU '${sku}' (not found in catalog)` });
    }

    if (!locCode) {
      issues.push({ field: 'location_code', severity: 'ERROR', reason: 'Missing location_code' });
    } else if (!location) {
      issues.push({ field: 'location_code', severity: 'ERROR', reason: `Unknown location_code '${locCode}'` });
    }

    if (params.type === ImportType.INVENTORY) {
      const qty = Number(raw.quantity_on_hand ?? raw.quantity ?? NaN);
      const reserved = Number(raw.reserved ?? 0);
      const reorderPoint = Number(raw.reorder_point ?? 15);
      const reorderQuantity = Number(raw.reorder_quantity ?? 50);
      const unitPrice = raw.unit_price !== undefined && raw.unit_price !== '' ? Number(raw.unit_price) : undefined;

      if (!Number.isFinite(qty) || qty < 0) {
        issues.push({ field: 'quantity_on_hand', severity: 'ERROR', reason: `Negative or invalid quantity (${raw.quantity_on_hand})` });
      }
      if (!Number.isFinite(reserved) || reserved < 0) {
        issues.push({ field: 'reserved', severity: 'ERROR', reason: `Invalid reserved quantity (${raw.reserved})` });
      } else if (Number.isFinite(qty) && qty >= 0 && reserved > qty) {
        issues.push({
          field: 'reserved',
          severity: 'WARNING',
          reason: `Reserved (${reserved}) exceeds quantity_on_hand (${qty})`,
        });
      }
      if (unitPrice !== undefined && (!Number.isFinite(unitPrice) || unitPrice <= 0)) {
        issues.push({ field: 'unit_price', severity: 'ERROR', reason: `Bad unit_price (${raw.unit_price}); must be > 0` });
      }

      const hasError = issues.some((x) => x.severity === 'ERROR');
      const hasWarn = issues.some((x) => x.severity === 'WARNING');
      const severity: RowSeverity = hasError ? 'ERROR' : hasWarn ? 'WARNING' : 'VALID';
      if (severity === 'ERROR') errorRows++;
      else if (severity === 'WARNING') warningRows++;
      else validRows++;

      previewRows.push({
        rowNumber,
        severity,
        raw,
        issues,
        normalized: !hasError
          ? {
              sku: variant!.sku,
              variantId: variant!.id,
              locationId: location!.id,
              locationCode: location!.code,
              quantityOnHand: Math.trunc(qty),
              reserved: Math.trunc(reserved),
              reorderPoint: Number.isFinite(reorderPoint) ? Math.max(0, Math.trunc(reorderPoint)) : 15,
              reorderQuantity: Number.isFinite(reorderQuantity) ? Math.max(1, Math.trunc(reorderQuantity)) : 50,
              unitPrice,
            }
          : undefined,
      });
    } else {
      // SALES import
      const orderNumber = sanitizeUntrustedText(String(raw.order_number ?? '')).trim();
      const orderDateStr = String(raw.order_date ?? '').trim();
      const orderDate = orderDateStr ? new Date(orderDateStr) : new Date(NaN);
      const qty = Number(raw.quantity ?? NaN);
      const unitPrice = Number(raw.unit_price ?? NaN);
      const discount = Number(raw.discount ?? 0);
      const channelStr = String(raw.channel ?? 'WEB').toUpperCase();
      const validChannel = (['WEB', 'APP', 'MARKETPLACE', 'RETAIL'] as const).includes(channelStr as SalesChannel);

      if (!orderNumber) issues.push({ field: 'order_number', severity: 'ERROR', reason: 'Missing order_number' });
      if (Number.isNaN(orderDate.getTime())) {
        issues.push({ field: 'order_date', severity: 'ERROR', reason: `Invalid order_date '${orderDateStr}'` });
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        issues.push({ field: 'quantity', severity: 'ERROR', reason: `Quantity must be > 0 (${raw.quantity})` });
      }
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        issues.push({ field: 'unit_price', severity: 'ERROR', reason: `Bad unit_price (${raw.unit_price})` });
      }
      if (!validChannel) {
        issues.push({ field: 'channel', severity: 'WARNING', reason: `Unknown channel '${channelStr}', defaulting to WEB` });
      }

      const hasError = issues.some((x) => x.severity === 'ERROR');
      const hasWarn = issues.some((x) => x.severity === 'WARNING');
      const severity: RowSeverity = hasError ? 'ERROR' : hasWarn ? 'WARNING' : 'VALID';
      if (severity === 'ERROR') errorRows++;
      else if (severity === 'WARNING') warningRows++;
      else validRows++;

      previewRows.push({
        rowNumber,
        severity,
        raw,
        issues,
        normalized: !hasError
          ? {
              orderNumber,
              orderDate: orderDate.toISOString(),
              channel: validChannel ? (channelStr as SalesChannel) : SalesChannel.WEB,
              region: sanitizeUntrustedText(String(raw.region ?? 'North')).trim() || 'North',
              locationId: location!.id,
              variantId: variant!.id,
              sku: variant!.sku,
              quantity: Math.trunc(qty),
              unitPrice,
              discount: Number.isFinite(discount) ? Math.max(0, discount) : 0,
            }
          : undefined,
      });
    }
  }

  const errorReport = previewRows.filter((r) => r.issues.length > 0);
  const job = await prisma.importJob.create({
    data: {
      type: params.type,
      fileName: params.fileName,
      fileHash,
      status: ImportStatus.PREVIEWED,
      totalRows: previewRows.length,
      validRows,
      warningRows,
      errorRows,
      appliedRows: 0,
      errorsJson: errorReport as any,
      previewJson: previewRows.slice(0, 500) as any,
      createdById: params.userId ?? null,
    },
  });

  return {
    jobId: job.id,
    fileName: job.fileName,
    fileHash: job.fileHash,
    alreadyCommitted: Boolean(alreadyCommitted),
    summary: {
      totalRows: previewRows.length,
      validRows,
      warningRows,
      errorRows,
    },
    rows: previewRows.slice(0, 200),
  };
}

export async function commitExcelImport(params: {
  jobId: string;
  upsertBySku: boolean;
  skipErrorRows?: boolean;
  actor: ActorContext;
}) {
  const job = await prisma.importJob.findUnique({ where: { id: params.jobId } });
  if (!job) throw new Error('Import job not found');

  if (job.status === ImportStatus.COMMITTED) {
    return {
      jobId: job.id,
      idempotentNoop: true,
      appliedRows: 0,
      message: 'This import job was already committed. Zero changes applied.',
    };
  }

  const duplicateCommitted = await prisma.importJob.findFirst({
    where: {
      fileHash: job.fileHash,
      type: job.type,
      status: ImportStatus.COMMITTED,
      id: { not: job.id },
    },
  });

  if (duplicateCommitted) {
    await prisma.importJob.update({
      where: { id: job.id },
      data: { status: ImportStatus.COMMITTED, appliedRows: 0, completedAt: new Date() },
    });
    return {
      jobId: job.id,
      idempotentNoop: true,
      appliedRows: 0,
      message: `Idempotent check: identical file hash (${job.fileHash.slice(0, 12)}) already committed in job ${duplicateCommitted.id}. Zero changes applied.`,
    };
  }

  const rows = ((job.previewJson as unknown as ParsedPreviewRow[]) ?? []).filter(
    (r) => r.severity !== 'ERROR' && r.normalized
  );

  if (job.errorRows > 0 && !params.skipErrorRows) {
    throw new Error(
      `Import contains ${job.errorRows} error row(s). Pass skipErrorRows=true to commit only valid rows, or fix and re-upload.`
    );
  }

  let applied = 0;

  if (job.type === ImportType.INVENTORY) {
    // Chunked transactional processing
    const CHUNK = 200;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      await prisma.$transaction(async (tx) => {
        for (const r of slice) {
          const n = r.normalized as any;
          if (params.upsertBySku && n.unitPrice) {
            await tx.variant.update({
              where: { id: n.variantId },
              data: { price: n.unitPrice },
            });
          }

          const existing = await tx.inventoryLevel.findUnique({
            where: { variantId_locationId: { variantId: n.variantId, locationId: n.locationId } },
          });
          const prevQty = existing?.quantityOnHand ?? 0;
          const nextQty = n.quantityOnHand as number;

          const level = await tx.inventoryLevel.upsert({
            where: { variantId_locationId: { variantId: n.variantId, locationId: n.locationId } },
            update: {
              quantityOnHand: nextQty,
              reserved: n.reserved,
              reorderPoint: n.reorderPoint,
              reorderQuantity: n.reorderQuantity,
            },
            create: {
              variantId: n.variantId,
              locationId: n.locationId,
              quantityOnHand: nextQty,
              reserved: n.reserved,
              reorderPoint: n.reorderPoint,
              reorderQuantity: n.reorderQuantity,
            },
          });

          if (prevQty !== nextQty) {
            await tx.stockMovement.create({
              data: {
                variantId: n.variantId,
                locationId: n.locationId,
                inventoryLevelId: level.id,
                delta: nextQty - prevQty,
                previousQty: prevQty,
                newQty: nextQty,
                reason: `Excel/CSV import (${job.fileName})`,
                referenceType: 'ImportJob',
                referenceId: job.id,
                actorType: params.actor.actorType,
                actorId: params.actor.actorId,
              },
            });
          }
          applied++;
        }
      });
    }
  } else {
    // SALES import chunked
    const CHUNK = 250;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      await prisma.$transaction(async (tx) => {
        for (const r of slice) {
          const n = r.normalized as any;
          const lineTotal = Math.max(0, n.unitPrice * n.quantity - n.discount);
          const existingOrder = await tx.order.findUnique({ where: { orderNumber: n.orderNumber } });
          if (existingOrder) continue;

          const variant = await tx.variant.findUnique({
            where: { id: n.variantId },
            include: { product: true },
          });
          await tx.order.create({
            data: {
              orderNumber: n.orderNumber,
              channel: n.channel,
              region: n.region,
              orderDate: new Date(n.orderDate),
              status: OrderStatus.FULFILLED,
              subtotal: n.unitPrice * n.quantity,
              discountAmount: n.discount,
              totalAmount: lineTotal,
              isSynthetic: true,
              lines: {
                create: [
                  {
                    variantId: n.variantId,
                    skuSnapshot: n.sku,
                    productTitle: variant?.product.title ?? n.sku,
                    locationId: n.locationId,
                    quantity: n.quantity,
                    unitPrice: n.unitPrice,
                    discount: n.discount,
                    lineTotal,
                  },
                ],
              },
            },
          });
          applied++;
        }
      });
    }
  }

  await prisma.importJob.update({
    where: { id: job.id },
    data: { status: ImportStatus.COMMITTED, appliedRows: applied, completedAt: new Date() },
  });

  await recordAuditLog({
    actorType: params.actor.actorType,
    actorId: params.actor.actorId,
    actorLabel: params.actor.actorLabel,
    action: `EXCEL_IMPORT_COMMITTED:${job.type}`,
    entityType: 'ImportJob',
    entityId: job.id,
    afterJson: { fileName: job.fileName, appliedRows: applied, skippedErrors: job.errorRows },
    requestId: params.actor.requestId,
    ipAddress: params.actor.ipAddress,
    channel: AuditChannel.EXCEL,
  });

  return {
    jobId: job.id,
    idempotentNoop: false,
    appliedRows: applied,
    message: `Committed ${applied} rows from ${job.fileName}.`,
  };
}

export async function generateErrorReportWorkbook(jobId: string): Promise<Buffer> {
  const job = await prisma.importJob.findUnique({ where: { id: jobId } });
  if (!job) throw new Error('Import job not found');

  const errorRows = (job.errorsJson as unknown as ParsedPreviewRow[]) ?? [];
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('ImportErrors');
  ws.columns = [
    { header: 'row_number', key: 'row_number', width: 12 },
    { header: 'severity', key: 'severity', width: 12 },
    { header: 'sku', key: 'sku', width: 20 },
    { header: 'location_code', key: 'location_code', width: 16 },
    { header: 'issues', key: 'issues', width: 65 },
  ];
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.getRow(1).font = { bold: true };
  for (const r of errorRows) {
    ws.addRow({
      row_number: r.rowNumber,
      severity: r.severity,
      sku: r.raw.sku ?? '',
      location_code: r.raw.location_code ?? '',
      issues: r.issues.map((i) => `[${i.field}] ${i.reason}`).join(' | '),
    });
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function exportInventoryData(params: {
  format: 'xlsx' | 'csv';
  search?: string;
  locationCode?: string;
  lowStockOnly?: boolean;
}) {
  const levels = await prisma.inventoryLevel.findMany({
    where: {
      variant: {
        deletedAt: null,
        ...(params.search
          ? {
              OR: [
                { sku: { contains: params.search, mode: 'insensitive' } },
                { product: { title: { contains: params.search, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      ...(params.locationCode ? { location: { code: params.locationCode } } : {}),
    },
    include: {
      variant: { include: { product: { include: { category: true } } } },
      location: true,
    },
    orderBy: [{ location: { code: 'asc' } }, { variant: { sku: 'asc' } }],
  });

  const filtered = params.lowStockOnly
    ? levels.filter((l) => l.quantityOnHand - l.reserved <= l.reorderPoint)
    : levels;

  const rows = filtered.map((l) => ({
    sku: l.variant.sku,
    product_title: l.variant.product.title,
    category: l.variant.product.category?.name ?? '',
    location_code: l.location.code,
    city: l.location.city,
    quantity_on_hand: l.quantityOnHand,
    reserved: l.reserved,
    available: l.quantityOnHand - l.reserved,
    reorder_point: l.reorderPoint,
    reorder_quantity: l.reorderQuantity,
    unit_price: Number(l.variant.price),
    currency: l.variant.currency,
  }));

  if (params.format === 'csv') {
    return {
      contentType: 'text/csv',
      fileName: 'agentstock_inventory.csv',
      buffer: Buffer.from(stringifyCsv(rows, { header: true }), 'utf8'),
    };
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Inventory');
  ws.columns = [
    { header: 'sku', key: 'sku', width: 20 },
    { header: 'product_title', key: 'product_title', width: 38 },
    { header: 'category', key: 'category', width: 22 },
    { header: 'location_code', key: 'location_code', width: 14 },
    { header: 'city', key: 'city', width: 14 },
    { header: 'quantity_on_hand', key: 'quantity_on_hand', width: 18 },
    { header: 'reserved', key: 'reserved', width: 12 },
    { header: 'available', key: 'available', width: 12 },
    { header: 'reorder_point', key: 'reorder_point', width: 15 },
    { header: 'reorder_quantity', key: 'reorder_quantity', width: 17 },
    { header: 'unit_price', key: 'unit_price', width: 14 },
    { header: 'currency', key: 'currency', width: 10 },
  ];
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  rows.forEach((r) => ws.addRow(r));
  const buf = await wb.xlsx.writeBuffer();
  return {
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    fileName: 'agentstock_inventory.xlsx',
    buffer: Buffer.from(buf),
  };
}

// Streaming / chunked export capable of 50k+ sales rows without memory spikes
export function createSalesExportStream(params: {
  format: 'xlsx' | 'csv';
  channel?: SalesChannel;
  from?: Date;
  to?: Date;
}) {
  const stream = new PassThrough();

  const run = async () => {
    const where = {
      ...(params.channel ? { channel: params.channel } : {}),
      ...(params.from || params.to
        ? {
            orderDate: {
              ...(params.from ? { gte: params.from } : {}),
              ...(params.to ? { lte: params.to } : {}),
            },
          }
        : {}),
    };

    if (params.format === 'csv') {
      stream.write('order_number,order_date,channel,region,status,sku,product_title,quantity,unit_price,discount,line_total\n');
      let cursor: string | undefined;
      while (true) {
        const batch = await prisma.orderLine.findMany({
          where: { order: where },
          include: { order: true },
          take: 1000,
          ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
          orderBy: { id: 'asc' },
        });
        if (batch.length === 0) break;
        const lines = batch.map((line) => [
          line.order.orderNumber,
          line.order.orderDate.toISOString().slice(0, 10),
          line.order.channel,
          line.order.region,
          line.order.status,
          line.skuSnapshot,
          line.productTitle,
          line.quantity,
          Number(line.unitPrice),
          Number(line.discount),
          Number(line.lineTotal),
        ]);
        stream.write(stringifyCsv(lines, { header: false }));
        cursor = batch[batch.length - 1].id;
        if (batch.length < 1000) break;
      }
      stream.end();
      return;
    }

    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream, useStyles: true });
    const ws = workbook.addWorksheet('Sales', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'order_number', key: 'order_number', width: 18 },
      { header: 'order_date', key: 'order_date', width: 14 },
      { header: 'channel', key: 'channel', width: 14 },
      { header: 'region', key: 'region', width: 12 },
      { header: 'status', key: 'status', width: 14 },
      { header: 'sku', key: 'sku', width: 20 },
      { header: 'product_title', key: 'product_title', width: 38 },
      { header: 'quantity', key: 'quantity', width: 12 },
      { header: 'unit_price', key: 'unit_price', width: 14 },
      { header: 'discount', key: 'discount', width: 12 },
      { header: 'line_total', key: 'line_total', width: 14 },
    ];

    let cursor: string | undefined;
    while (true) {
      const batch = await prisma.orderLine.findMany({
        where: { order: where },
        include: { order: true },
        take: 1000,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        orderBy: { id: 'asc' },
      });
      if (batch.length === 0) break;
      for (const line of batch) {
        ws.addRow({
          order_number: line.order.orderNumber,
          order_date: line.order.orderDate.toISOString().slice(0, 10),
          channel: line.order.channel,
          region: line.order.region,
          status: line.order.status,
          sku: line.skuSnapshot,
          product_title: line.productTitle,
          quantity: line.quantity,
          unit_price: Number(line.unitPrice),
          discount: Number(line.discount),
          line_total: Number(line.lineTotal),
        }).commit();
      }
      cursor = batch[batch.length - 1].id;
      if (batch.length < 1000) break;
    }
    await workbook.commit();
  };

  run().catch((err) => stream.destroy(err));
  return stream;
}

export async function generateTemplateWorkbook(type: 'inventory' | 'sales'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(type === 'inventory' ? 'InventoryTemplate' : 'SalesTemplate');
  if (type === 'inventory') {
    ws.columns = [
      { header: 'sku', key: 'sku', width: 20 },
      { header: 'location_code', key: 'location_code', width: 16 },
      { header: 'quantity_on_hand', key: 'quantity_on_hand', width: 18 },
      { header: 'reserved', key: 'reserved', width: 12 },
      { header: 'reorder_point', key: 'reorder_point', width: 15 },
      { header: 'reorder_quantity', key: 'reorder_quantity', width: 17 },
      { header: 'unit_price', key: 'unit_price', width: 14 },
    ];
    ws.addRow({
      sku: '8909520548714',
      location_code: 'DEL-WH1',
      quantity_on_hand: 35,
      reserved: 2,
      reorder_point: 15,
      reorder_quantity: 50,
      unit_price: 1499,
    });
  } else {
    ws.columns = [
      { header: 'order_number', key: 'order_number', width: 18 },
      { header: 'order_date', key: 'order_date', width: 14 },
      { header: 'channel', key: 'channel', width: 14 },
      { header: 'region', key: 'region', width: 12 },
      { header: 'location_code', key: 'location_code', width: 16 },
      { header: 'sku', key: 'sku', width: 20 },
      { header: 'quantity', key: 'quantity', width: 12 },
      { header: 'unit_price', key: 'unit_price', width: 14 },
      { header: 'discount', key: 'discount', width: 12 },
    ];
    ws.addRow({
      order_number: 'ORD-NEW-9001',
      order_date: new Date().toISOString().slice(0, 10),
      channel: 'WEB',
      region: 'North',
      location_code: 'DEL-WH1',
      sku: '8909520548714',
      quantity: 2,
      unit_price: 1499,
      discount: 0,
    });
  }
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.getRow(1).font = { bold: true };
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
