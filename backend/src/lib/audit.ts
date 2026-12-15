import { EventEmitter } from 'node:events';
import { ActorType, AuditChannel, Prisma } from '@prisma/client';
import { prisma } from './prisma.js';

export interface AuditInput {
  actorType: ActorType;
  actorId: string;
  actorLabel: string;
  action: string;
  entityType: string;
  entityId: string;
  beforeJson?: unknown;
  afterJson?: unknown;
  requestId: string;
  ipAddress?: string;
  channel: AuditChannel;
}

export interface AgentActivityEvent {
  id: string;
  timestamp: string;
  actorId: string;
  actorLabel: string;
  channel: AuditChannel;
  action: string;
  endpoint?: string;
  allowed: boolean;
  requiredScope?: string;
  latencyMs?: number;
  requestId: string;
}

export const agentActivityBus = new EventEmitter();
agentActivityBus.setMaxListeners(100);

export function emitAgentActivity(event: AgentActivityEvent) {
  agentActivityBus.emit('activity', event);
}

export async function recordAuditLog(
  input: AuditInput,
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;
  const toJson = (val: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined => {
    if (val === undefined) return undefined;
    if (val === null) return Prisma.JsonNull;
    return JSON.parse(JSON.stringify(val)) as Prisma.InputJsonValue;
  };

  const row = await client.auditLog.create({
    data: {
      actorType: input.actorType,
      actorId: input.actorId,
      actorLabel: input.actorLabel,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      beforeJson: toJson(input.beforeJson),
      afterJson: toJson(input.afterJson),
      requestId: input.requestId,
      ipAddress: input.ipAddress ?? null,
      channel: input.channel,
    },
  });

  if (input.actorType === 'AGENT' || input.channel === 'AGENT' || input.channel === 'MCP') {
    emitAgentActivity({
      id: row.id,
      timestamp: row.createdAt.toISOString(),
      actorId: input.actorId,
      actorLabel: input.actorLabel,
      channel: input.channel,
      action: input.action,
      allowed: !input.action.includes('DENIED'),
      requestId: input.requestId,
    });
  }

  return row;
}
