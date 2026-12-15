import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AuditChannel, Role } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { requirePermission } from '../middleware/auth.js';
import { ROLE_PERMISSIONS } from '../lib/permissions.js';
import { hashPassword } from '../lib/security.js';
import { revertSingleAuditLog } from '../services/prompt.service.js';

const CreateUserBody = z.object({
  email: z.string().email(),
  name: z.string().min(2),
  password: z.string().min(8),
  role: z.enum(['ADMIN', 'INVENTORY_MANAGER', 'ANALYST', 'VIEWER']),
});

const UpdateUserBody = z.object({
  role: z.enum(['ADMIN', 'INVENTORY_MANAGER', 'ANALYST', 'VIEWER']).optional(),
  isActive: z.boolean().optional(),
  name: z.string().min(2).optional(),
});

export async function usersAndAuditRoutes(app: FastifyInstance) {
  app.get(
    '/api/users',
    { preHandler: [requirePermission('users:manage')], schema: { tags: ['Users'] } },
    async () => {
      const users = await prisma.user.findMany({
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          isActive: true,
          failedLogins: true,
          lockedUntil: true,
          createdAt: true,
        },
      });
      const matrix = Object.entries(ROLE_PERMISSIONS).map(([role, perms]) => ({
        role,
        permissions: Array.from(perms),
      }));
      return { users, matrix };
    }
  );

  app.post(
    '/api/users',
    { preHandler: [requirePermission('users:manage')], schema: { tags: ['Users'], body: CreateUserBody } },
    async (request, reply) => {
      const body = CreateUserBody.parse(request.body);
      const passwordHash = await hashPassword(body.password);
      const user = await prisma.user.create({
        data: {
          email: body.email.toLowerCase().trim(),
          name: body.name,
          passwordHash,
          role: body.role as Role,
        },
        select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true },
      });
      return reply.status(201).send({ user });
    }
  );

  app.patch(
    '/api/users/:id',
    { preHandler: [requirePermission('users:manage')], schema: { tags: ['Users'], body: UpdateUserBody } },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = UpdateUserBody.parse(request.body);
      const user = await prisma.user.update({
        where: { id },
        data: {
          ...(body.role ? { role: body.role as Role } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          ...(body.name ? { name: body.name } : {}),
        },
        select: { id: true, email: true, name: true, role: true, isActive: true },
      });
      return { user };
    }
  );

  app.get(
    '/api/audit',
    { preHandler: [requirePermission('audit:read')], schema: { tags: ['Audit'] } },
    async (request) => {
      const q = request.query as Record<string, string | undefined>;
      const logs = await prisma.auditLog.findMany({
        where: {
          ...(q.channel ? { channel: q.channel as AuditChannel } : {}),
          ...(q.entityType ? { entityType: q.entityType } : {}),
          ...(q.action ? { action: { contains: q.action, mode: 'insensitive' } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: Math.min(200, Number(q.limit || 80)),
      });
      return { logs };
    }
  );

  app.post(
    '/api/audit/:id/revert',
    { preHandler: [requirePermission('audit:revert')], schema: { tags: ['Audit'] } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const u = request.humanUser!;
      const ok = await revertSingleAuditLog(id, u.sub, `${u.email} (${u.role})`, request.id);
      if (!ok) {
        return reply.status(400).send({ error: 'Audit log not found or already reverted.' });
      }
      return { reverted: true, id };
    }
  );
}
