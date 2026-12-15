import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ActorType, AuditChannel, ImportType, SalesChannel } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { requirePermission } from '../middleware/auth.js';
import {
  commitExcelImport,
  createSalesExportStream,
  exportInventoryData,
  generateErrorReportWorkbook,
  generateTemplateWorkbook,
  previewExcelImport,
} from '../services/excel.service.js';

const CommitBody = z.object({
  upsertBySku: z.boolean().default(true),
  skipErrorRows: z.boolean().optional().default(false),
});

export async function excelRoutes(app: FastifyInstance) {
  app.post(
    '/api/excel/preview',
    { preHandler: [requirePermission('excel:import')], schema: { tags: ['Excel'] } },
    async (request, reply) => {
      const q = request.query as { type?: string };
      const type = q.type?.toUpperCase() === 'SALES' ? ImportType.SALES : ImportType.INVENTORY;
      const file = await request.file();
      if (!file) {
        return reply.status(400).send({ error: 'No file uploaded. Attach an .xlsx or .csv file.' });
      }
      const buffer = await file.toBuffer();
      const preview = await previewExcelImport({
        type,
        fileName: file.filename,
        buffer,
        userId: request.humanUser?.sub,
      });
      return preview;
    }
  );

  app.post(
    '/api/excel/commit/:jobId',
    { preHandler: [requirePermission('excel:import')], schema: { tags: ['Excel'], body: CommitBody } },
    async (request, reply) => {
      const { jobId } = request.params as { jobId: string };
      const body = CommitBody.parse(request.body);
      const u = request.humanUser!;
      try {
        return await commitExcelImport({
          jobId,
          upsertBySku: body.upsertBySku,
          skipErrorRows: body.skipErrorRows,
          actor: {
            actorType: ActorType.USER,
            actorId: u.sub,
            actorLabel: `${u.email} (${u.role})`,
            channel: AuditChannel.EXCEL,
            requestId: request.id,
            ipAddress: request.ip,
          },
        });
      } catch (err) {
        return reply.status(400).send({ error: err instanceof Error ? err.message : 'Commit failed' });
      }
    }
  );

  app.get(
    '/api/excel/jobs',
    { preHandler: [requirePermission('inventory:read')], schema: { tags: ['Excel'] } },
    async () => {
      const jobs = await prisma.importJob.findMany({
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: {
          id: true,
          type: true,
          fileName: true,
          fileHash: true,
          status: true,
          totalRows: true,
          validRows: true,
          warningRows: true,
          errorRows: true,
          appliedRows: true,
          createdAt: true,
          completedAt: true,
        },
      });
      return { jobs };
    }
  );

  app.get(
    '/api/excel/errors/:jobId',
    { preHandler: [requirePermission('excel:export')], schema: { tags: ['Excel'] } },
    async (request, reply) => {
      const { jobId } = request.params as { jobId: string };
      const buffer = await generateErrorReportWorkbook(jobId);
      reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      reply.header('Content-Disposition', `attachment; filename="import_errors_${jobId}.xlsx"`);
      return reply.send(buffer);
    }
  );

  app.get(
    '/api/excel/template/:type',
    { preHandler: [requirePermission('inventory:read')], schema: { tags: ['Excel'] } },
    async (request, reply) => {
      const { type } = request.params as { type: string };
      const kind = type === 'sales' ? 'sales' : 'inventory';
      const buf = await generateTemplateWorkbook(kind);
      reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      reply.header('Content-Disposition', `attachment; filename="${kind}_template.xlsx"`);
      return reply.send(buf);
    }
  );

  app.get(
    '/api/excel/export/inventory',
    { preHandler: [requirePermission('excel:export')], schema: { tags: ['Excel'] } },
    async (request, reply) => {
      const q = request.query as Record<string, string | undefined>;
      const format = q.format === 'csv' ? 'csv' : 'xlsx';
      const res = await exportInventoryData({
        format,
        search: q.search,
        locationCode: q.locationCode,
        lowStockOnly: q.lowStockOnly === 'true',
      });
      reply.header('Content-Type', res.contentType);
      reply.header('Content-Disposition', `attachment; filename="${res.fileName}"`);
      return reply.send(res.buffer);
    }
  );

  app.get(
    '/api/excel/export/sales',
    { preHandler: [requirePermission('excel:export')], schema: { tags: ['Excel'] } },
    async (request, reply) => {
      const q = request.query as Record<string, string | undefined>;
      const format = q.format === 'csv' ? 'csv' : 'xlsx';
      const stream = createSalesExportStream({
        format,
        channel: q.channel as SalesChannel | undefined,
        from: q.from ? new Date(q.from) : undefined,
        to: q.to ? new Date(q.to) : undefined,
      });
      reply.header(
        'Content-Type',
        format === 'csv' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      reply.header('Content-Disposition', `attachment; filename="agentstock_sales.${format}"`);
      return reply.send(stream);
    }
  );
}
