import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../../../.env');
dotenv.config({ path: rootEnvPath });
dotenv.config();

const EnvSchema = z.object({
  PORT: z.coerce.number().default(4000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().min(1),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173,https://rabbit-ai-three.vercel.app'),
  PUBLIC_API_URL: z.string().default('https://agentstock-backend-brf2.onrender.com'),
  PUBLIC_FRONTEND_URL: z.string().default('https://rabbit-ai-three.vercel.app'),
  MCP_PUBLIC_URL: z.string().default('https://agentstock-mcp-brf2.onrender.com/mcp'),

  JWT_ACCESS_SECRET: z.string().min(16).default('agentstock-local-dev-access-secret-key-2026'),
  JWT_REFRESH_SECRET: z.string().min(16).default('agentstock-local-dev-refresh-secret-key-2026'),
  AGENT_JWT_SECRET: z.string().min(16).default('agentstock-local-dev-agent-secret-key-2026'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),

  LLM_PROVIDER: z.enum(['gemini', 'anthropic', 'openai', 'fallback']).default('gemini'),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  ANTHROPIC_API_KEY: z.string().optional().default(''),
  OPENAI_API_KEY: z.string().optional().default(''),

  BRAND_URL: z.string().default('https://blackberrys.com'),
  BRAND_FALLBACK_URL: z.string().default('https://www.allbirds.com'),

  SHOPIFY_STORE_DOMAIN: z.string().optional().default(''),
  SHOPIFY_ADMIN_TOKEN: z.string().optional().default(''),
});

export const env = EnvSchema.parse(process.env);

export const ROOT_DIR = path.resolve(__dirname, '../../..');
export const SAMPLE_DATA_DIR = path.join(ROOT_DIR, 'sample-data');
