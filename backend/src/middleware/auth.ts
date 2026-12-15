import { FastifyReply, FastifyRequest } from 'fastify';
import { ActorType, AuditChannel, Role } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import {
  AgentAccessClaims,
  HumanAccessClaims,
  verifyAgentAccessToken,
  verifyHumanAccessToken,
} from '../lib/security.js';
import { AgentScope, HumanPermission, hasAgentScope, hasHumanPermission } from '../lib/permissions.js';
import { emitAgentActivity, recordAuditLog } from '../lib/audit.js';

declare module 'fastify' {
  interface FastifyRequest {
    humanUser?: HumanAccessClaims;
    agentPrincipal?: AgentAccessClaims;
  }
}

// Simple per-agent sliding window rate limiter
const agentHits = new Map<string, number[]>();

export async function requireHumanAuth(request: FastifyRequest, reply: FastifyReply) {
  const auth = request.headers.authorization;
  if (!auth?.startsWith('Bearer ')) {
    return reply.status(401).send({
      error: 'Authentication required',
      code: 'UNAUTHORIZED',
      requestId: request.id,
    });
  }
  const token = auth.slice(7).trim();
  try {
    const claims = await verifyHumanAccessToken(token);
    const user = await prisma.user.findUnique({
      where: { id: claims.sub },
      select: { id: true, email: true, name: true, role: true, isActive: true },
    });
    if (!user || !user.isActive) {
      return reply.status(401).send({ error: 'Account inactive or not found', code: 'UNAUTHORIZED', requestId: request.id });
    }
    request.humanUser = {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      type: 'human',
    };
  } catch {
    return reply.status(401).send({ error: 'Invalid or expired access token', code: 'TOKEN_EXPIRED', requestId: request.id });
  }
}

export function requirePermission(permission: HumanPermission) {
  return async function permissionGuard(request: FastifyRequest, reply: FastifyReply) {
    if (!request.humanUser) {
      await requireHumanAuth(request, reply);
      if (reply.sent) return;
    }
    const role: Role = request.humanUser!.role;
    if (!hasHumanPermission(role, permission)) {
      await recordAuditLog({
        actorType: ActorType.USER,
        actorId: request.humanUser!.sub,
        actorLabel: `${request.humanUser!.email} (${role})`,
        action: `PERMISSION_DENIED:${permission}`,
        entityType: 'RBAC',
        entityId: request.url,
        requestId: request.id,
        ipAddress: request.ip,
        channel: AuditChannel.WEB,
      });
      return reply.status(403).send({
        error: `Role ${role} does not have permission '${permission}'`,
        code: 'FORBIDDEN',
        required_permission: permission,
        role,
        requestId: request.id,
      });
    }
  };
}

export async function requireAgentAuth(request: FastifyRequest, reply: FastifyReply) {
  const auth = request.headers.authorization;
  if (!auth?.startsWith('Bearer ')) {
    return reply.status(401).send({
      error: 'Agent Bearer token required. Obtain one at POST /agent/v1/auth/token.',
      code: 'AGENT_UNAUTHORIZED',
      requestId: request.id,
    });
  }
  const token = auth.slice(7).trim();
  try {
    const claims = await verifyAgentAccessToken(token);
    const agent = await prisma.agent.findUnique({
      where: { id: claims.sub },
      include: { apiKeys: { where: { revokedAt: null } } },
    });
    if (!agent || agent.status !== 'ACTIVE' || (agent.expiresAt && agent.expiresAt < new Date())) {
      emitAgentActivity({
        id: `deny_${Date.now()}`,
        timestamp: new Date().toISOString(),
        actorId: claims.sub,
        actorLabel: claims.agentName || claims.clientId,
        channel: AuditChannel.AGENT,
        action: `AGENT_REVOKED_OR_EXPIRED:${request.method} ${request.url}`,
        endpoint: request.url,
        allowed: false,
        requestId: request.id,
      });
      return reply.status(401).send({
        error: 'Agent is paused, revoked, or expired (kill switch active)',
        code: 'AGENT_REVOKED',
        requestId: request.id,
      });
    }
    if (agent.apiKeys.length === 0) {
      return reply.status(401).send({
        error: 'All API keys for this agent have been revoked',
        code: 'KEY_REVOKED',
        requestId: request.id,
      });
    }

    // Per-agent rate limit check
    const now = Date.now();
    const windowMs = 60_000;
    const history = (agentHits.get(agent.id) ?? []).filter((t) => now - t < windowMs);
    if (history.length >= agent.rateLimitPerMin) {
      return reply.status(429).send({
        error: `Agent rate limit exceeded (${agent.rateLimitPerMin} req/min)`,
        code: 'AGENT_RATE_LIMITED',
        requestId: request.id,
      });
    }
    history.push(now);
    agentHits.set(agent.id, history);

    request.agentPrincipal = {
      sub: agent.id,
      agentName: agent.name,
      clientId: agent.clientId,
      scope: agent.scopes.join(' '),
      scopes: agent.scopes,
      type: 'agent',
    };
  } catch {
    return reply.status(401).send({
      error: 'Invalid or expired agent JWT',
      code: 'AGENT_TOKEN_INVALID',
      requestId: request.id,
    });
  }
}

export function requireAgentScope(requiredScope: AgentScope) {
  return async function agentScopeGuard(request: FastifyRequest, reply: FastifyReply) {
    if (!request.agentPrincipal) {
      await requireAgentAuth(request, reply);
      if (reply.sent) return;
    }
    const principal = request.agentPrincipal!;
    const channelHeader = String(request.headers['x-agentstock-channel'] || '').toUpperCase();
    const channel: AuditChannel = channelHeader === 'MCP' ? AuditChannel.MCP : AuditChannel.AGENT;

    if (!hasAgentScope(principal.scopes, requiredScope)) {
      await recordAuditLog({
        actorType: ActorType.AGENT,
        actorId: principal.sub,
        actorLabel: principal.agentName,
        action: `SCOPE_DENIED:${request.method} ${request.url.split('?')[0]}`,
        entityType: 'AgentScope',
        entityId: requiredScope,
        afterJson: { required_scope: requiredScope, granted_scopes: principal.scopes },
        requestId: request.id,
        ipAddress: request.ip,
        channel,
      });
      return reply.status(403).send({
        error: `Insufficient scope. Required '${requiredScope}'.`,
        code: 'INSUFFICIENT_SCOPE',
        required_scope: requiredScope,
        granted_scopes: principal.scopes,
        requestId: request.id,
      });
    }
  };
}
