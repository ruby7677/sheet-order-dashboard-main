import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSQLiteTestDatabase } from './sqlite-d1-adapter.mjs';

export const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(apiRoot, 'node_modules', 'wrangler', 'package.json'));
const esbuild = require('esbuild');

export async function loadD1AdminTestHarness() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lopokao-d1-admin-'));
  const entryFile = path.join(tempDir, 'entry.ts');
  const bundleFile = path.join(tempDir, 'bundle.mjs');
  fs.writeFileSync(
    entryFile,
    `export { default as app } from ${JSON.stringify(path.join(apiRoot, 'src/index.ts'))};
export { CatalogOrderService } from ${JSON.stringify(path.join(apiRoot, 'src/services/CatalogOrderService.ts'))};
export { CatalogService } from ${JSON.stringify(path.join(apiRoot, 'src/services/CatalogService.ts'))};
export { D1DashboardService } from ${JSON.stringify(path.join(apiRoot, 'src/services/D1DashboardService.ts'))};
`,
  );
  esbuild.buildSync({
    entryPoints: [entryFile],
    outfile: bundleFile,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    nodePaths: [path.join(apiRoot, 'node_modules')],
  });

  const { app, CatalogOrderService, CatalogService, D1DashboardService } = await import(pathToFileURL(bundleFile).href);

  const team = 'd1-admin-test.cloudflareaccess.com';
  const audience = 'd1-admin-test-aud';
  const origin = 'https://dashboard.d1-admin.example.invalid';
  const jwksUrl = `https://${team}/cdn-cgi/access/certs`;
  const keyPair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  jwk.kid = 'd1-admin-kid';
  const b64u = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  async function makeJwt(email) {
    const iat = Math.floor(Date.now() / 1000);
    const head = b64u({ alg: 'RS256', kid: jwk.kid });
    const claims = b64u({ sub: `sub-${email}`, email, iss: `https://${team}`, aud: audience, iat, exp: iat + 600 });
    const signingInput = `${head}.${claims}`;
    const sig = Buffer.from(
      await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, new TextEncoder().encode(signingInput)),
    ).toString('base64url');
    return `${signingInput}.${sig}`;
  }

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === jwksUrl) return Response.json({ keys: [jwk] });
    throw new Error(`Unexpected fetch in isolated D1 admin test: ${url}`);
  };

  const tokens = {
    full: await makeJwt('full@example.invalid'),
    readonly: await makeJwt('readonly@example.invalid'),
    writer: await makeJwt('writer@example.invalid'),
    pricing: await makeJwt('pricing@example.invalid'),
    archiver: await makeJwt('archiver@example.invalid'),
  };

  async function createSeededDb() {
    const db = createSQLiteTestDatabase();
    for (const file of ['0001_catalog.sql', '0002_order_operations.sql', '0003_orders_customers.sql']) {
      const sqlText = fs.readFileSync(path.join(apiRoot, 'migrations', file), 'utf8');
      for (const stmt of sqlText.split(/;\s*(?=CREATE |$)/).filter((s) => s.trim())) {
        await db.prepare(stmt).run();
      }
    }
    const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const end = new Date(Date.parse(today) + 30 * 86400 * 1000).toISOString().slice(0, 10);
    const payload = {
      products: [
        { id: 'radish', name: '原味蘿蔔糕', price: 150, stock_quantity: 50, stock_status: 'available', is_active: true },
        { id: 'taro', name: '芋頭粿', price: 200, stock_quantity: 30, stock_status: 'available', is_active: true },
      ],
      delivery: {
        delivery_period: { start_date: today, end_date: end },
        delivery_rules: {
          home_delivery: { exclude_sunday: false, advance_days: 0 },
          store_pickup: { exclude_sunday: false, advance_days: 0 },
        },
      },
    };
    await db.prepare('INSERT INTO catalog_state VALUES(1, 1, ?, ?, 1)').bind(JSON.stringify(payload), new Date().toISOString()).run();
    return { db, today, nextWeek: new Date(Date.parse(today) + 7 * 86400 * 1000).toISOString().slice(0, 10) };
  }

  function makeEnv(db, overrides = {}) {
    return {
      APP_ENV: 'production',
      ACCESS_TEAM_DOMAIN: team,
      ACCESS_AUDIENCE: audience,
      ALLOWED_ORIGINS: origin,
      ADMIN_EMAILS: 'full@example.invalid,readonly@example.invalid,writer@example.invalid,pricing@example.invalid,archiver@example.invalid',
      ADMIN_WRITE_EMAILS: 'full@example.invalid,writer@example.invalid',
      ADMIN_PRICING_EMAILS: 'full@example.invalid,pricing@example.invalid',
      ADMIN_DELETE_EMAILS: 'full@example.invalid,archiver@example.invalid',
      ORDERS_D1_ENABLED: '1',
      ORDER_WRITE_READY: '1',
      CATALOG_DB: db,
      CACHE_KV: { async delete() {}, async get() { return null; }, async put() {} },
      ...overrides,
    };
  }

  function api(env, role, route, { method = 'GET', body } = {}) {
    return app.request(
      `https://admin.d1-test.internal${route}`,
      {
        method,
        headers: {
          'Cf-Access-Jwt-Assertion': tokens[role],
          Origin: origin,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      },
      env,
    );
  }

  async function createNormalOrder(db, overrides = {}) {
    const svc = new CatalogOrderService(db);
    const catalog = await new CatalogService(db).snapshot();
    const id = overrides.id ?? crypto.randomUUID();
    const today = catalog.delivery.delivery_period.start_date;
    const products = overrides.products ?? { radish: 2 };
    const subtotal = Object.entries(products).reduce((sum, [pid, qty]) => {
      const p = catalog.products.find((x) => x.id === pid);
      return sum + Math.round(p.price * 100) * qty;
    }, 0);
    const deliveryMethod = overrides.delivery_method ?? '宅配到府';
    const shippingCents = ['來店自取', '門市取貨'].includes(deliveryMethod) || subtotal >= 35000 ? 0 : 10000;
    return svc.createOrder({
      id,
      fingerprint: (overrides.fpChar ?? 'a').repeat(64),
      source: 'web',
      catalog_revision: catalog.revision,
      products,
      preferred_date: overrides.preferred_date ?? today,
      preferred_time: '上午',
      delivery_method: deliveryMethod,
      delivery_address: overrides.delivery_address ?? '台北市測試路1號',
      store_id: overrides.store_id ?? '',
      store_name: overrides.store_name ?? '',
      store_address: overrides.store_address ?? '',
      customer_name: overrides.customer_name ?? '測試顧客',
      phone: overrides.phone ?? '0912345678',
      contact_method: 'LINE',
      social_account: 'test_line',
      payment_method: overrides.payment_method ?? '貨到付款',
      payment_status: '未收費',
      customer_note: '少油',
      shipping_cents: shippingCents,
      total_cents: subtotal + shippingCents,
    });
  }

  function cleanup() {
    globalThis.fetch = originalFetch;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  return { CatalogService, D1DashboardService, createSeededDb, makeEnv, api, createNormalOrder, cleanup };
}
