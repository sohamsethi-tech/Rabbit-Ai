import { ActorType, AuditChannel, PromptStatus, Role } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { recordAuditLog } from '../lib/audit.js';
import { planPromptWithLlm } from './llm.service.js';
import {
  ToolExecutionContext,
  ToolPreviewDiff,
  checkToolAuthorization,
  findTool,
} from '../tools/registry.js';

export interface PromptPlanResponse {
  promptRunId: string;
  status: PromptStatus;
  provider: string;
  model: string;
  intentSummary: string;
  requiresConfirmation: boolean;
  clarificationQuestion?: string;
  permissionError?: string;
  injectionBlocked?: boolean;
  toolCalls: Array<{ tool: string; args: Record<string, unknown> }>;
  previews: ToolPreviewDiff[];
  executionResult?: unknown;
}

export async function planOrExecutePrompt(params: {
  prompt: string;
  userId: string;
  userEmail: string;
  role: Role;
  requestId: string;
  ipAddress?: string;
}): Promise<PromptPlanResponse> {
  const start = Date.now();
  const plan = await planPromptWithLlm(params.prompt);

  const ctx: ToolExecutionContext = {
    principalType: 'human',
    actorId: params.userId,
    actorLabel: `${params.userEmail} (${params.role})`,
    humanRole: params.role,
    channel: AuditChannel.PROMPT,
    requestId: params.requestId,
    ipAddress: params.ipAddress,
  };

  if (plan.injectionBlocked) {
    const run = await prisma.promptRun.create({
      data: {
        userId: params.userId,
        prompt: params.prompt,
        provider: plan.provider,
        model: plan.model,
        status: PromptStatus.DENIED,
        errorMessage: plan.intentSummary,
        latencyMs: Date.now() - start,
      },
    });
    return {
      promptRunId: run.id,
      status: PromptStatus.DENIED,
      provider: plan.provider,
      model: plan.model,
      intentSummary: plan.intentSummary,
      requiresConfirmation: false,
      injectionBlocked: true,
      permissionError: plan.intentSummary,
      toolCalls: [],
      previews: [],
    };
  }

  if (plan.clarificationQuestion || plan.toolCalls.length === 0) {
    const run = await prisma.promptRun.create({
      data: {
        userId: params.userId,
        prompt: params.prompt,
        provider: plan.provider,
        model: plan.model,
        status: PromptStatus.CLARIFICATION_NEEDED,
        parsedPlan: plan as any,
        latencyMs: Date.now() - start,
      },
    });
    return {
      promptRunId: run.id,
      status: PromptStatus.CLARIFICATION_NEEDED,
      provider: plan.provider,
      model: plan.model,
      intentSummary: plan.intentSummary,
      requiresConfirmation: false,
      clarificationQuestion: plan.clarificationQuestion || 'Could you clarify which product, SKU, or metric you want?',
      toolCalls: [],
      previews: [],
    };
  }

  // Resolve productHint -> concrete SKU if needed (ambiguity check!)
  const resolvedCalls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  for (const call of plan.toolCalls) {
    if (call.tool === 'inventory.adjust' && typeof call.args.productHint === 'string' && !call.args.sku) {
      const hint = String(call.args.productHint);
      const matches = await prisma.variant.findMany({
        where: {
          deletedAt: null,
          product: { deletedAt: null, title: { contains: hint, mode: 'insensitive' } },
        },
        include: { product: true },
        take: 5,
      });

      if (matches.length === 0) {
        const run = await prisma.promptRun.create({
          data: {
            userId: params.userId,
            prompt: params.prompt,
            provider: plan.provider,
            model: plan.model,
            status: PromptStatus.CLARIFICATION_NEEDED,
            latencyMs: Date.now() - start,
          },
        });
        return {
          promptRunId: run.id,
          status: PromptStatus.CLARIFICATION_NEEDED,
          provider: plan.provider,
          model: plan.model,
          intentSummary: `No product found matching '${hint}'`,
          requiresConfirmation: false,
          clarificationQuestion: `I couldn't find a product matching "${hint}". Could you provide the exact SKU?`,
          toolCalls: [],
          previews: [],
        };
      }

      if (matches.length > 1) {
        const run = await prisma.promptRun.create({
          data: {
            userId: params.userId,
            prompt: params.prompt,
            provider: plan.provider,
            model: plan.model,
            status: PromptStatus.CLARIFICATION_NEEDED,
            latencyMs: Date.now() - start,
          },
        });
        const choices = matches.map((m) => `${m.product.title} (SKU: ${m.sku})`).join('; ');
        return {
          promptRunId: run.id,
          status: PromptStatus.CLARIFICATION_NEEDED,
          provider: plan.provider,
          model: plan.model,
          intentSummary: `Multiple matches found for '${hint}'`,
          requiresConfirmation: false,
          clarificationQuestion: `Multiple products matched "${hint}": ${choices}. Please specify the exact SKU.`,
          toolCalls: [],
          previews: [],
        };
      }

      const rest = { ...call.args };
      delete rest.productHint;
      resolvedCalls.push({ tool: call.tool, args: { ...rest, sku: matches[0].sku } });
    } else {
      resolvedCalls.push(call);
    }
  }

  // Permission-aware check BEFORE preview or execution
  for (const call of resolvedCalls) {
    const tool = findTool(call.tool);
    if (!tool) {
      throw new Error(`Unknown tool '${call.tool}'`);
    }
    const auth = checkToolAuthorization(tool, ctx);
    if (!auth.allowed) {
      const run = await prisma.promptRun.create({
        data: {
          userId: params.userId,
          prompt: params.prompt,
          provider: plan.provider,
          model: plan.model,
          parsedPlan: { toolCalls: resolvedCalls } as any,
          status: PromptStatus.DENIED,
          errorMessage: auth.reason,
          latencyMs: Date.now() - start,
        },
      });
      await recordAuditLog({
        actorType: ActorType.USER,
        actorId: params.userId,
        actorLabel: `${params.userEmail} (${params.role})`,
        action: `PROMPT_PERMISSION_DENIED:${tool.name}`,
        entityType: 'PromptRun',
        entityId: run.id,
        afterJson: { prompt: params.prompt, required: auth.requiredPermissionOrScope },
        requestId: params.requestId,
        ipAddress: params.ipAddress,
        channel: AuditChannel.PROMPT,
      });
      return {
        promptRunId: run.id,
        status: PromptStatus.DENIED,
        provider: plan.provider,
        model: plan.model,
        intentSummary: plan.intentSummary,
        requiresConfirmation: false,
        permissionError: auth.reason,
        toolCalls: resolvedCalls,
        previews: [],
      };
    }
  }

  const hasMutation = resolvedCalls.some((c) => findTool(c.tool)?.isMutating);

  // If mutating, return Plan Preview + diff (require explicit confirmation!)
  if (hasMutation) {
    const previews: ToolPreviewDiff[] = [];
    for (const call of resolvedCalls) {
      const tool = findTool(call.tool)!;
      const validated = tool.schema.parse(call.args);
      if (tool.preview) {
        previews.push(await tool.preview(validated, ctx));
      } else {
        previews.push({
          tool: tool.name,
          summary: `${tool.name} (${JSON.stringify(validated)})`,
          affectedCount: 1,
          isDestructive: Boolean(tool.isDestructive),
          affectedRecords: [{ id: 'plan', label: tool.name, after: validated }],
        });
      }
    }

    const run = await prisma.promptRun.create({
      data: {
        userId: params.userId,
        prompt: params.prompt,
        provider: plan.provider,
        model: plan.model,
        parsedPlan: { toolCalls: resolvedCalls, previews } as any,
        status: PromptStatus.PLANNED,
        tokensUsed: plan.tokensUsed,
        latencyMs: Date.now() - start,
      },
    });

    return {
      promptRunId: run.id,
      status: PromptStatus.PLANNED,
      provider: plan.provider,
      model: plan.model,
      intentSummary: plan.intentSummary,
      requiresConfirmation: true,
      toolCalls: resolvedCalls,
      previews,
    };
  }

  // Read-only tools execute immediately
  const results: unknown[] = [];
  for (const call of resolvedCalls) {
    const tool = findTool(call.tool)!;
    const validated = tool.schema.parse(call.args);
    results.push({ tool: tool.name, data: await tool.execute(validated, ctx) });
  }

  const run = await prisma.promptRun.create({
    data: {
      userId: params.userId,
      prompt: params.prompt,
      provider: plan.provider,
      model: plan.model,
      parsedPlan: { toolCalls: resolvedCalls } as any,
      status: PromptStatus.EXECUTED,
      resultJson: results as any,
      tokensUsed: plan.tokensUsed,
      latencyMs: Date.now() - start,
    },
  });

  return {
    promptRunId: run.id,
    status: PromptStatus.EXECUTED,
    provider: plan.provider,
    model: plan.model,
    intentSummary: plan.intentSummary,
    requiresConfirmation: false,
    toolCalls: resolvedCalls,
    previews: [],
    executionResult: results.length === 1 ? (results[0] as any).data : results,
  };
}

export async function confirmPromptPlan(params: {
  promptRunId: string;
  userId: string;
  userEmail: string;
  role: Role;
  requestId: string;
  ipAddress?: string;
}) {
  const run = await prisma.promptRun.findUnique({ where: { id: params.promptRunId } });
  if (!run) throw new Error('PromptRun not found');
  if (run.status !== PromptStatus.PLANNED) {
    throw new Error(`PromptRun is in status ${run.status} and cannot be confirmed.`);
  }

  const parsed = run.parsedPlan as { toolCalls: Array<{ tool: string; args: Record<string, unknown> }> };
  const ctx: ToolExecutionContext = {
    principalType: 'human',
    actorId: params.userId,
    actorLabel: `${params.userEmail} (${params.role})`,
    humanRole: params.role,
    channel: AuditChannel.PROMPT,
    requestId: params.requestId,
    ipAddress: params.ipAddress,
  };

  const results: unknown[] = [];
  for (const call of parsed.toolCalls) {
    const tool = findTool(call.tool);
    if (!tool) throw new Error(`Unknown tool ${call.tool}`);
    const auth = checkToolAuthorization(tool, ctx);
    if (!auth.allowed) {
      throw new Error(auth.reason || 'Permission denied');
    }
    const validated = tool.schema.parse(call.args);
    results.push({ tool: tool.name, data: await tool.execute(validated, ctx) });
  }

  const updated = await prisma.promptRun.update({
    where: { id: run.id },
    data: {
      status: PromptStatus.EXECUTED,
      resultJson: results as any,
    },
  });

  return {
    promptRunId: updated.id,
    status: updated.status,
    executionResult: results.length === 1 ? (results[0] as any).data : results,
  };
}

export async function undoPromptRun(params: {
  promptRunId: string;
  userId: string;
  userEmail: string;
  role: Role;
  requestId: string;
}) {
  const run = await prisma.promptRun.findUnique({ where: { id: params.promptRunId } });
  if (!run) throw new Error('PromptRun not found');
  if (run.status === PromptStatus.UNDONE) {
    return { alreadyUndone: true, revertedCount: 0 };
  }

  // Find AuditLogs created by this PromptRun's execution request or recent prompt logs by same user
  const logs = await prisma.auditLog.findMany({
    where: {
      actorId: run.userId,
      channel: AuditChannel.PROMPT,
      revertedAt: null,
      createdAt: { gte: run.createdAt },
    },
    orderBy: { createdAt: 'desc' },
    take: 10,
  });

  let revertedCount = 0;
  for (const log of logs) {
    const ok = await revertSingleAuditLog(log.id, params.userId, `${params.userEmail} (${params.role})`, params.requestId);
    if (ok) revertedCount++;
  }

  await prisma.promptRun.update({
    where: { id: run.id },
    data: { status: PromptStatus.UNDONE, undoneAt: new Date() },
  });

  return { alreadyUndone: false, revertedCount };
}

export async function revertSingleAuditLog(
  auditLogId: string,
  actorId: string,
  actorLabel: string,
  requestId: string
): Promise<boolean> {
  const log = await prisma.auditLog.findUnique({ where: { id: auditLogId } });
  if (!log || log.revertedAt) return false;

  const before = log.beforeJson as any;

  await prisma.$transaction(async (tx) => {
    if (log.entityType === 'InventoryLevel' && before && typeof before.quantityOnHand === 'number') {
      const existing = await tx.inventoryLevel.findUnique({ where: { id: log.entityId } });
      if (existing) {
        const prevQty = existing.quantityOnHand;
        await tx.inventoryLevel.update({
          where: { id: log.entityId },
          data: {
            quantityOnHand: before.quantityOnHand,
            ...(typeof before.reorderPoint === 'number' ? { reorderPoint: before.reorderPoint } : {}),
          },
        });
        await tx.stockMovement.create({
          data: {
            variantId: existing.variantId,
            locationId: existing.locationId,
            inventoryLevelId: existing.id,
            delta: before.quantityOnHand - prevQty,
            previousQty: prevQty,
            newQty: before.quantityOnHand,
            reason: `Undo / Revert AuditLog ${log.id}`,
            referenceType: 'AuditRevert',
            referenceId: log.id,
            actorType: ActorType.USER,
            actorId,
          },
        });
      }
    } else if (log.entityType === 'Product') {
      if (log.action === 'PRODUCT_CREATED') {
        await tx.product.update({
          where: { id: log.entityId },
          data: { deletedAt: new Date(), status: 'DISCONTINUED' },
        });
      } else if (log.action === 'PRODUCT_SOFT_DELETED') {
        await tx.product.update({
          where: { id: log.entityId },
          data: { deletedAt: null, status: before?.status ?? 'ACTIVE' },
        });
        await tx.variant.updateMany({
          where: { productId: log.entityId },
          data: { deletedAt: null, isActive: true },
        });
      } else if (log.action === 'PRODUCT_UPDATED' && before) {
        await tx.product.update({
          where: { id: log.entityId },
          data: {
            title: before.title,
            description: before.description,
            status: before.status,
          },
        });
        if (Array.isArray(before.variants)) {
          for (const bv of before.variants) {
            await tx.variant.update({
              where: { id: bv.id },
              data: { price: bv.price },
            });
          }
        }
      }
    } else if (log.entityType === 'Dashboard' && log.action === 'DASHBOARD_CREATED') {
      await tx.dashboard.delete({ where: { id: log.entityId } }).catch(() => undefined);
    } else if (log.entityType === 'Dashboard' && log.action === 'DASHBOARD_UPDATED' && before) {
      await tx.dashboard.update({ where: { id: log.entityId }, data: { specJson: before } });
    }

    await tx.auditLog.update({
      where: { id: log.id },
      data: { revertedAt: new Date(), revertedById: actorId },
    });

    await recordAuditLog(
      {
        actorType: ActorType.USER,
        actorId,
        actorLabel,
        action: `REVERTED:${log.action}`,
        entityType: log.entityType,
        entityId: log.entityId,
        beforeJson: log.afterJson,
        afterJson: log.beforeJson,
        requestId,
        channel: AuditChannel.WEB,
      },
      tx
    );
  });

  return true;
}
