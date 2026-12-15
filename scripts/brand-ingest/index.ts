import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import 'dotenv/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const RAW_DIR = path.join(ROOT_DIR, 'sample-data', 'raw');

const USER_AGENT = 'AgentStockIngestBot/1.0 (+https://github.com/sohamsethi/agentstock; polite-catalog-ingest)';
const POLITE_DELAY_MS = 350;

export interface NormalizedVariant {
  sku: string;
  title: string;
  size: string;
  colour: string;
  price: number;
  compareAtPrice: number | null;
  currency: string;
}

export interface NormalizedProduct {
  title: string;
  handle: string;
  description: string;
  vendor: string;
  categorySlug: string;
  categoryName: string;
  tags: string[];
  images: string[];
  status: 'ACTIVE' | 'DRAFT' | 'DISCONTINUED';
  variants: NormalizedVariant[];
}

export interface NormalizedCatalog {
  brand: {
    name: string;
    slug: string;
    url: string;
    platform: string;
    currency: string;
    description: string;
    logoUrl: string | null;
    dataSourceNote: string;
  };
  categories: Array<{ name: string; slug: string; description: string }>;
  products: NormalizedProduct[];
  fetchedAt: string;
  adapterUsed: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'item';
}

function stripHtml(html: string | null | undefined): string {
  if (!html) return '';
  const $ = cheerio.load(html);
  return $.text().replace(/\s+/g, ' ').trim().slice(0, 1000);
}

async function fetchWithPolicy(url: string): Promise<{ ok: boolean; status: number; text: string; contentType: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json, text/html, application/xml;q=0.9, */*;q=0.8',
      },
      signal: controller.signal,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, contentType: res.headers.get('content-type') || '' };
  } catch (err) {
    return { ok: false, status: 0, text: err instanceof Error ? err.message : 'fetch error', contentType: '' };
  } finally {
    clearTimeout(timer);
  }
}

async function checkRobotsAllowed(baseUrl: string, targetPath: string): Promise<{ allowed: boolean; rawRobots: string }> {
  const robotsUrl = new URL('/robots.txt', baseUrl).toString();
  const res = await fetchWithPolicy(robotsUrl);
  if (!res.ok) {
    return { allowed: true, rawRobots: '' };
  }
  const lines = res.text.split(/\r?\n/);
  let inGlobal = false;
  let inBot = false;
  const disallows: string[] = [];

  for (const raw of lines) {
    const line = raw.split('#')[0].trim();
    if (!line) continue;
    const [k, ...rest] = line.split(':');
    const key = k.trim().toLowerCase();
    const val = rest.join(':').trim();
    if (key === 'user-agent') {
      inGlobal = val === '*';
      inBot = val.toLowerCase().includes('agentstock');
    } else if ((inGlobal || inBot) && key === 'disallow' && val) {
      disallows.push(val);
    }
  }

  const blocked = disallows.some((rule) => rule === '/' || (rule !== '' && targetPath.startsWith(rule)));
  return { allowed: !blocked, rawRobots: res.text };
}

function deriveBrandMeta(baseUrl: string) {
  const u = new URL(baseUrl);
  const host = u.hostname.replace(/^www\./, '');
  const slug = slugify(host.split('.')[0] || 'brand');
  const name = slug.charAt(0).toUpperCase() + slug.slice(1);
  return { origin: u.origin, host, slug, name };
}

// Adapter 1: Shopify /products.json
async function tryShopifyAdapter(baseUrl: string, cacheDir: string): Promise<NormalizedCatalog | null> {
  const meta = deriveBrandMeta(baseUrl);
  const robots = await checkRobotsAllowed(meta.origin, '/products.json');
  if (robots.rawRobots) {
    await fs.writeFile(path.join(cacheDir, 'robots.txt'), robots.rawRobots, 'utf8');
  }
  if (!robots.allowed) {
    console.log(`[ingest] robots.txt disallows /products.json on ${meta.origin}`);
    return null;
  }

  const allRawProducts: any[] = [];
  for (let page = 1; page <= 2; page++) {
    const url = `${meta.origin}/products.json?limit=50&page=${page}`;
    console.log(`[ingest] Trying Shopify adapter: ${url}`);
    const res = await fetchWithPolicy(url);
    if (!res.ok) break;
    try {
      const parsed = JSON.parse(res.text);
      if (Array.isArray(parsed?.products) && parsed.products.length > 0) {
        await fs.writeFile(path.join(cacheDir, `shopify-products-page-${page}.json`), JSON.stringify(parsed, null, 2), 'utf8');
        allRawProducts.push(...parsed.products);
        if (parsed.products.length < 50) break;
      } else {
        break;
      }
    } catch {
      break;
    }
    await sleep(POLITE_DELAY_MS);
  }

  if (allRawProducts.length === 0) return null;

  const isIndia = meta.host.endsWith('.in') || meta.slug === 'blackberrys';
  const currency = isIndia ? 'INR' : 'USD';
  const categoryMap = new Map<string, { name: string; slug: string; description: string }>();
  const products: NormalizedProduct[] = [];

  for (const p of allRawProducts.slice(0, 40)) {
    const catName = (p.product_type || 'Apparel & Essentials').trim() || 'Apparel & Essentials';
    const catSlug = slugify(catName);
    if (!categoryMap.has(catSlug)) {
      categoryMap.set(catSlug, { name: catName, slug: catSlug, description: `${catName} collection from ${meta.name}` });
    }

    const rawVariants: any[] = Array.isArray(p.variants) && p.variants.length > 0 ? p.variants : [{ title: 'Default', price: '2499.00', sku: '' }];
    const variants: NormalizedVariant[] = rawVariants.slice(0, 4).map((v, idx) => {
      const baseCode = slugify(p.handle || p.title || 'ITEM').toUpperCase().replace(/-/g, '').slice(0, 6);
      const fallbackSku = `${meta.slug.slice(0, 2).toUpperCase()}-${baseCode}-${String(idx + 1).padStart(2, '0')}`;
      const sku = (v.sku && String(v.sku).trim()) ? String(v.sku).trim().replace(/\s+/g, '-') : fallbackSku;
      const opt1 = v.option1 && v.option1 !== 'Default Title' ? String(v.option1) : 'Standard';
      const opt2 = v.option2 ? String(v.option2) : (Array.isArray(p.tags) && p.tags[0] ? String(p.tags[0]) : 'Core');
      const rawPrice = Number.parseFloat(String(v.price || '0')) || 49;
      const price = currency === 'INR' && rawPrice < 200 ? Math.round(rawPrice * 85) : rawPrice;
      const rawCompare = v.compare_at_price ? Number.parseFloat(String(v.compare_at_price)) : null;
      const compareAtPrice = rawCompare && rawCompare > price ? rawCompare : null;

      return {
        sku,
        title: v.title && v.title !== 'Default Title' ? v.title : `${opt1} / ${opt2}`,
        size: opt1,
        colour: opt2,
        price,
        compareAtPrice,
        currency,
      };
    });

    const tags = Array.isArray(p.tags)
      ? p.tags.map((t: any) => String(t).trim()).filter(Boolean).slice(0, 8)
      : String(p.tags || '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 8);

    const images = Array.isArray(p.images)
      ? p.images.map((img: any) => img?.src).filter((s: any) => typeof s === 'string').slice(0, 4)
      : [];

    products.push({
      title: String(p.title || 'Untitled Product').trim(),
      handle: slugify(p.handle || p.title || `product-${products.length + 1}`),
      description: stripHtml(p.body_html) || `${p.title} by ${p.vendor || meta.name}.`,
      vendor: String(p.vendor || meta.name).trim(),
      categorySlug: catSlug,
      categoryName: catName,
      tags,
      images,
      status: 'ACTIVE',
      variants,
    });
  }

  return {
    brand: {
      name: meta.name,
      slug: meta.slug,
      url: meta.origin,
      platform: 'shopify',
      currency,
      description: `Real product catalog ingested live from ${meta.origin} via Shopify /products.json; inventory levels & 12-month sales orders are synthetic (seeded RNG).`,
      logoUrl: products[0]?.images[0] || null,
      dataSourceNote: `Real catalog fetched from ${meta.origin}/products.json on ${new Date().toISOString()}; inventory & sales data are clearly labelled synthetic.`,
    },
    categories: Array.from(categoryMap.values()),
    products,
    fetchedAt: new Date().toISOString(),
    adapterUsed: 'shopify-products-json',
  };
}

// Adapter 2: Sitemap + JSON-LD Product schema
async function trySitemapJsonLdAdapter(baseUrl: string, cacheDir: string): Promise<NormalizedCatalog | null> {
  const meta = deriveBrandMeta(baseUrl);
  const sitemapCandidates = [`${meta.origin}/sitemap.xml`, `${meta.origin}/sitemap_products_1.xml`];
  let productUrls: string[] = [];

  for (const smUrl of sitemapCandidates) {
    console.log(`[ingest] Trying Sitemap+JSON-LD adapter: ${smUrl}`);
    const res = await fetchWithPolicy(smUrl);
    if (!res.ok) continue;
    await fs.writeFile(path.join(cacheDir, path.basename(smUrl)), res.text, 'utf8');
    const $ = cheerio.load(res.text, { xmlMode: true });
    const locs = $('url > loc, sitemap > loc')
      .map((_, el) => $(el).text().trim())
      .get();
    const directProducts = locs.filter((u) => /\/products?\//i.test(u) || /\/p\//i.test(u));
    if (directProducts.length > 0) {
      productUrls = directProducts.slice(0, 15);
      break;
    }
    const subProductSitemap = locs.find((u) => /product/i.test(u) && u.endsWith('.xml'));
    if (subProductSitemap) {
      await sleep(POLITE_DELAY_MS);
      const subRes = await fetchWithPolicy(subProductSitemap);
      if (subRes.ok) {
        const $sub = cheerio.load(subRes.text, { xmlMode: true });
        productUrls = $sub('url > loc')
          .map((_, el) => $sub(el).text().trim())
          .get()
          .slice(0, 15);
        if (productUrls.length > 0) break;
      }
    }
  }

  if (productUrls.length === 0) return null;

  const products: NormalizedProduct[] = [];
  const categoryMap = new Map<string, { name: string; slug: string; description: string }>();

  for (const pUrl of productUrls) {
    await sleep(POLITE_DELAY_MS);
    const pageRes = await fetchWithPolicy(pUrl);
    if (!pageRes.ok) continue;
    const $ = cheerio.load(pageRes.text);
    const ldScripts = $('script[type="application/ld+json"]')
      .map((_, el) => $(el).html() || '')
      .get();

    for (const rawLd of ldScripts) {
      try {
        const parsed = JSON.parse(rawLd);
        const items = Array.isArray(parsed) ? parsed : parsed['@graph'] ? parsed['@graph'] : [parsed];
        for (const item of items) {
          if (item?.['@type'] === 'Product' && item.name) {
            const catName = String(item.category || 'Menswear').trim();
            const catSlug = slugify(catName);
            if (!categoryMap.has(catSlug)) {
              categoryMap.set(catSlug, { name: catName, slug: catSlug, description: `${catName} collection` });
            }
            const offers = Array.isArray(item.offers) ? item.offers[0] : item.offers;
            const price = Number.parseFloat(String(offers?.price || '2499')) || 2499;
            const currency = String(offers?.priceCurrency || 'INR');
            const handle = slugify(new URL(pUrl).pathname.split('/').filter(Boolean).pop() || item.name);
            const sku = String(item.sku || `${meta.slug.slice(0, 2).toUpperCase()}-${handle.slice(0, 8).toUpperCase()}`);
            const imgs = Array.isArray(item.image) ? item.image : item.image ? [item.image] : [];

            products.push({
              title: String(item.name).trim(),
              handle,
              description: stripHtml(item.description) || String(item.name),
              vendor: String(item.brand?.name || meta.name),
              categorySlug: catSlug,
              categoryName: catName,
              tags: [catName.toLowerCase()],
              images: imgs.filter((x: any) => typeof x === 'string').slice(0, 3),
              status: 'ACTIVE',
              variants: [
                {
                  sku,
                  title: 'Standard',
                  size: 'M',
                  colour: String(item.color || 'Classic'),
                  price,
                  compareAtPrice: null,
                  currency,
                },
              ],
            });
          }
        }
      } catch {
        // skip invalid JSON-LD block
      }
    }
  }

  if (products.length === 0) return null;

  await fs.writeFile(path.join(cacheDir, 'jsonld-parsed.json'), JSON.stringify(products, null, 2), 'utf8');

  return {
    brand: {
      name: meta.name,
      slug: meta.slug,
      url: meta.origin,
      platform: 'custom-jsonld',
      currency: products[0]?.variants[0]?.currency || 'INR',
      description: `Real catalog parsed from ${meta.origin} sitemap + JSON-LD; inventory & sales are synthetic.`,
      logoUrl: products[0]?.images[0] || null,
      dataSourceNote: `Real catalog fetched via Sitemap + JSON-LD from ${meta.origin}; inventory & sales are synthetic.`,
    },
    categories: Array.from(categoryMap.values()),
    products,
    fetchedAt: new Date().toISOString(),
    adapterUsed: 'sitemap-jsonld',
  };
}

// Adapter 3: Generic Cheerio HTML fallback
async function tryCheerioHtmlAdapter(baseUrl: string, cacheDir: string): Promise<NormalizedCatalog | null> {
  const meta = deriveBrandMeta(baseUrl);
  console.log(`[ingest] Trying Cheerio HTML fallback: ${meta.origin}`);
  const res = await fetchWithPolicy(meta.origin);
  if (!res.ok) return null;

  await fs.writeFile(path.join(cacheDir, 'homepage.html'), res.text, 'utf8');
  const $ = cheerio.load(res.text);
  const links = new Set<string>();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (href && /\/products?\//i.test(href)) {
      try {
        links.add(new URL(href, meta.origin).toString());
      } catch {
        // ignore invalid url
      }
    }
  });

  if (links.size === 0) return null;
  const products: NormalizedProduct[] = [];
  for (const link of Array.from(links).slice(0, 10)) {
    await sleep(POLITE_DELAY_MS);
    const pRes = await fetchWithPolicy(link);
    if (!pRes.ok) continue;
    const $p = cheerio.load(pRes.text);
    const title = $p('meta[property="og:title"]').attr('content') || $p('h1').first().text().trim();
    if (!title) continue;
    const desc = $p('meta[property="og:description"]').attr('content') || $p('meta[name="description"]').attr('content') || title;
    const image = $p('meta[property="og:image"]').attr('content');
    const handle = slugify(new URL(link).pathname.split('/').filter(Boolean).pop() || title);
    products.push({
      title: title.trim(),
      handle,
      description: desc.trim(),
      vendor: meta.name,
      categorySlug: 'featured',
      categoryName: 'Featured',
      tags: ['featured'],
      images: image ? [image] : [],
      status: 'ACTIVE',
      variants: [
        {
          sku: `${meta.slug.slice(0, 2).toUpperCase()}-${handle.slice(0, 8).toUpperCase()}-01`,
          title: 'Standard',
          size: 'Standard',
          colour: 'Default',
          price: 1999,
          compareAtPrice: null,
          currency: 'INR',
        },
      ],
    });
  }

  if (products.length === 0) return null;
  return {
    brand: {
      name: meta.name,
      slug: meta.slug,
      url: meta.origin,
      platform: 'html-cheerio',
      currency: 'INR',
      description: `Catalog parsed via Cheerio HTML fallback from ${meta.origin}; inventory & sales are synthetic.`,
      logoUrl: products[0]?.images[0] || null,
      dataSourceNote: `Real catalog fetched via Cheerio HTML from ${meta.origin}; inventory & sales are synthetic.`,
    },
    categories: [{ name: 'Featured', slug: 'featured', description: 'Featured products' }],
    products,
    fetchedAt: new Date().toISOString(),
    adapterUsed: 'cheerio-html',
  };
}

export async function ingestBrandCatalog(primaryUrl: string, fallbackUrl = 'https://www.allbirds.com'): Promise<NormalizedCatalog> {
  await fs.mkdir(RAW_DIR, { recursive: true });
  const candidates = [primaryUrl, fallbackUrl, 'https://www.gymshark.com'].filter(Boolean);

  for (const url of candidates) {
    const meta = deriveBrandMeta(url);
    const cacheDir = path.join(RAW_DIR, meta.slug);
    await fs.mkdir(cacheDir, { recursive: true });

    const cachedNormalized = path.join(cacheDir, 'normalized.json');
    try {
      const existing = await fs.readFile(cachedNormalized, 'utf8');
      const parsed = JSON.parse(existing) as NormalizedCatalog;
      if (parsed.products?.length >= 5) {
        console.log(`[ingest] Loaded cached catalog for ${meta.slug} (${parsed.products.length} products)`);
        return parsed;
      }
    } catch {
      // No cache yet, proceed with live fetch
    }

    const fromShopify = await tryShopifyAdapter(url, cacheDir);
    if (fromShopify && fromShopify.products.length >= 5) {
      await fs.writeFile(cachedNormalized, JSON.stringify(fromShopify, null, 2), 'utf8');
      await fs.writeFile(path.join(RAW_DIR, 'active-catalog.json'), JSON.stringify(fromShopify, null, 2), 'utf8');
      return fromShopify;
    }

    const fromJsonLd = await trySitemapJsonLdAdapter(url, cacheDir);
    if (fromJsonLd && fromJsonLd.products.length >= 5) {
      await fs.writeFile(cachedNormalized, JSON.stringify(fromJsonLd, null, 2), 'utf8');
      await fs.writeFile(path.join(RAW_DIR, 'active-catalog.json'), JSON.stringify(fromJsonLd, null, 2), 'utf8');
      return fromJsonLd;
    }

    const fromHtml = await tryCheerioHtmlAdapter(url, cacheDir);
    if (fromHtml && fromHtml.products.length >= 5) {
      await fs.writeFile(cachedNormalized, JSON.stringify(fromHtml, null, 2), 'utf8');
      await fs.writeFile(path.join(RAW_DIR, 'active-catalog.json'), JSON.stringify(fromHtml, null, 2), 'utf8');
      return fromHtml;
    }
  }

  throw new Error(`Unable to ingest catalog from any candidate URL (${candidates.join(', ')})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const targetUrl = process.argv[2] || process.env.BRAND_URL || 'https://blackberrys.com';
  const fallback = process.env.BRAND_FALLBACK_URL || 'https://www.allbirds.com';
  ingestBrandCatalog(targetUrl, fallback)
    .then((catalog) => {
      console.log(`✅ Ingested ${catalog.products.length} products from ${catalog.brand.name} (${catalog.brand.url}) via ${catalog.adapterUsed}`);
    })
    .catch((err) => {
      console.error('❌ Ingestion failed:', err);
      process.exit(1);
    });
}
