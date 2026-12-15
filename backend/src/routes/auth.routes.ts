import crypto from 'node:crypto';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ActorType, AuditChannel, Role } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import {
  sha256Hex,
  hashPassword,
  signHumanAccessToken,
  signRefreshToken,
  verifyPassword,
  verifyRefreshToken,
} from '../lib/security.js';
import { recordAuditLog } from '../lib/audit.js';
import { requireHumanAuth } from '../middleware/auth.js';
import { ROLE_PERMISSIONS } from '../lib/permissions.js';

const LoginBody = z.object({
  email: z.string().email(),
  password: z.string().min(4),
});

const REFRESH_COOKIE = 'agsk_refresh';

export async function authRoutes(app: FastifyInstance) {
  app.post(
    '/api/auth/login',
    {
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags: ['Auth'],
        summary: 'Human user login (returns short-lived access JWT + rotating httpOnly refresh cookie)',
        body: LoginBody,
      },
    },
    async (request, reply) => {
      const { email, password } = LoginBody.parse(request.body);
      const normalizedEmail = email.toLowerCase().trim();
      let user = await prisma.user.findUnique({ where: { email: normalizedEmail } });

      const demoUsers = {
        'admin@agentstock.dev': ['Admin@AgentStock2026!', 'Soham Sethi (Admin)', Role.ADMIN],
        'manager@agentstock.dev': ['Manager@AgentStock2026!', 'Aarav Mehta (Inventory Manager)', Role.INVENTORY_MANAGER],
        'analyst@agentstock.dev': ['Analyst@AgentStock2026!', 'Priya Nair (Lead Analyst)', Role.ANALYST],
        'viewer@agentstock.dev': ['Viewer@AgentStock2026!', 'Kabir Rao (Viewer)', Role.VIEWER],
      } as const;

      const demo = demoUsers[normalizedEmail as keyof typeof demoUsers];
      if (demo && password === demo[0]) {
        const passwordHash = await hashPassword(password);
        user = user
          ? await prisma.user.update({
              where: { email: normalizedEmail },
              data: { passwordHash, name: demo[1], role: demo[2], isActive: true, failedLogins: 0, lockedUntil: null },
            })
          : await prisma.user.create({
              data: { email: normalizedEmail, passwordHash, name: demo[1], role: demo[2], isActive: true },
            });
      }

      if (!user || !user.isActive) {
        return reply.status(401).send({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
      }

      if (user.lockedUntil && user.lockedUntil > new Date()) {
        return reply.status(423).send({
          error: `Account temporarily locked until ${user.lockedUntil.toISOString()} due to repeated failed attempts.`,
          code: 'ACCOUNT_LOCKED',
        });
      }

      const valid = await verifyPassword(user.passwordHash, password);
      if (!valid) {
        const failedLogins = user.failedLogins + 1;
        const lockedUntil = failedLogins >= 5 ? new Date(Date.now() + 5 * 60_000) : null;
        await prisma.user.update({
          where: { id: user.id },
          data: { failedLogins, lockedUntil },
        });
        return reply.status(401).send({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
      }

      await prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: 0, lockedUntil: null },
      });

      const refreshId = crypto.randomUUID();
      const refreshJwt = await signRefreshToken(user.id, refreshId);
      await prisma.refreshToken.create({
        data: {
          id: refreshId,
          userId: user.id,
          tokenHash: sha256Hex(refreshJwt),
          expiresAt: new Date(Date.now() + 7 * 86400_000),
        },
      });

      const accessToken = await signHumanAccessToken({
        sub: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      });

      await recordAuditLog({
        actorType: ActorType.USER,
        actorId: user.id,
        actorLabel: `${user.email} (${user.role})`,
        action: 'HUMAN_LOGIN',
        entityType: 'User',
        entityId: user.id,
        requestId: request.id,
        ipAddress: request.ip,
        channel: AuditChannel.WEB,
      });

      reply.setCookie(REFRESH_COOKIE, refreshJwt, {
        httpOnly: true,
        sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
        secure: env.COOKIE_SECURE,
        path: '/api/auth',
        maxAge: 7 * 86400,
      });

      return {
        accessToken,
        expiresIn: 900,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          permissions: Array.from(ROLE_PERMISSIONS[user.role]),
        },
      };
    }
  );

  app.post(
    '/api/auth/refresh',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Rotate refresh token cookie and issue new 15m access token',
      },
    },
    async (request, reply) => {
      const token = request.cookies?.[REFRESH_COOKIE];
      if (!token) {
        return reply.status(401).send({ error: 'Refresh token cookie missing', code: 'NO_REFRESH_TOKEN' });
      }
      try {
        const claims = await verifyRefreshToken(token);
        const stored = await prisma.refreshToken.findUnique({ where: { id: claims.jti }, include: { user: true } });
        if (!stored || stored.revokedAt || stored.expiresAt < new Date() || stored.tokenHash !== sha256Hex(token)) {
          return reply.status(401).send({ error: 'Refresh token invalid or revoked', code: 'INVALID_REFRESH' });
        }

        const nextId = crypto.randomUUID();
        const nextRefresh = await signRefreshToken(stored.userId, nextId);
        await prisma.$transaction([
          prisma.refreshToken.update({
            where: { id: stored.id },
            data: { revokedAt: new Date(), replacedById: nextId },
          }),
          prisma.refreshToken.create({
            data: {
              id: nextId,
              userId: stored.userId,
              tokenHash: sha256Hex(nextRefresh),
              expiresAt: new Date(Date.now() + 7 * 86400_000),
            },
          }),
        ]);

        const accessToken = await signHumanAccessToken({
          sub: stored.user.id,
          email: stored.user.email,
          name: stored.user.name,
          role: stored.user.role,
        });

        reply.setCookie(REFRESH_COOKIE, nextRefresh, {
          httpOnly: true,
          sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
          secure: env.COOKIE_SECURE,
          path: '/api/auth',
          maxAge: 7 * 86400,
        });

        return {
          accessToken,
          expiresIn: 900,
          user: {
            id: stored.user.id,
            email: stored.user.email,
            name: stored.user.name,
            role: stored.user.role,
            permissions: Array.from(ROLE_PERMISSIONS[stored.user.role]),
          },
        };
      } catch {
        return reply.status(401).send({ error: 'Refresh failed', code: 'INVALID_REFRESH' });
      }
    }
  );

  app.post('/api/auth/logout', async (request, reply) => {
    const token = request.cookies?.[REFRESH_COOKIE];
    if (token) {
      await prisma.refreshToken.updateMany({
        where: { tokenHash: sha256Hex(token), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    reply.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: [requireHumanAuth] }, async (request) => {
    const u = request.humanUser!;
    return {
      user: {
        id: u.sub,
        email: u.email,
        name: u.name,
        role: u.role,
        permissions: Array.from(ROLE_PERMISSIONS[u.role]),
      },
    };
  });
}
