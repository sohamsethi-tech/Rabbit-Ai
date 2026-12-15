import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { requirePermission } from '../middleware/auth.js';
import { confirmPromptPlan, planOrExecutePrompt, undoPromptRun } from '../services/prompt.service.js';

const PlanBody = z.object({
  prompt: z.string().min(2).max(1000),
});

export async function promptRoutes(app: FastifyInstance) {
  app.post(
    '/api/prompt/plan',
    { preHandler: [requirePermission('prompt:use')], schema: { tags: ['Prompt'], body: PlanBody } },
    async (request) => {
      const { prompt } = PlanBody.parse(request.body);
      const u = request.humanUser!;
      return planOrExecutePrompt({
        prompt,
        userId: u.sub,
        userEmail: u.email,
        role: u.role,
        requestId: request.id,
        ipAddress: request.ip,
      });
    }
  );

  app.post(
    '/api/prompt/confirm/:runId',
    { preHandler: [requirePermission('prompt:mutate')], schema: { tags: ['Prompt'] } },
    async (request, reply) => {
      const { runId } = request.params as { runId: string };
      const u = request.humanUser!;
      try {
        return await confirmPromptPlan({
          promptRunId: runId,
          userId: u.sub,
          userEmail: u.email,
          role: u.role,
          requestId: request.id,
          ipAddress: request.ip,
        });
      } catch (err) {
        return reply.status(400).send({ error: err instanceof Error ? err.message : 'Confirm failed' });
      }
    }
  );

  app.post(
    '/api/prompt/undo/:runId',
    { preHandler: [requirePermission('prompt:mutate')], schema: { tags: ['Prompt'] } },
    async (request, reply) => {
      const { runId } = request.params as { runId: string };
      const u = request.humanUser!;
      try {
        return await undoPromptRun({
          promptRunId: runId,
          userId: u.sub,
          userEmail: u.email,
          role: u.role,
          requestId: request.id,
        });
      } catch (err) {
        return reply.status(400).send({ error: err instanceof Error ? err.message : 'Undo failed' });
      }
    }
  );

  app.get(
    '/api/prompt/history',
    { preHandler: [requirePermission('prompt:use')], schema: { tags: ['Prompt'] } },
    async () => {
      const runs = await prisma.promptRun.findMany({
        orderBy: { createdAt: 'desc' },
        take: 30,
        include: { user: { select: { email: true, name: true, role: true } } },
      });
      return { runs };
    }
  );
}
