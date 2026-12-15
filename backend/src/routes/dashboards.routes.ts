import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ActorType, AuditChannel } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { requirePermission } from '../middleware/auth.js';
import {
  DashboardSpecSchema,
  compileDashboardSpec,
  saveDashboardRecord,
} from '../services/dashboard.service.js';
import { recordAuditLog } from '../lib/audit.js';

const CreateDashBody = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  spec: DashboardSpecSchema,
  isPinned: z.boolean().optional(),
});

const UpdateDashBody = z.object({
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  isPinned: z.boolean().optional(),
  spec: DashboardSpecSchema.optional(),
});

export async function dashboardRoutes(app: FastifyInstance) {
  app.get(
    '/api/dashboards',
    { preHandler: [requirePermission('dashboards:read')], schema: { tags: ['Dashboards'] } },
    async () => {
      const dashboards = await prisma.dashboard.findMany({
        include: { owner: { select: { name: true, email: true, role: true } } },
        orderBy: [{ isPinned: 'desc' }, { updatedAt: 'desc' }],
      });
      return { dashboards };
    }
  );

  app.get(
    '/api/dashboards/:id',
    { preHandler: [requirePermission('dashboards:read')], schema: { tags: ['Dashboards'] } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const dash = await prisma.dashboard.findFirst({
        where: { OR: [{ id }, { shareToken: id }] },
        include: { owner: { select: { name: true, email: true } } },
      });
      if (!dash) return reply.status(404).send({ error: 'Dashboard not found' });
      const compiled = await compileDashboardSpec(dash.specJson);
      return { dashboard: dash, compiledWidgets: compiled.compiledWidgets };
    }
  );

  app.post(
    '/api/dashboards',
    { preHandler: [requirePermission('dashboards:write')], schema: { tags: ['Dashboards'], body: CreateDashBody } },
    async (request, reply) => {
      const body = CreateDashBody.parse(request.body);
      const u = request.humanUser!;
      const compiled = await compileDashboardSpec(body.spec);
      const saved = await saveDashboardRecord({
        name: body.name,
        description: body.description,
        spec: compiled.spec,
        ownerId: u.sub,
        isPinned: body.isPinned,
      });
      await recordAuditLog({
        actorType: ActorType.USER,
        actorId: u.sub,
        actorLabel: `${u.email} (${u.role})`,
        action: 'DASHBOARD_CREATED',
        entityType: 'Dashboard',
        entityId: saved.id,
        afterJson: saved,
        requestId: request.id,
        ipAddress: request.ip,
        channel: AuditChannel.WEB,
      });
      return reply.status(201).send({ dashboard: saved, compiledWidgets: compiled.compiledWidgets });
    }
  );

  app.patch(
    '/api/dashboards/:id',
    { preHandler: [requirePermission('dashboards:write')], schema: { tags: ['Dashboards'], body: UpdateDashBody } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = UpdateDashBody.parse(request.body);
      const existing = await prisma.dashboard.findUnique({ where: { id } });
      if (!existing) return reply.status(404).send({ error: 'Dashboard not found' });

      const nextSpec = body.spec ? body.spec : DashboardSpecSchema.parse(existing.specJson);
      if (body.name) nextSpec.title = body.name;
      const compiled = await compileDashboardSpec(nextSpec);

      const updated = await saveDashboardRecord({
        id,
        name: body.name ?? existing.name,
        description: body.description ?? existing.description ?? undefined,
        spec: compiled.spec,
        ownerId: existing.ownerId,
        isPinned: body.isPinned ?? existing.isPinned,
      });
      return { dashboard: updated, compiledWidgets: compiled.compiledWidgets };
    }
  );

  app.delete(
    '/api/dashboards/:id',
    { preHandler: [requirePermission('dashboards:write')], schema: { tags: ['Dashboards'] } },
    async (request) => {
      const { id } = request.params as { id: string };
      await prisma.dashboard.delete({ where: { id } });
      return { deleted: true, id };
    }
  );
}
