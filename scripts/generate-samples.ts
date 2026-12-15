import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { stringify } from 'csv-stringify/sync';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const SAMPLE_DIR = path.join(ROOT_DIR, 'sample-data');
const CATALOG_PATH = path.join(SAMPLE_DIR, 'raw', 'active-catalog.json');

// Seeded PRNG (Mulberry32) for deterministic synthetic sample data
function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function generateSampleFiles() {
  await fs.mkdir(SAMPLE_DIR, { recursive: true });
  const raw = await fs.readFile(CATALOG_PATH, 'utf8');
  const catalog = JSON.parse(raw);

  const variants: Array<{ sku: string; productTitle: string; price: number; category: string }> = [];
  for (const p of catalog.products) {
    for (const v of p.variants || []) {
      variants.push({
        sku: v.sku,
        productTitle: p.title,
        price: Number(v.price) || 1999,
        category: p.categoryName || 'Apparel',
      });
    }
  }

  const rng = createRng(20261215);
  const locations = ['DEL-WH1', 'MUM-WH1', 'BLR-WH1'];

  // 1. Inventory Sample (30 rows using real SKUs across 3 warehouses)
  const inventoryRows = variants.slice(0, 10).flatMap((v, idx) =>
    locations.map((loc, lIdx) => ({
      sku: v.sku,
      location_code: loc,
      product_title: v.productTitle,
      quantity_on_hand: idx === 0 && lIdx === 0 ? 4 : Math.floor(15 + rng() * 65),
      reserved: Math.floor(rng() * 5),
      reorder_point: 15,
      reorder_quantity: 45,
      unit_price: v.price,
      data_origin: 'SYNTHETIC_SAMPLE',
    }))
  );

  // Inventory XLSX
  const invWb = new ExcelJS.Workbook();
  const invWs = invWb.addWorksheet('Inventory');
  invWs.columns = [
    { header: 'sku', key: 'sku', width: 20 },
    { header: 'location_code', key: 'location_code', width: 16 },
    { header: 'product_title', key: 'product_title', width: 40 },
    { header: 'quantity_on_hand', key: 'quantity_on_hand', width: 18 },
    { header: 'reserved', key: 'reserved', width: 12 },
    { header: 'reorder_point', key: 'reorder_point', width: 16 },
    { header: 'reorder_quantity', key: 'reorder_quantity', width: 18 },
    { header: 'unit_price', key: 'unit_price', width: 14 },
    { header: 'data_origin', key: 'data_origin', width: 18 },
  ];
  invWs.views = [{ state: 'frozen', ySplit: 1 }];
  invWs.getRow(1).font = { bold: true };
  inventoryRows.forEach((r) => invWs.addRow(r));
  await invWb.xlsx.writeFile(path.join(SAMPLE_DIR, 'inventory_sample.xlsx'));

  // Inventory CSV
  const invCsv = stringify(inventoryRows, { header: true });
  await fs.writeFile(path.join(SAMPLE_DIR, 'inventory_sample.csv'), invCsv, 'utf8');

  // 2. Inventory With Errors XLSX (deliberately bad rows to demo validation preview)
  const errRows = [
    {
      sku: variants[0]?.sku || '8909520548714',
      location_code: 'DEL-WH1',
      product_title: variants[0]?.productTitle || 'Valid Row',
      quantity_on_hand: 32,
      reserved: 2,
      reorder_point: 15,
      reorder_quantity: 40,
      unit_price: variants[0]?.price || 1499,
    },
    {
      sku: 'UNKNOWN-SKU-9999',
      location_code: 'MUM-WH1',
      product_title: 'Unknown Product SKU',
      quantity_on_hand: 25,
      reserved: 0,
      reorder_point: 10,
      reorder_quantity: 30,
      unit_price: 2499,
    },
    {
      sku: variants[1]?.sku || '8909520548721',
      location_code: 'BLR-WH1',
      product_title: variants[1]?.productTitle || 'Negative Stock Row',
      quantity_on_hand: -12,
      reserved: 0,
      reorder_point: 15,
      reorder_quantity: 50,
      unit_price: 1499,
    },
    {
      sku: variants[2]?.sku || '8909520548738',
      location_code: 'MUM-WH1',
      product_title: variants[2]?.productTitle || 'Bad Price Row',
      quantity_on_hand: 18,
      reserved: 1,
      reorder_point: 15,
      reorder_quantity: 50,
      unit_price: -499,
    },
    {
      sku: variants[3]?.sku || '8909520548745',
      location_code: 'INVALID-LOC',
      product_title: variants[3]?.productTitle || 'Unknown Warehouse',
      quantity_on_hand: 10,
      reserved: 0,
      reorder_point: 10,
      reorder_quantity: 30,
      unit_price: 1999,
    },
    {
      sku: variants[4]?.sku || '8909520548752',
      location_code: 'DEL-WH1',
      product_title: variants[4]?.productTitle || 'Warning Reserved > OnHand',
      quantity_on_hand: 5,
      reserved: 9,
      reorder_point: 15,
      reorder_quantity: 50,
      unit_price: 2999,
    },
  ];

  const errWb = new ExcelJS.Workbook();
  const errWs = errWb.addWorksheet('InventoryErrors');
  errWs.columns = [
    { header: 'sku', key: 'sku', width: 22 },
    { header: 'location_code', key: 'location_code', width: 16 },
    { header: 'product_title', key: 'product_title', width: 34 },
    { header: 'quantity_on_hand', key: 'quantity_on_hand', width: 18 },
    { header: 'reserved', key: 'reserved', width: 12 },
    { header: 'reorder_point', key: 'reorder_point', width: 16 },
    { header: 'reorder_quantity', key: 'reorder_quantity', width: 18 },
    { header: 'unit_price', key: 'unit_price', width: 14 },
  ];
  errWs.views = [{ state: 'frozen', ySplit: 1 }];
  errWs.getRow(1).font = { bold: true };
  errRows.forEach((r) => errWs.addRow(r));
  await errWb.xlsx.writeFile(path.join(SAMPLE_DIR, 'inventory_with_errors.xlsx'));

  // 3. Sales Sample (120 synthetic order lines)
  const channels = ['WEB', 'APP', 'MARKETPLACE', 'RETAIL'] as const;
  const regions = ['North', 'West', 'South', 'East'] as const;
  const salesRows = Array.from({ length: 120 }, (_, i) => {
    const v = variants[Math.floor(rng() * Math.min(20, variants.length))];
    const loc = locations[Math.floor(rng() * locations.length)];
    const qty = 1 + Math.floor(rng() * 4);
    const discount = rng() > 0.7 ? Math.round(v.price * 0.1) : 0;
    const daysAgo = Math.floor(rng() * 90);
    const d = new Date(Date.now() - daysAgo * 86400_000).toISOString().slice(0, 10);
    return {
      order_number: `ORD-IMP-${String(5000 + i)}`,
      order_date: d,
      channel: channels[Math.floor(rng() * channels.length)],
      region: regions[Math.floor(rng() * regions.length)],
      location_code: loc,
      sku: v.sku,
      quantity: qty,
      unit_price: v.price,
      discount,
      data_origin: 'SYNTHETIC_SAMPLE',
    };
  });

  const salesWb = new ExcelJS.Workbook();
  const salesWs = salesWb.addWorksheet('Sales');
  salesWs.columns = [
    { header: 'order_number', key: 'order_number', width: 18 },
    { header: 'order_date', key: 'order_date', width: 14 },
    { header: 'channel', key: 'channel', width: 14 },
    { header: 'region', key: 'region', width: 12 },
    { header: 'location_code', key: 'location_code', width: 16 },
    { header: 'sku', key: 'sku', width: 20 },
    { header: 'quantity', key: 'quantity', width: 12 },
    { header: 'unit_price', key: 'unit_price', width: 14 },
    { header: 'discount', key: 'discount', width: 12 },
    { header: 'data_origin', key: 'data_origin', width: 18 },
  ];
  salesWs.views = [{ state: 'frozen', ySplit: 1 }];
  salesWs.getRow(1).font = { bold: true };
  salesRows.forEach((r) => salesWs.addRow(r));
  await salesWb.xlsx.writeFile(path.join(SAMPLE_DIR, 'sales_sample.xlsx'));

  const salesCsv = stringify(salesRows, { header: true });
  await fs.writeFile(path.join(SAMPLE_DIR, 'sales_sample.csv'), salesCsv, 'utf8');

  console.log('✅ Generated sample Excel/CSV files in sample-data/');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateSampleFiles().catch((err) => {
    console.error('❌ Failed generating sample files:', err);
    process.exit(1);
  });
}
