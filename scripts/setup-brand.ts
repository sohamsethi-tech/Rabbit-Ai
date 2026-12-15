import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { runBrandSetupPipeline } from '../backend/src/services/setup.service.js';
import { prisma } from '../backend/src/lib/prisma.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

function parseArgs(argv: string[]) {
  let url = process.env.BRAND_URL || 'https://blackberrys.com';
  let upload = './sample-data/inventory_sample.xlsx';
  let dryRun = true;

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--url' && argv[i + 1]) url = argv[++i];
    else if (argv[i] === '--upload' && argv[i + 1]) upload = argv[++i];
    else if (argv[i] === '--live-shopify') dryRun = false;
  }
  return { url, upload, dryRun };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log(`🚀 Running AgentStock Brand Setup Pipeline for ${args.url} (upload: ${args.upload})...`);
  const report = await runBrandSetupPipeline({
    brandUrl: args.url,
    uploadPath: args.upload,
    shopifyDryRun: args.dryRun,
  });

  console.log('\n=== Brand Setup Pipeline Report ===');
  for (const s of report.stages) {
    console.log(`[Stage ${s.stage}] (${s.status.toUpperCase()}, ${s.durationMs}ms) ${s.name}: ${s.detail}`);
  }
  console.log('\nURLs:', JSON.stringify(report.urls, null, 2));
  console.log('\nShopify Status:', JSON.stringify(report.shopifyStatus, null, 2));
  console.log('\nGenerated Artifacts:', report.generatedArtifacts.join(', '));
  console.log('\nFresh Read-Only Agent Credential:', JSON.stringify(report.freshAgentCredential, null, 2));
}

main()
  .catch((err) => {
    console.error('❌ Setup pipeline failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
