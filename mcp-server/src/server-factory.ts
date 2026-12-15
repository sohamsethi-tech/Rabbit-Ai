import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

export interface McpToolDef {
  name: string;
  backendTool: string;
  requiredScope: string;
  description: string;
  inputSchema: Record<string, unknown>;
  schema: z.ZodTypeAny;
  defaultArgs?: Record<string, unknown>;
}

export const MCP_TOOLS: McpToolDef[] = [
  {
    name: 'list_products',
    backendTool: 'products.search',
    requiredScope: 'catalog:read',
    description: 'List catalog products with prices, SKUs, and stock across warehouses.',
    schema: z.object({
      status: z.enum(['ACTIVE', 'DRAFT', 'DISCONTINUED']).optional(),
      limit: z.number().int().min(1).max(50).optional().default(20),
    }),
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['ACTIVE', 'DRAFT', 'DISCONTINUED'] },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
    },
  },
  {
    name: 'get_product',
    backendTool: 'products.get',
    requiredScope: 'catalog:read',
    description: 'Get full product details, variants, and inventory by ID, handle, or SKU.',
    schema: z.object({ idOrHandleOrSku: z.string().min(1) }),
    inputSchema: {
      type: 'object',
      required: ['idOrHandleOrSku'],
      properties: { idOrHandleOrSku: { type: 'string' } },
    },
  },
  {
    name: 'search_products',
    backendTool: 'products.search',
    requiredScope: 'catalog:read',
    description: 'Search products by title, handle, SKU, or maximum total stock threshold.',
    schema: z.object({
      query: z.string().optional(),
      maxTotalStock: z.number().int().nonnegative().optional(),
      limit: z.number().int().min(1).max(50).optional().default(20),
    }),
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        maxTotalStock: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: 'get_inventory',
    backendTool: 'inventory.get',
    requiredScope: 'inventory:read',
    description: 'Get warehouse inventory levels by SKU, search, or location code (DEL-WH1, MUM-WH1, BLR-WH1).',
    schema: z.object({
      sku: z.string().optional(),
      search: z.string().optional(),
      location: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional().default(30),
    }),
    inputSchema: {
      type: 'object',
      properties: {
        sku: { type: 'string' },
        search: { type: 'string' },
        location: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
  },
  {
    name: 'list_low_stock',
    backendTool: 'inventory.get',
    requiredScope: 'inventory:read',
    description: 'List inventory rows at or below reorder point or under a given unit threshold.',
    schema: z.object({
      belowUnits: z.number().int().nonnegative().optional(),
      location: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional().default(30),
    }),
    defaultArgs: { lowStockOnly: true },
    inputSchema: {
      type: 'object',
      properties: {
        belowUnits: { type: 'integer', minimum: 0 },
        location: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
  },
  {
    name: 'adjust_inventory',
    backendTool: 'inventory.adjust',
    requiredScope: 'inventory:write',
    description: 'Adjust stock quantity by delta (+/-) and/or reorderPoint for a SKU at a warehouse location.',
    schema: z.object({
      sku: z.string().min(1),
      location: z.string().optional().default('DEL-WH1'),
      delta: z.number().int(),
      reason: z.string().min(2).default('MCP stock adjustment'),
      reorderPoint: z.number().int().nonnegative().optional(),
    }),
    inputSchema: {
      type: 'object',
      required: ['sku', 'delta'],
      properties: {
        sku: { type: 'string' },
        location: { type: 'string', default: 'DEL-WH1' },
        delta: { type: 'integer' },
        reason: { type: 'string' },
        reorderPoint: { type: 'integer', minimum: 0 },
      },
    },
  },
  {
    name: 'create_product',
    backendTool: 'products.create',
    requiredScope: 'catalog:write',
    description: 'Create a new product with primary SKU, price, and optional warehouse stock.',
    schema: z.object({
      title: z.string().min(1),
      sku: z.string().min(1),
      price: z.number().positive(),
      initialQuantity: z.number().int().nonnegative().optional().default(0),
      location: z.string().optional().default('Delhi'),
    }),
    inputSchema: {
      type: 'object',
      required: ['title', 'sku', 'price'],
      properties: {
        title: { type: 'string' },
        sku: { type: 'string' },
        price: { type: 'number' },
        initialQuantity: { type: 'integer', minimum: 0 },
        location: { type: 'string' },
      },
    },
  },
  {
    name: 'update_product',
    backendTool: 'products.update',
    requiredScope: 'catalog:write',
    description: 'Update product title, status, description, or variant price by ID or SKU.',
    schema: z.object({
      idOrSku: z.string().min(1),
      title: z.string().optional(),
      price: z.number().positive().optional(),
      status: z.enum(['ACTIVE', 'DRAFT', 'DISCONTINUED']).optional(),
    }),
    inputSchema: {
      type: 'object',
      required: ['idOrSku'],
      properties: {
        idOrSku: { type: 'string' },
        title: { type: 'string' },
        price: { type: 'number' },
        status: { type: 'string', enum: ['ACTIVE', 'DRAFT', 'DISCONTINUED'] },
      },
    },
  },
  {
    name: 'delete_product',
    backendTool: 'products.delete',
    requiredScope: 'catalog:write',
    description: 'Soft-delete a product by ID or all discontinued products with zero stock.',
    schema: z.object({
      productId: z.string().optional(),
      discontinuedZeroStockOnly: z.boolean().optional().default(false),
    }),
    inputSchema: {
      type: 'object',
      properties: {
        productId: { type: 'string' },
        discontinuedZeroStockOnly: { type: 'boolean' },
      },
    },
  },
  {
    name: 'sales_summary',
    backendTool: 'sales.summary',
    requiredScope: 'sales:read',
    description: 'Summarize synthetic sales revenue & units sold by channel, month, or category.',
    schema: z.object({
      days: z.number().int().min(1).max(365).optional().default(90),
      groupBy: z.enum(['channel', 'month', 'category', 'product']).optional().default('channel'),
      limit: z.number().int().min(1).max(25).optional().default(10),
    }),
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', minimum: 1, maximum: 365 },
        groupBy: { type: 'string', enum: ['channel', 'month', 'category', 'product'] },
        limit: { type: 'integer', minimum: 1, maximum: 25 },
      },
    },
  },
  {
    name: 'top_sellers',
    backendTool: 'sales.summary',
    requiredScope: 'sales:read',
    description: 'Return top selling products by revenue and units sold.',
    schema: z.object({
      days: z.number().int().min(1).max(365).optional().default(90),
      limit: z.number().int().min(1).max(25).optional().default(10),
    }),
    defaultArgs: { groupBy: 'product' },
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', minimum: 1, maximum: 365 },
        limit: { type: 'integer', minimum: 1, maximum: 25 },
      },
    },
  },
  {
    name: 'generate_dashboard',
    backendTool: 'dashboard.create',
    requiredScope: 'dashboard:create',
    description: 'Compile and save a DashboardSpec analytics dashboard.',
    schema: z.object({
      name: z.string().min(1),
      spec: z.object({
        title: z.string().min(1),
        dateRange: z.enum(['30d', '90d', '180d', '365d']).default('180d'),
        widgets: z.array(z.record(z.unknown())).min(1),
      }),
    }),
    inputSchema: {
      type: 'object',
      required: ['name', 'spec'],
      properties: {
        name: { type: 'string' },
        spec: { type: 'object' },
      },
    },
  },
  {
    name: 'run_inventory_insights',
    backendTool: 'insights.run',
    requiredScope: 'insights:run',
    description: 'Run moving-average forecast, stockout risk, dead-stock, and z-score sales anomaly insights.',
    schema: z.object({
      focus: z.enum(['all', 'stockout', 'dead_stock', 'anomalies']).optional().default('all'),
    }),
    inputSchema: {
      type: 'object',
      properties: {
        focus: { type: 'string', enum: ['all', 'stockout', 'dead_stock', 'anomalies'] },
      },
    },
  },
  {
    name: 'export_inventory',
    backendTool: 'export.generate',
    requiredScope: 'inventory:read',
    description: 'Generate an Excel (.xlsx) or CSV download link for inventory.',
    schema: z.object({
      format: z.enum(['xlsx', 'csv']).optional().default('xlsx'),
      location: z.string().optional(),
      lowStockOnly: z.boolean().optional().default(false),
    }),
    defaultArgs: { resource: 'inventory' },
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['xlsx', 'csv'] },
        location: { type: 'string' },
        lowStockOnly: { type: 'boolean' },
      },
    },
  },
];

export interface ValidatedAgentSession {
  agentId: string;
  agentName: string;
  clientId: string;
  scopes: string[];
  bearerToken: string;
}

export async function validateAgentBearerWithBackend(
  backendUrl: string,
  bearerToken: string
): Promise<ValidatedAgentSession> {
  const res = await fetch(`${backendUrl}/agent/v1/auth/introspect`, {
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      'X-AgentStock-Channel': 'MCP',
    },
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Token rejected by AgentStock backend (${res.status}): ${errText}`);
  }
  const data = (await res.json()) as {
    agentId: string;
    agentName: string;
    clientId: string;
    scopes: string[];
  };
  return { ...data, bearerToken };
}

export function createScopedMcpServer(backendUrl: string, session: ValidatedAgentSession): Server {
  const allowedTools = MCP_TOOLS.filter(
    (t) => session.scopes.includes('*') || session.scopes.includes(t.requiredScope)
  );

  const server = new Server(
    { name: 'agentstock-mcp', version: '1.0.0' },
    { capabilities: { tools: {}, resources: {}, prompts: {} } }
  );

  // Scope-filtered tool listing: tools outside scope are NOT even listed
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: allowedTools.map((t) => ({
      name: t.name,
      description: `${t.description} [scope: ${t.requiredScope}]`,
      inputSchema: t.inputSchema,
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name;
    const def = MCP_TOOLS.find((t) => t.name === toolName);
    if (!def) {
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error: `Unknown tool '${toolName}'`, code: 'TOOL_NOT_FOUND' }) }],
      };
    }

    if (!session.scopes.includes('*') && !session.scopes.includes(def.requiredScope)) {
      // Still forward to backend so backend writes a SCOPE_DENIED AuditLog with channel=MCP
      await fetch(`${backendUrl}/agent/v1/tools/${encodeURIComponent(def.backendTool)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.bearerToken}`,
          'X-AgentStock-Channel': 'MCP',
        },
        body: JSON.stringify(request.params.arguments ?? {}),
      }).catch(() => undefined);

      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: `Insufficient scope for '${toolName}'`,
              code: 'INSUFFICIENT_SCOPE',
              required_scope: def.requiredScope,
              granted_scopes: session.scopes,
            }),
          },
        ],
      };
    }

    const parsedArgs = def.schema.safeParse(request.params.arguments ?? {});
    if (!parsedArgs.success) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              error: 'Invalid tool arguments',
              code: 'VALIDATION_ERROR',
              issues: parsedArgs.error.issues,
            }),
          },
        ],
      };
    }

    const mergedBody = { ...(def.defaultArgs ?? {}), ...(parsedArgs.data as Record<string, unknown>) };
    const resp = await fetch(`${backendUrl}/agent/v1/tools/${encodeURIComponent(def.backendTool)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.bearerToken}`,
        'X-AgentStock-Channel': 'MCP',
      },
      body: JSON.stringify(mergedBody),
    });

    const json = await resp.json();
    if (!resp.ok) {
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify(json, null, 2) }],
      };
    }

    return {
      content: [{ type: 'text', text: JSON.stringify(json.data ?? json, null, 2) }],
    };
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: 'agentstock://catalog',
        name: 'Brand Product Catalog',
        description: 'Live AgentStock product catalog JSON (requires catalog:read)',
        mimeType: 'application/json',
      },
      {
        uri: 'agentstock://inventory/low-stock',
        name: 'Low-Stock Warehouse Items',
        description: 'Variants currently at or below reorder point (requires inventory:read)',
        mimeType: 'application/json',
      },
      {
        uri: 'agentstock://schema',
        name: 'AgentStock OpenAPI & Agent Manifest',
        description: 'Machine-readable agent.json & API capabilities',
        mimeType: 'application/json',
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;
    let endpoint = '/.well-known/agent.json';
    if (uri === 'agentstock://catalog') endpoint = '/agent/v1/catalog/products?limit=25';
    else if (uri === 'agentstock://inventory/low-stock') endpoint = '/agent/v1/inventory/low-stock';

    const resp = await fetch(`${backendUrl}${endpoint}`, {
      headers: {
        Authorization: `Bearer ${session.bearerToken}`,
        'X-AgentStock-Channel': 'MCP',
      },
    });
    const text = await resp.text();
    return {
      contents: [{ uri, mimeType: 'application/json', text }],
    };
  });

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: [
      {
        name: 'weekly_inventory_review',
        description: 'Review low-stock SKUs, dead stock, and 90-day channel sales performance.',
        arguments: [{ name: 'warehouse', description: 'Optional warehouse code (DEL-WH1, MUM-WH1, BLR-WH1)', required: false }],
      },
      {
        name: 'reorder_planner',
        description: 'Identify stockout risks and adjust reorder points or suggest PO quantities.',
        arguments: [{ name: 'target_days', description: 'Target days of cover (default 28)', required: false }],
      },
    ],
  }));

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const name = request.params.name;
    const args = request.params.arguments ?? {};
    if (name === 'weekly_inventory_review') {
      return {
        description: 'Weekly Inventory & Sales Executive Review',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Run a weekly inventory review${args.warehouse ? ` focused on ${args.warehouse}` : ''}: call list_low_stock, sales_summary (days=90, groupBy="channel"), and run_inventory_insights, then summarize critical risks and recommended reorders.`,
            },
          },
        ],
      };
    }
    return {
      description: 'Automated Reorder Planner',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Inspect items below reorder threshold using list_low_stock and run_inventory_insights, targeting ${args.target_days || '28'} days of cover, and use adjust_inventory only where authorized.`,
          },
        },
      ],
    };
  });

  return server;
}
