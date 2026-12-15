import { FastifyInstance } from 'fastify';
import { prisma } from '../lib/prisma.js';
import { requirePermission } from '../middleware/auth.js';
import { generateReorderDraftWorkbook, runInsightsEngine } from '../services/insights.service.js';

export async function insightsRoutes(app: FastifyInstance) {
  app.get(
    '/api/insights',
    { preHandler: [requirePermission('insights:read')], schema: { tags: ['Insights'] } },
    async () => {
      const insights = await prisma.insight.findMany({
        where: { resolvedAt: null },
        include: { variant: { include: { product: true } }, location: true },
        orderBy: [{ severity: 'asc' }, { createdAt: 'desc' }],
      });
      return { insights };
    }
  );

  app.post(
    '/api/insights/run',
    { preHandler: [requirePermission('insights:run')], schema: { tags: ['Insights'] } },
    async () => runInsightsEngine()
  );

  app.post(
    '/api/insights/:id/resolve',
    { preHandler: [requirePermission('insights:run')], schema: { tags: ['Insights'] } },
    async (request) => {
      const { id } = request.params as { id: string };
      const updated = await prisma.insight.update({
        where: { id },
        data: { resolvedAt: new Date() },
      });
      return { insight: updated };
    }
  );

  app.get(
    '/api/insights/reorder-draft',
    { preHandler: [requirePermission('insights:read')], schema: { tags: ['Insights'] } },
    async (_request, reply) => {
      const buf = await generateReorderDraftWorkbook();
      reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      reply.header('Content-Disposition', 'attachment; filename="agentstock_reorder_po_draft.xlsx"');
      return reply.send(buf);
    }
  );
}
