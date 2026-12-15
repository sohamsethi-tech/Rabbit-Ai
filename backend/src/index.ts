import { env } from './config/env.js';
import { buildApp } from './app.js';
import { prisma } from './lib/prisma.js';
import { hashPassword } from './lib/security.js';
import { Role } from '@prisma/client';

async function ensureDemoUsers() {
  const users = [
    ['admin@agentstock.dev', 'Admin@AgentStock2026!', 'Soham Sethi (Admin)', Role.ADMIN],
    ['manager@agentstock.dev', 'Manager@AgentStock2026!', 'Aarav Mehta (Inventory Manager)', Role.INVENTORY_MANAGER],
    ['analyst@agentstock.dev', 'Analyst@AgentStock2026!', 'Priya Nair (Lead Analyst)', Role.ANALYST],
    ['viewer@agentstock.dev', 'Viewer@AgentStock2026!', 'Kabir Rao (Viewer)', Role.VIEWER],
  ] as const;

  for (const [email, password, name, role] of users) {
    const existing = await prisma.user.findUnique({ where: { email } });
    const passwordHash = await hashPassword(password);
    if (!existing) {
      await prisma.user.create({
        data: { email, passwordHash, name, role, isActive: true },
      });
    } else {
      await prisma.user.update({
        where: { email },
        data: { passwordHash, name, role, isActive: true, failedLogins: 0, lockedUntil: null },
      });
    }
  }
}

async function start() {
  await ensureDemoUsers();
  const app = await buildApp();
  await app.listen({ port: env.PORT, host: '0.0.0.0' });
  app.log.info(`🚀 AgentStock Backend listening on http://localhost:${env.PORT}`);
  app.log.info(`📚 OpenAPI Docs available at http://localhost:${env.PORT}/docs`);
}

start().catch((err) => {
  console.error('Failed to start backend:', err);
  process.exit(1);
});
