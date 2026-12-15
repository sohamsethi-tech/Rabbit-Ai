import { Role } from '@prisma/client';

export type HumanPermission =
  | 'products:read'
  | 'products:write'
  | 'products:soft_delete'
  | 'products:hard_delete'
  | 'inventory:read'
  | 'inventory:write'
  | 'sales:read'
  | 'excel:import'
  | 'excel:export'
  | 'prompt:use'
  | 'prompt:mutate'
  | 'dashboards:read'
  | 'dashboards:write'
  | 'insights:read'
  | 'insights:run'
  | 'agents:read'
  | 'agents:manage'
  | 'users:manage'
  | 'audit:read'
  | 'audit:revert'
  | 'setup:run';

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<HumanPermission>> = {
  ADMIN: new Set<HumanPermission>([
    'products:read',
    'products:write',
    'products:soft_delete',
    'products:hard_delete',
    'inventory:read',
    'inventory:write',
    'sales:read',
    'excel:import',
    'excel:export',
    'prompt:use',
    'prompt:mutate',
    'dashboards:read',
    'dashboards:write',
    'insights:read',
    'insights:run',
    'agents:read',
    'agents:manage',
    'users:manage',
    'audit:read',
    'audit:revert',
    'setup:run',
  ]),
  INVENTORY_MANAGER: new Set<HumanPermission>([
    'products:read',
    'products:write',
    'products:soft_delete',
    'inventory:read',
    'inventory:write',
    'sales:read',
    'excel:import',
    'excel:export',
    'prompt:use',
    'prompt:mutate',
    'dashboards:read',
    'insights:read',
    'insights:run',
  ]),
  ANALYST: new Set<HumanPermission>([
    'products:read',
    'inventory:read',
    'sales:read',
    'excel:export',
    'prompt:use',
    'dashboards:read',
    'dashboards:write',
    'insights:read',
    'insights:run',
  ]),
  VIEWER: new Set<HumanPermission>([
    'products:read',
    'inventory:read',
    'sales:read',
    'dashboards:read',
    'insights:read',
  ]),
};

export function hasHumanPermission(role: Role, perm: HumanPermission): boolean {
  return ROLE_PERMISSIONS[role]?.has(perm) ?? false;
}

export const ALL_AGENT_SCOPES = [
  'catalog:read',
  'catalog:write',
  'inventory:read',
  'inventory:write',
  'sales:read',
  'dashboard:create',
  'insights:run',
  'admin:read',
] as const;

export type AgentScope = (typeof ALL_AGENT_SCOPES)[number];

export function hasAgentScope(scopes: string[], required: AgentScope): boolean {
  return scopes.includes(required) || scopes.includes('*');
}
