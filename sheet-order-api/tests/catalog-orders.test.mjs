import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSQLiteTestDatabase } from './sqlite-d1-adapter.mjs';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(apiRoot, 'node_modules/wrangler/package.json'));
const esbuild = require('esbuild');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lopokao-catalog-orders-test-'));
const entry = path.join(tempDir, 'entry.ts');
const bundle = path.join(tempDir, 'bundle.mjs');
fs.writeFileSync(
  entry,
  `export { default as catalogApp } from ${JSON.stringify(path.join(apiRoot, 'src/catalogWorker.ts'))};\n`
  + `export { CatalogOrderService } from ${JSON.stringify(path.join(apiRoot, 'src/services/CatalogOrderService.ts'))};\n`,
);
await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  outfile: bundle,
  nodePaths: [path.join(apiRoot, 'node_modules')],
});
const { catalogApp, CatalogOrderService } = await import(pathToFileURL(bundle).href);

test.after(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

const SECRET = 'd'.repeat(64);

async function signPost(routePath, bodyObj) {
  const body = JSON.stringify(bodyObj);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomUUID().replace(/-/g, '');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bodyHash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))).toString('hex');
  const signature = Buffer.from(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(['POST', routePath, timestamp, nonce, bodyHash].join('\n'))),
  ).toString('hex');
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Service-Time': timestamp,
      'X-Service-Nonce': nonce,
      'X-Service-Signature': signature,
    },
    body,
  };
}

async function createSeededDb(productCount = 2) {
  const db = createSQLiteTestDatabase();
  await db.prepare('PRAGMA foreign_keys = ON').run();
  for (const file of ['0001_catalog.sql', '0002_order_operations.sql', '0003_orders_customers.sql']) {
    const raw = fs.readFileSync(path.join(apiRoot, 'migrations', file), 'utf8');
    for (const sql of raw.split(/;\s*(?=CREATE |$)/).filter((s) => s.trim())) {
      await db.prepare(sql).run();
    }
  }
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const end = new Date(Date.parse(today) + 10 * 86400000).toISOString().slice(0, 10);
  const products = [];
  for (let i = 1; i <= productCount; i++) {
    products.push({
      id: `p${i}`,
      name: `商品${i}`,
      price: i === 1 ? 150 : 200,
      stock_quantity: i === 1 ? 2 : 10,
      stock_status: 'available',
      is_active: true,
    });
  }
  const payload = {
    products,
    delivery: {
      delivery_period: { start_date: today, end_date: end },
      delivery_rules: {
        home_delivery: { exclude_sunday: false, advance_days: 0 },
        store_pickup: { exclude_sunday: false, advance_days: 0 },
      },
    },
  };
  await db.prepare('INSERT INTO catalog_state(id,revision,payload,updated_at,write_ready) VALUES(1,1,?,?,1)')
    .bind(JSON.stringify(payload), new Date().toISOString()).run();
  return { db, today, end };
}

function makeOrderPayload(today, overrides = {}) {
  return {
    id: crypto.randomUUID(),
    fingerprint: 'a'.repeat(64),
    source: 'web',
    catalog_revision: 1,
    products: { p1: 1 },
    preferred_date: today,
    preferred_time: '上午',
    delivery_method: '宅配到府',
    delivery_address: '台中市西區測試路1號',
    store_id: '',
    store_name: '',
    store_address: '',
    customer_name: '王小明',
    phone: '0912-345-678',
    contact_method: 'Line',
    social_account: '@ming',
    payment_method: '貨到付款',
    payment_status: '未收費',
    customer_note: '請電聯',
    shipping_cents: 10000,
    total_cents: 25000,
    ...overrides,
  };
}

test('POST /service/orders requires HMAC, atomically deducts stock, upserts customer preserving tags, generates daily seq & N6 mutation result, and is idempotent', async () => {
  const { db, today } = await createSeededDb();
  const env = { CATALOG_DB: db, SERVICE_HMAC_SECRET: SECRET };
  try {
    // Unsigned request rejected with 401
    const unauth = await catalogApp.request('https://catalog.invalid/service/orders', { method: 'POST', body: '{}' }, env);
    assert.equal(unauth.status, 401);

    // Pre-seed customer with tags & internal_note to verify upsert preserves them
    await db.prepare(
      `INSERT INTO customers(id,revision,normalized_phone,display_phone,latest_name,contact_method,social_account,line_user_id,tags,internal_note,created_at,updated_at)
       VALUES(?,1,'+886912345678','0912345678','舊名字','電話','@old',NULL,'["VIP"]','不要香菜','2026-12-01T00:00:00.000Z','2026-12-01T00:00:00.000Z')`,
    ).bind(crypto.randomUUID()).run();

    const payload = makeOrderPayload(today, {
      delivery_method: '7-11門市',
      delivery_address: '7-11 西螺門市',
      store_id: '123456',
      store_name: '西螺門市',
      store_address: '雲林縣西螺鎮',
      contact_method: '', // blank incoming must NOT erase existing '電話'
      line_user_id: 'U' + 'a'.repeat(32),
    });

    const res = await catalogApp.request('https://catalog.invalid/service/orders', await signPost('/service/orders', payload), env);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.reused, false);
    assert.equal(body.data.order_id, payload.id);
    assert.match(body.data.order_number, /^ORD-\d{6}-0001$/);
    assert.equal(body.data.total_cents, 25000);

    // Verify stock deducted, revision bumped, customer preserved tags/internal_note/contact_method, store_id suffixed
    const cat = await db.prepare('SELECT revision,payload FROM catalog_state WHERE id=1').first();
    assert.equal(cat.revision, 2);
    assert.equal(JSON.parse(cat.payload).products[0].stock_quantity, 1);

    const cust = await db.prepare("SELECT revision,latest_name,contact_method,tags,internal_note,line_user_id FROM customers WHERE normalized_phone='+886912345678'").first();
    assert.equal(cust.revision, 2);
    assert.equal(cust.latest_name, '王小明');
    assert.equal(cust.contact_method, '電話');
    assert.equal(cust.tags, '["VIP"]');
    assert.equal(cust.internal_note, '不要香菜');
    assert.equal(cust.line_user_id, 'U' + 'a'.repeat(32));

    const ord = await db.prepare('SELECT delivery_address,items_summary FROM orders WHERE id=?').bind(payload.id).first();
    assert.equal(ord.delivery_address, '7-11 西螺門市 123456');
    assert.equal(ord.items_summary, '商品1 x 1');

    // Verify N6 order_mutations.result_json holds order_number and zero PII, and sheet_sync_state bumped
    const mut = await db.prepare('SELECT result_json FROM order_mutations WHERE operation_id=?').bind(payload.id).first();
    assert.equal(JSON.parse(mut.result_json).order_number, body.data.order_number);
    assert.equal(mut.result_json.includes('王小明'), false);
    const sync = await db.prepare('SELECT desired_version FROM sheet_sync_state WHERE id=1').first();
    assert.equal(sync.desired_version, 1);

    // Idempotency FIRST: even after catalog revision changed AND write_ready=0, exact retry returns 200 reused!
    await db.prepare('UPDATE catalog_state SET write_ready=0 WHERE id=1').run();
    const retry = await catalogApp.request('https://catalog.invalid/service/orders', await signPost('/service/orders', payload), env);
    assert.equal(retry.status, 200);
    const retryBody = await retry.json();
    assert.equal(retryBody.data.reused, true);
    assert.equal(retryBody.data.order_number, body.data.order_number);

    // Same UUID with DIFFERENT fingerprint returns 409 ORDER_ID_CONFLICT
    const conflict = await catalogApp.request(
      'https://catalog.invalid/service/orders',
      await signPost('/service/orders', { ...payload, fingerprint: 'b'.repeat(64) }),
      env,
    );
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).code, 'ORDER_ID_CONFLICT');
  } finally {
    db.close();
  }
});

test('N10 error split: write_ready=0 and transient DB errors return 503 (never ORDER_REJECTED_NOT_COMMITTED); business rejections and concurrency race return 409 ORDER_REJECTED_NOT_COMMITTED', async () => {
  const { db, today } = await createSeededDb();
  const env = { CATALOG_DB: db, SERVICE_HMAC_SECRET: SECRET };
  try {
    // 1. write_ready=0 -> 503 SERVICE_NOT_WRITE_READY
    await db.prepare('UPDATE catalog_state SET write_ready=0 WHERE id=1').run();
    const paused = await catalogApp.request('https://catalog.invalid/service/orders', await signPost('/service/orders', makeOrderPayload(today)), env);
    assert.equal(paused.status, 503);
    assert.equal((await paused.json()).code, 'SERVICE_NOT_WRITE_READY');

    // Re-enable write_ready
    await db.prepare('UPDATE catalog_state SET write_ready=1 WHERE id=1').run();

    // 2. Stale revision -> 409 ORDER_REJECTED_NOT_COMMITTED
    const stale = await catalogApp.request(
      'https://catalog.invalid/service/orders',
      await signPost('/service/orders', makeOrderPayload(today, { catalog_revision: 99 })),
      env,
    );
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, 'ORDER_REJECTED_NOT_COMMITTED');

    // 3. Wrong price/shipping -> 409 ORDER_REJECTED_NOT_COMMITTED
    const badTotal = await catalogApp.request(
      'https://catalog.invalid/service/orders',
      await signPost('/service/orders', makeOrderPayload(today, { total_cents: 99900 })),
      env,
    );
    assert.equal(badTotal.status, 409);
    assert.equal((await badTotal.json()).code, 'ORDER_REJECTED_NOT_COMMITTED');

    // 4. Unauthorized manual_actor -> 403
    const badActor = await catalogApp.request(
      'https://catalog.invalid/service/orders',
      await signPost('/service/orders', makeOrderPayload(today, { source: 'manual', manual_actor: 'hacker@example.com' })),
      env,
    );
    assert.equal(badActor.status, 403);
    assert.equal((await badActor.json()).code, 'UNAUTHORIZED_MANUAL_ACTOR');

    // 5. Concurrent last-stock race: p1 has stock 2; two concurrent orders each buying 2 -> exactly 1 succeeds, loser gets 409 ORDER_REJECTED_NOT_COMMITTED
    const orderA = makeOrderPayload(today, { products: { p1: 2 }, shipping_cents: 10000, total_cents: 40000 });
    const orderB = makeOrderPayload(today, { products: { p1: 2 }, shipping_cents: 10000, total_cents: 40000 });
    const svc = new CatalogOrderService(db);
    const race = await Promise.allSettled([svc.createOrder(orderA), svc.createOrder(orderB)]);
    assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
    const loser = race.find((r) => r.status === 'rejected').reason;
    assert.equal(loser.status, 409);
    assert.equal(loser.code, 'ORDER_REJECTED_NOT_COMMITTED');
    assert.equal((await db.prepare('SELECT COUNT(*) AS c FROM orders').first()).c, 1);

    // 6. Transient batch failure (e.g. D1 overload/timeout) -> 503 ORDER_SERVICE_TEMPORARILY_UNAVAILABLE, NEVER ORDER_REJECTED_NOT_COMMITTED
    const flakyDb = {
      prepare: (sql) => db.prepare(sql),
      batch: async () => { throw new Error('D1_OVERLOADED: transient network timeout'); },
    };
    await assert.rejects(
      () => new CatalogOrderService(flakyDb).createOrder(makeOrderPayload(today, { catalog_revision: 2, products: { p2: 1 }, shipping_cents: 10000, total_cents: 30000 })),
      (err) => err.status === 503 && err.code === 'ORDER_SERVICE_TEMPORARILY_UNAVAILABLE',
    );
  } finally {
    db.close();
  }
});

test('50-item order inserts cleanly via json_each without hitting D1 100-parameter limit', async () => {
  const { db, today } = await createSeededDb(50);
  try {
    const products = {};
    let subtotalCents = 0;
    for (let i = 1; i <= 50; i++) {
      products[`p${i}`] = 1;
      subtotalCents += (i === 1 ? 15000 : 20000);
    }
    const svc = new CatalogOrderService(db);
    const result = await svc.createOrder(makeOrderPayload(today, {
      products,
      shipping_cents: 0, // >= 35000 free shipping
      total_cents: subtotalCents,
    }));
    assert.equal(result.reused, false);
    const itemCount = (await db.prepare('SELECT COUNT(*) AS c FROM order_items WHERE order_id=?').bind(result.order_id).first()).c;
    assert.equal(itemCount, 50);
  } finally {
    db.close();
  }
});

test('lookup, progress, status-batch, and sms-context support Taiwan landlines, 90-day archive window, and exclude legacy_import', async () => {
  const { db, today } = await createSeededDb();
  const env = { CATALOG_DB: db, SERVICE_HMAC_SECRET: SECRET };
  try {
    const svc = new CatalogOrderService(db);
    // Create active landline order
    const activeLandline = await svc.createOrder(makeOrderPayload(today, {
      customer_name: '林市話',
      phone: '02-2345-6789',
      products: { p2: 2 },
      shipping_cents: 0,
      total_cents: 40000,
    }));

    // Seed: (a) archived within 90 days, (b) archived > 90 days ago, (c) legacy_import
    const now = new Date('2026-12-29T04:00:00.000Z');
    const recentArchId = crypto.randomUUID();
    const oldArchId = crypto.randomUUID();
    const legacyId = crypto.randomUUID();
    const custId = (await db.prepare("SELECT id FROM customers WHERE normalized_phone='+886223456789'").first()).id;

    const insertExtra = `INSERT INTO orders(
      id,order_number,legacy_order_number,revision,customer_id,parent_order_id,order_type,source,inventory_authority,
      lifecycle_state,archived_at,archived_by,status,payment_method,payment_status,amount_state,
      subtotal_cents,shipping_cents,adjustment_cents,total_cents,due_date,legacy_due_date_raw,
      delivery_method,delivery_address,delivery_time,store_id,store_name,store_address,
      customer_name,customer_phone,normalized_phone,contact_method,social_account,customer_note,admin_note,
      items_summary,legacy_unparsed,has_shipped,stock_restored,request_fingerprint,legacy_import_key,legacy_raw_json,
      created_at_precision,created_at,updated_at
    ) VALUES(?,?,?,1,?,NULL,?,?,'none','archived',?,'admin',?,'銀行轉帳','已收費','exact',20000,0,0,20000,?,'','宅配到府','地址','','','','','林市話','02-2345-6789','+886223456789','','','','','商品2 x 1',0,1,0,NULL,?,NULL,'ms',?,?)`;

    await db.batch([
      db.prepare(insertExtra).bind(recentArchId, 'ORD-261101-0001', '', custId, 'normal', 'web', '2026-11-15T00:00:00.000Z', '已出貨', '2026-11-14', null, '2026-11-10T00:00:00.000Z', '2026-11-15T00:00:00.000Z'),
      db.prepare(insertExtra).bind(oldArchId, 'ORD-260801-0001', '', custId, 'normal', 'web', '2026-08-15T00:00:00.000Z', '已出貨', '2026-08-14', null, '2026-08-10T00:00:00.000Z', '2026-08-15T00:00:00.000Z'),
      db.prepare(insertExtra).bind(legacyId, 'LEG-C-1', '', custId, 'legacy_import', 'legacy_import', '2026-12-20T00:00:00.000Z', '已出貨', '2026-12-19', 'snap:customers:1', '2026-12-18T00:00:00.000Z', '2026-12-20T00:00:00.000Z'),
    ]);

    // 1. lookupOrder via route with formatted landline matches active & recent archived, rejects wrong phone, expired archive, and legacy_import
    const lookupRes = await catalogApp.request(
      'https://catalog.invalid/service/orders/lookup',
      await signPost('/service/orders/lookup', { order_id: activeLandline.order_id, phone: '(02) 2345-6789' }),
      env,
    );
    assert.equal(lookupRes.status, 200);
    const lookupData = (await lookupRes.json()).data;
    assert.equal(lookupData.order_number, activeLandline.order_number);
    assert.equal(lookupData['總金額'], '400');
    assert.equal(lookupData['訂購商品'], '商品2 x 2');
    assert.equal('customer_name' in lookupData, false);
    assert.equal('delivery_address' in lookupData, false);

    assert.notEqual(await svc.lookupOrder({ order_id: recentArchId, phone: '+886223456789' }, now), null);
    assert.equal(await svc.lookupOrder({ order_id: oldArchId, phone: '0223456789' }, now), null);
    assert.equal(await svc.lookupOrder({ order_id: legacyId, phone: '0223456789' }, now), null);
    assert.equal(await svc.lookupOrder({ order_id: activeLandline.order_id, phone: '0912345678' }, now), null);

    // 2. lookupProgress counts active + recentArch, excludes oldArch & legacy_import, leaks no IDs/PII
    const prog = await svc.lookupProgress({ name: '林市話', phone: '02-2345-6789' }, now);
    assert.deepEqual(prog.counts, {
      [today]: { 訂單確認中: 1 },
      '2026-11-14': { 已出貨: 1 },
    });

    // 3. status-batch returns authoritative status for all existing UUIDs (including legacy_import & archived) and missing flag
    const missingId = crypto.randomUUID();
    const batchRes = await catalogApp.request(
      'https://catalog.invalid/service/orders/status-batch',
      await signPost('/service/orders/status-batch', { ids: [activeLandline.order_id, legacyId, missingId] }),
      env,
    );
    assert.equal(batchRes.status, 200);
    const batchData = (await batchRes.json()).data;
    assert.equal(batchData[0].exists, true);
    assert.equal(batchData[0].lifecycle_state, 'active');
    assert.equal(batchData[1].exists, true);
    assert.equal(batchData[1].lifecycle_state, 'archived');
    assert.equal(batchData[2].exists, false);

    // 4. sms-context returns authoritative D1 fields for SMS retry, 404 when missing
    const smsRes = await catalogApp.request(
      'https://catalog.invalid/service/orders/sms-context',
      await signPost('/service/orders/sms-context', { id: activeLandline.order_id }),
      env,
    );
    assert.equal(smsRes.status, 200);
    const smsData = (await smsRes.json()).data;
    assert.equal(smsData.customer_name, '林市話');
    assert.equal(smsData.phone, '02-2345-6789');
    assert.equal(smsData.total_amount, '400');
    assert.equal(smsData.order_items, '商品2 x 2');

    const smsMissing = await catalogApp.request(
      'https://catalog.invalid/service/orders/sms-context',
      await signPost('/service/orders/sms-context', { id: missingId }),
      env,
    );
    assert.equal(smsMissing.status, 404);
    assert.equal((await smsMissing.json()).code, 'ORDER_NOT_FOUND');

    // 5. P2-9: concurrent commit between initial findExistingOrder and readCatalogSnapshot returns reused=true (never ORDER_REJECTED_NOT_COMMITTED)
    const racedId = crypto.randomUUID();
    const racedPayload = makeOrderPayload(today, { id: racedId, fingerprint: 'f'.repeat(64), catalog_revision: 1 });
    const origFind = svc.findExistingOrder.bind(svc);
    let racedOnce = false;
    svc.findExistingOrder = async (orderId) => {
      if (orderId === racedId && !racedOnce) {
        racedOnce = true;
        // Simulate first request committing while retry passed initial check
        const winner = await new CatalogOrderService(db).createOrder({ ...racedPayload, catalog_revision: (await db.prepare('SELECT revision FROM catalog_state WHERE id=1').first()).revision });
        assert.equal(winner.reused, false);
        return null;
      }
      return origFind(orderId);
    };
    const racedRetry = await svc.createOrder(racedPayload);
    assert.equal(racedRetry.reused, true, 'P2-9: retry seeing stale revision after concurrent commit must return reused=true');
    assert.equal(racedRetry.order_id, racedId);
  } finally {
    db.close();
  }
});
