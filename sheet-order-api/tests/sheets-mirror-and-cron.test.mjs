import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSQLiteTestDatabase } from './sqlite-d1-adapter.mjs';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(apiRoot, 'node_modules', 'wrangler', 'package.json'));
const esbuild = require('esbuild');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lopokao-sheets-mirror-'));
const entryFile = path.join(tempDir, 'entry.ts');
const bundleFile = path.join(tempDir, 'bundle.mjs');

fs.writeFileSync(
  entryFile,
  `export { default as app } from ${JSON.stringify(path.join(apiRoot, 'src/index.ts'))};
export { SheetsMirrorService } from ${JSON.stringify(path.join(apiRoot, 'src/services/SheetsMirrorService.ts'))};
export { GoogleSheetsMirrorClient, SheetsMirrorTransportError, resolveMirrorSheetName } from ${JSON.stringify(path.join(apiRoot, 'src/services/SheetsMirrorClient.ts'))};
export { runScheduledJobs, DEFAULT_WEEKLY_BACKUP_CRON } from ${JSON.stringify(path.join(apiRoot, 'src/endpoints/sheetsMirrorRoutes.ts'))};
export { CatalogOrderService } from ${JSON.stringify(path.join(apiRoot, 'src/services/CatalogOrderService.ts'))};
export { CatalogService } from ${JSON.stringify(path.join(apiRoot, 'src/services/CatalogService.ts'))};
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

const {
  app,
  SheetsMirrorService,
  GoogleSheetsMirrorClient,
  SheetsMirrorTransportError,
  resolveMirrorSheetName,
  runScheduledJobs,
  DEFAULT_WEEKLY_BACKUP_CRON,
  CatalogOrderService,
  CatalogService,
} = await import(pathToFileURL(bundleFile).href);

const team = 'mirror-test.cloudflareaccess.com';
const audience = 'mirror-test-aud';
const origin = 'https://dashboard.mirror-test.example.invalid';
const jwksUrl = `https://${team}/cdn-cgi/access/certs`;
const keyPair = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify'],
);
const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
jwk.kid = 'mirror-kid';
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
  throw new Error(`Unexpected fetch in isolated mirror test: ${url}`);
};

const tokens = {
  readonly: await makeJwt('readonly@example.invalid'),
  writer: await makeJwt('writer@example.invalid'),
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
  return { db, today };
}

function createMemoryR2() {
  const objects = new Map();
  return {
    objects,
    async put(key, value) {
      objects.set(key, typeof value === 'string' ? value : new TextDecoder().decode(value));
    },
    async get(key) {
      const val = objects.get(key);
      if (val === undefined) return null;
      return { text: async () => val, arrayBuffer: async () => new TextEncoder().encode(val).buffer };
    },
    async delete(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) objects.delete(k);
    },
  };
}

test.after(() => {
  globalThis.fetch = originalFetch;
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('cold bootstrap INSERT OR IGNORE, updateCells types, formula/phone safety & appendDimension', async () => {
  const { db, today } = await createSeededDb();
  try {
    // Seed active order directly (without touching sheet_sync_state to test N7 INSERT OR IGNORE bootstrap)
    const activeId = crypto.randomUUID();
    const archivedId = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.prepare(
      `INSERT INTO orders(id, order_number, order_type, source, inventory_authority, lifecycle_state, status,
        payment_method, payment_status, amount_state, subtotal_cents, shipping_cents, adjustment_cents, total_cents,
        due_date, delivery_method, delivery_address, store_id, customer_name, customer_phone, normalized_phone,
        customer_note, admin_note, items_summary, created_at_precision, created_at, updated_at)
       VALUES(?, 'ORD-261229-0001', 'normal', 'web', 'd1_items', 'active', '訂單確認中',
        '貨到付款', '未收費', 'exact', 30000, 10000, 0, 40000,
        ?, '7-11門市', '仁愛門市', '123456', '=HYPERLINK("http://evil")', '''0912345678', '+886912345678',
        '=1+1', '管理備註', '原味蘿蔔糕 x 2', 'ms', ?, ?)`,
    ).bind(activeId, today, now, now).run();
    await db.prepare(
      `INSERT INTO orders(id, order_number, order_type, source, inventory_authority, lifecycle_state, archived_at, archived_by,
        status, amount_state, customer_name, customer_phone, items_summary, created_at_precision, created_at, updated_at)
       VALUES(?, 'LEG-C-1', 'legacy_import', 'legacy_import', 'none', 'archived', ?, 'import',
        '已出貨', 'unknown', '封存客', '0900000000', '原味蘿蔔糕 x 1', 'date_only', ?, ?)`,
    ).bind(archivedId, now, now, now).run();

    // Test real GoogleSheetsMirrorClient batchUpdate payload via mocked requestJson
    const client = new GoogleSheetsMirrorClient('{"client_email":"a@b","private_key":"k"}', 'sheet-123');
    const apiCalls = [];
    client.requestJson = async (p, method, body) => {
      apiCalls.push({ path: p, method, body });
      if (method === 'GET') {
        return { sheets: [{ properties: { sheetId: 42, title: '當期訂單', gridProperties: { rowCount: 1000, columnCount: 18 } } }] };
      }
      return {};
    };

    const svc = new SheetsMirrorService(db, client, '當期訂單');
    const res = await svc.sync({ manual: false });
    assert.equal(res.status, 'synced');
    assert.equal(res.row_count, 1, 'Archived order is excluded from mirror');
    assert.equal(res.target_row_count, 2000);
    assert.equal(res.forced_full_sync, true);

    assert.equal(apiCalls.length, 2);
    const batchBody = apiCalls[1].body;
    assert.equal(batchBody.requests.length, 2, 'Prepends appendDimension when currentRowCount < 2000');
    assert.deepEqual(batchBody.requests[0].appendDimension, { sheetId: 42, dimension: 'ROWS', length: 1000 });

    const updateCells = batchBody.requests[1].updateCells;
    assert.equal(updateCells.fields, 'userEnteredValue');
    assert.deepEqual(updateCells.range, {
      sheetId: 42,
      startRowIndex: 0,
      endRowIndex: 2000,
      startColumnIndex: 0,
      endColumnIndex: 18,
    });
    assert.equal(updateCells.rows.length, 2, 'Header + 1 active order; rows 2..1999 cleared atomically by updateCells');

    const dataRow = updateCells.rows[1].values;
    assert.deepEqual(dataRow[1].userEnteredValue, { stringValue: '=HYPERLINK("http://evil")' }, 'Formula text stays stringValue');
    assert.deepEqual(dataRow[2].userEnteredValue, { stringValue: '0912345678' }, 'Phone preserves leading zero via stringValue');
    assert.deepEqual(dataRow[4].userEnteredValue, { stringValue: '仁愛門市 123456' });
    assert.deepEqual(dataRow[9].userEnteredValue, { numberValue: 400 }, 'Amount uses numberValue');
    assert.deepEqual(dataRow[16].userEnteredValue, { stringValue: activeId });

    // Up-to-date within 1 hour -> skipped
    const skipped = await svc.sync({ manual: false });
    assert.equal(skipped.status, 'skipped');
    assert.equal(skipped.reason, 'UP_TO_DATE');
    assert.equal(apiCalls.length, 2);

    // After 1 hour -> forced full sync runs again
    const later = new Date(Date.now() + 61 * 60 * 1000);
    const forced = await svc.sync({ manual: false, now: later });
    assert.equal(forced.status, 'synced');
    assert.equal(forced.forced_full_sync, true);
  } finally {
    db.close();
  }
});

test('lease contention, 429 exponential backoff, manual override of backoff & concurrent desired_version bump', async () => {
  const { db, today } = await createSeededDb();
  try {
    const orderSvc = new CatalogOrderService(db);
    const snap = await new CatalogService(db).snapshot();
    await orderSvc.createOrder({
      id: crypto.randomUUID(),
      fingerprint: 'c'.repeat(64),
      source: 'web',
      catalog_revision: snap.revision,
      products: { radish: 2 },
      preferred_date: today,
      preferred_time: '上午',
      delivery_method: '宅配到府',
      delivery_address: '台北市測試路',
      customer_name: '同步客',
      phone: '0912345678',
      payment_method: '貨到付款',
      shipping_cents: 10000,
      total_cents: 40000,
    });

    const t0 = new Date('2026-12-29T05:00:00.000Z');
    // 1. 429 failure does NOT advance synced_version and sets backoff
    const rateLimitTransport = {
      getSheetGrid: async () => ({ sheetId: 1, rowCount: 2500, columnCount: 18 }),
      overwriteSheet: async () => {
        throw new SheetsMirrorTransportError(429, 'SHEETS_RATE_LIMITED', 'Quota exceeded', 90);
      },
    };
    const svc429 = new SheetsMirrorService(db, rateLimitTransport, '當期訂單');
    const failRes = await svc429.sync({ manual: false, now: t0 });
    assert.equal(failRes.status, 'failed');
    assert.equal(failRes.http_status, 429);
    assert.equal(failRes.synced_version, 0);
    assert.equal(failRes.consecutive_failures, 1);
    assert.equal(failRes.next_retry_at, new Date(t0.getTime() + 90_000).toISOString());

    // Cron during backoff window -> skipped BACKOFF_ACTIVE
    const duringBackoff = await svc429.sync({ manual: false, now: new Date(t0.getTime() + 30_000) });
    assert.equal(duringBackoff.status, 'skipped');
    assert.equal(duringBackoff.reason, 'BACKOFF_ACTIVE');

    // 2. Manual sync bypasses backoff AND during overwriteSheet a concurrent order bumps desired_version (1 -> 2)
    let releaseOverwrite;
    const overwriteEntered = new Promise((resolve) => {
      releaseOverwrite = resolve;
    });
    let finishOverwrite;
    const waitOverwrite = new Promise((resolve) => {
      finishOverwrite = resolve;
    });
    let capturedTargetRowCount = 0;

    // Pretend previous run had 2300 rows on a 2500-row sheet so shrinkage clears trailing rows
    await db.prepare('UPDATE sheet_sync_state SET last_row_count = 2300 WHERE id = 1').run();

    const slowTransport = {
      getSheetGrid: async () => ({ sheetId: 1, rowCount: 2500, columnCount: 18 }),
      overwriteSheet: async (req) => {
        capturedTargetRowCount = req.targetRowCount;
        releaseOverwrite();
        // Concurrent write bumps desired_version while mirror is in flight
        await db.prepare('UPDATE sheet_sync_state SET desired_version = desired_version + 1 WHERE id = 1').run();
        await waitOverwrite;
      },
    };

    const slowSvc = new SheetsMirrorService(db, slowTransport, '當期訂單');
    const t1 = new Date(t0.getTime() + 35_000);
    const inFlight = slowSvc.sync({ manual: true, now: t1 });
    await overwriteEntered;

    // Even a manual sync MUST obey lease exclusivity while another sync holds the lease
    const competing = await slowSvc.sync({ manual: true, now: new Date(t1.getTime() + 1000) });
    assert.equal(competing.status, 'skipped');
    assert.equal(competing.reason, 'LEASE_HELD');

    finishOverwrite();
    const synced1 = await inFlight;
    assert.equal(synced1.status, 'synced');
    assert.equal(synced1.synced_version, 1, 'Only advances to snapshotDesired (1), not concurrent 2');
    assert.equal(capturedTargetRowCount, 2500, 'Clears every existing grid row without relying on last_row_count');

    const statusMid = await slowSvc.getStatus(new Date(t1.getTime() + 2000));
    assert.equal(statusMid.desired_version, 2);
    assert.equal(statusMid.synced_version, 1);
    assert.equal(statusMid.pending, true);
    assert.equal(statusMid.consecutive_failures, 0);

    // Next cron catches up to desired_version 2
    const fastSvc = new SheetsMirrorService(db, {
      getSheetGrid: async () => ({ sheetId: 1, rowCount: 2500, columnCount: 18 }),
      overwriteSheet: async () => {},
    }, '當期訂單');
    const synced2 = await fastSvc.sync({ manual: false, now: new Date(t1.getTime() + 5000) });
    assert.equal(synced2.status, 'synced');
    assert.equal(synced2.synced_version, 2);
  } finally {
    db.close();
  }
});

test('sheet name guard, HTTP mirror endpoints auth & scheduled() Cron dispatch (mirror + weekly R2 backup)', async () => {
  assert.equal(resolveMirrorSheetName({ APP_ENV: 'production' }), '當期訂單');
  assert.throws(() => resolveMirrorSheetName({ APP_ENV: 'production', MIRROR_SHEET_NAME: 'Sheet1' }), /FORBIDDEN_MIRROR_SHEET_NAME|當期訂單/);
  assert.throws(() => resolveMirrorSheetName({ APP_ENV: 'production', MIRROR_SHEET_NAME: '其他分頁' }), /FORBIDDEN_MIRROR_SHEET_NAME|當期訂單/);
  assert.throws(() => resolveMirrorSheetName({ APP_ENV: 'test', MIRROR_SHEET_NAME: 'security_next_mirror' }), /ISOLATED_TEST_SHEET_REQUIRED|隔離/);
  assert.throws(
    () => resolveMirrorSheetName({
      APP_ENV: 'test',
      GOOGLE_SHEET_ID: 'test-sheet',
      TEST_SHEET_ID: 'test-sheet',
      PRODUCTION_SHEET_ID: 'prod-sheet',
      ORDER_SHEET_NAME: 'security_next_orders',
      CUSTOMER_SHEET_NAME: 'security_next_customers',
      MIRROR_SHEET_NAME: 'security_next_orders',
    }),
    /MIRROR_SHEET_NAME_CONFLICT|同名/,
  );
  assert.equal(
    resolveMirrorSheetName({
      APP_ENV: 'test',
      GOOGLE_SHEET_ID: 'test-sheet',
      TEST_SHEET_ID: 'test-sheet',
      PRODUCTION_SHEET_ID: 'prod-sheet',
      ORDER_SHEET_NAME: 'security_next_orders',
      CUSTOMER_SHEET_NAME: 'security_next_customers',
      MIRROR_SHEET_NAME: 'security_next_mirror',
    }),
    'security_next_mirror',
  );

  const { db } = await createSeededDb();
  const r2 = createMemoryR2();
  try {
    const env = {
      APP_ENV: 'production',
      ACCESS_TEAM_DOMAIN: team,
      ACCESS_AUDIENCE: audience,
      ALLOWED_ORIGINS: origin,
      ADMIN_EMAILS: 'readonly@example.invalid,writer@example.invalid',
      ADMIN_WRITE_EMAILS: 'writer@example.invalid',
      ORDERS_D1_ENABLED: '1',
      SHEETS_MIRROR_ENABLED: '1',
      ORDER_BACKUPS: r2,
      ORDER_BACKUPS_BUCKET_NAME: 'lopokao-order-backups-private',
      CATALOG_DB: db,
    };

    // Status readable by readonly admin; never exposes lease_token
    const statusRes = await app.request('https://admin.mirror.internal/api/sheets-mirror/status', {
      headers: { 'Cf-Access-Jwt-Assertion': tokens.readonly, Origin: origin },
    }, env);
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.success, true);
    assert.equal(statusBody.enabled, true);
    assert.equal(Object.hasOwn(statusBody.data, 'lease_token'), false);

    // Manual sync forbidden for readonly admin (403)
    const forbiddenSync = await app.request('https://admin.mirror.internal/api/sheets-mirror/sync', {
      method: 'POST',
      headers: { 'Cf-Access-Jwt-Assertion': tokens.readonly, Origin: origin },
    }, env);
    assert.equal(forbiddenSync.status, 403);

    // Active lease causes manual sync endpoint to return 409 MIRROR_SYNC_IN_PROGRESS
    const futureLease = new Date(Date.now() + 60_000).toISOString();
    await db.prepare('UPDATE sheet_sync_state SET lease_token = ?, lease_until = ? WHERE id = 1').bind('busy-token', futureLease).run();
    const busySync = await app.request('https://admin.mirror.internal/api/sheets-mirror/sync', {
      method: 'POST',
      headers: { 'Cf-Access-Jwt-Assertion': tokens.writer, Origin: origin },
    }, { ...env, GOOGLE_SERVICE_ACCOUNT_KEY: '{"client_email":"x","private_key":"y"}', GOOGLE_SHEET_ID: 'sheet-id' });
    assert.equal(busySync.status, 409);
    assert.equal((await busySync.json()).code, 'MIRROR_SYNC_IN_PROGRESS');
    await db.prepare('UPDATE sheet_sync_state SET lease_token = NULL, lease_until = NULL WHERE id = 1').run();

    // Scheduled 1-min tick runs mirror
    let mirrorCalls = 0;
    const mirrorTick = await runScheduledJobs(
      { cron: '* * * * *' },
      env,
      {
        mirrorTransport: {
          getSheetGrid: async () => ({ sheetId: 7, rowCount: 2000, columnCount: 18 }),
          overwriteSheet: async () => { mirrorCalls++; },
        },
      },
    );
    assert.equal(mirrorTick.mirror.status, 'synced');
    assert.equal(mirrorCalls, 1);
    assert.equal(mirrorTick.backup, undefined);

    // Scheduled weekly tick runs private R2 backup and writes manifest
    const weeklyTick = await runScheduledJobs({ cron: DEFAULT_WEEKLY_BACKUP_CRON }, env);
    assert.equal(weeklyTick.backup.success, true);
    assert.ok([...r2.objects.keys()].some((k) => k.endsWith('/manifest.json')));

    // Worker default export exposes both fetch/request and scheduled
    assert.equal(typeof app.fetch, 'function');
    assert.equal(typeof app.scheduled, 'function');
  } finally {
    db.close();
  }
});
