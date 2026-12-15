import { env } from './config/env.js';
import { buildApp } from './app.js';

async function start() {
  const app = await buildApp();
  await app.listen({ port: env.PORT, host: '0.0.0.0' });
  app.log.info(`🚀 AgentStock Backend listening on http://localhost:${env.PORT}`);
  app.log.info(`📚 OpenAPI Docs available at http://localhost:${env.PORT}/docs`);
}

start().catch((err) => {
  console.error('Failed to start backend:', err);
  process.exit(1);
});
