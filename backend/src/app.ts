import crypto from 'node:crypto';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { ZodError } from 'zod';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { authRoutes } from './routes/auth.routes.js';
import { productRoutes } from './routes/products.routes.js';
import { inventoryRoutes } from './routes/inventory.routes.js';
import { salesRoutes } from './routes/sales.routes.js';
import { excelRoutes } from './routes/excel.routes.js';
import { promptRoutes } from './routes/prompt.routes.js';
import { dashboardRoutes } from './routes/dashboards.routes.js';
import { insightsRoutes } from './routes/insights.routes.js';
import { usersAndAuditRoutes } from './routes/users.routes.js';
import { agentAdminRoutes } from './routes/agents.routes.js';
import { agentV1Routes } from './routes/agent-v1.routes.js';
import { discoveryRoutes } from './routes/discovery.routes.js';
import { setupAndEvaluateRoutes } from './routes/setup.routes.js';

export async function buildApp() {
  const app = Fastify({
    loggerInstance: logger,
    genReqId: (req) => String(req.headers['x-request-id'] || `req_${crypto.randomUUID().slice(0, 12)}`),
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Request-Id', request.id);
    return payload;
  });

  const origins = env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  await app.register(cors, {
    origin: (origin, callback) => {
      if (!origin || origins.includes('*') || origins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });

  await app.register(helmet, {
    contentSecurityPolicy: false,
  });

  await app.register(cookie);
  await app.register(multipart, {
    limits: { fileSize: 25 * 1024 * 1024 },
  });

  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
  });

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'AgentStock API',
        description: 'Agentic E-Commerce Admin, Inventory, Prompt, and Agent JSON API',
        version: '1.0.0',
      },
      servers: [{ url: env.PUBLIC_API_URL }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
    },
    transform: jsonSchemaTransform,
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
  });

  app.get('/openapi.json', async () => app.swagger());

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        issues: err.issues,
        requestId: request.id,
      });
    }
    const statusCode = (err as any)?.statusCode && Number((err as any).statusCode) >= 400 ? Number((err as any).statusCode) : 500;
    if (statusCode >= 500) {
      request.log.error({ err, requestId: request.id }, 'Unhandled server error');
    }
    return reply.status(statusCode).send({
      error: err instanceof Error ? err.message : 'Internal server error',
      code: (err as any)?.code || 'SERVER_ERROR',
      requestId: request.id,
    });
  });

  await app.register(discoveryRoutes);
  await app.register(authRoutes);
  await app.register(productRoutes);
  await app.register(inventoryRoutes);
  await app.register(salesRoutes);
  await app.register(excelRoutes);
  await app.register(promptRoutes);
  await app.register(dashboardRoutes);
  await app.register(insightsRoutes);
  await app.register(usersAndAuditRoutes);
  await app.register(agentAdminRoutes);
  await app.register(agentV1Routes);
  await app.register(setupAndEvaluateRoutes);

  return app;
}
