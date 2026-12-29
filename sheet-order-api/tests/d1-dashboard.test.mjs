import test from 'node:test';
import assert from 'node:assert/strict';
import { loadD1AdminTestHarness } from './d1-admin-api-harness.mjs';

let h;
test.before(async () => {
  h = await loadD1AdminTestHarness();
});
test.after(() => {
  h?.cleanup();
});

test('D1DashboardService aggregates active orders, Taipei calendar dates, payment statuses, and customers', async () => {
  const { db } = await h.createSeededDb();
  const insert = async (row) => {
    await db
      .prepare(
        `INSERT INTO orders (
          id, order_number, legacy_order_number, revision, customer_id, parent_order_id, order_type, source,
          inventory_authority, lifecycle_state, archived_at, archived_by, status, payment_method, payment_status,
          amount_state, subtotal_cents, shipping_cents, adjustment_cents, total_cents,
          due_date, delivery_method, delivery_address, delivery_time, store_id, store_name, store_address,
          customer_name, customer_phone, normalized_phone, contact_method, social_account,
          customer_note, admin_note, items_summary, created_at_precision, created_at, updated_at
        ) VALUES (?, ?, '', 1, ?, ?, ?, ?, 'd1_items', ?, ?, ?, ?, '銀行轉帳', ?, 'exact', ?, 0, 0, ?, ?, '宅配到府', '測試地址', '', '', '', '', ?, ?, ?, '', '', '', '', '原味蘿蔔糕 x2', ?, ?, ?)`,
      )
      .bind(
        row.id,
        row.order_number,
        row.customer_id,
        row.parent_order_id ?? null,
        row.order_type ?? 'normal',
        row.source ?? 'web',
        row.lifecycle_state ?? 'active',
        row.lifecycle_state === 'archived' ? row.created_at : null,
        row.lifecycle_state === 'archived' ? 'admin@example.invalid' : null,
        row.status,
        row.payment_status,
        row.order_type === 'reship' ? 0 : 30000,
        row.order_type === 'reship' ? 0 : 30000,
        row.due_date,
        row.customer_name ?? '測試客',
        row.customer_phone ?? '0912345678',
        row.normalized_phone ?? '+886912345678',
        row.created_at_precision ?? 'ms',
        row.created_at,
        row.created_at,
      )
      .run();
  };

  for (const [cid, phone, name] of [
    ['aaaaaaaa-0000-4000-8000-000000000001', '+886911111111', '客一'],
    ['aaaaaaaa-0000-4000-8000-000000000002', '+886922222222', '客二'],
    ['aaaaaaaa-0000-4000-8000-000000000003', '+886933333333', '客三'],
  ]) {
    await db
      .prepare(
        `INSERT INTO customers (id, revision, normalized_phone, display_phone, latest_name, created_at, updated_at)
         VALUES (?, 1, ?, ?, ?, '2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00.000Z')`,
      )
      .bind(cid, phone, phone, name)
      .run();
  }

  // Today 2026-12-29 Asia/Taipei (UTC+8): 2 orders
  await insert({
    id: '10000000-0000-4000-8000-000000000001',
    order_number: 'D-001',
    customer_id: 'aaaaaaaa-0000-4000-8000-000000000001',
    status: '訂單確認中',
    payment_status: '未收費',
    due_date: '2026-12-31',
    created_at: '2026-12-29T02:00:00.000Z',
  });
  await insert({
    id: '10000000-0000-4000-8000-000000000002',
    order_number: 'D-002',
    customer_id: 'aaaaaaaa-0000-4000-8000-000000000002',
    status: '已抄單',
    payment_status: '未全款',
    due_date: null,
    created_at: '2026-12-28T16:30:00.000Z', // 2026-12-29 00:30 Taipei
  });
  // Earlier this week (Sunday 2026-12-27 Taipei)
  await insert({
    id: '10000000-0000-4000-8000-000000000003',
    order_number: 'D-003',
    customer_id: 'aaaaaaaa-0000-4000-8000-000000000003',
    status: '已出貨',
    payment_status: '已收費',
    due_date: '2026-12-30',
    created_at: '2026-12-27T05:00:00.000Z',
  });
  // Prior week (cancelled)
  await insert({
    id: '10000000-0000-4000-8000-000000000004',
    order_number: 'D-004',
    customer_id: 'aaaaaaaa-0000-4000-8000-000000000001',
    status: '取消訂單',
    payment_status: '待轉帳',
    due_date: '2026-12-20',
    created_at: '2026-12-20T05:00:00.000Z',
  });
  // Archived order (must be excluded)
  await insert({
    id: '10000000-0000-4000-8000-000000000005',
    order_number: 'D-005',
    customer_id: 'aaaaaaaa-0000-4000-8000-000000000002',
    lifecycle_state: 'archived',
    status: '已出貨',
    payment_status: '已收費',
    due_date: '2026-12-29',
    created_at: '2026-12-29T03:00:00.000Z',
  });
  // Migrated active order with unknown timestamp + invalid phone (customer_id NULL)
  await insert({
    id: '10000000-0000-4000-8000-000000000006',
    order_number: 'MIG-001',
    customer_id: null,
    order_type: 'normal',
    source: 'sheet_migration',
    status: '訂單確認中',
    payment_status: '未收費',
    due_date: null,
    customer_phone: 'bad-phone',
    normalized_phone: null,
    created_at_precision: 'unknown',
    created_at: '2026-12-29T04:00:00.000Z',
  });
  // Legacy archived order with invalid phone (excluded from active orders, counted in invalidPhoneOrders)
  await insert({
    id: '10000000-0000-4000-8000-000000000007',
    order_number: 'LEG-001',
    customer_id: null,
    order_type: 'legacy_import',
    source: 'legacy_import',
    lifecycle_state: 'archived',
    status: 'legacy_status_unknown',
    payment_status: '未收費',
    due_date: null,
    customer_phone: 'bad-phone-2',
    normalized_phone: null,
    created_at_precision: 'unknown',
    created_at: '2026-12-29T04:00:00.000Z',
  });

  // Reship order with empty payment_status must NOT be counted as unpaid (P2-15)
  await insert({
    id: '10000000-0000-4000-8000-000000000008',
    order_number: 'RS-001',
    customer_id: 'aaaaaaaa-0000-4000-8000-000000000001',
    parent_order_id: '10000000-0000-4000-8000-000000000001',
    order_type: 'reship',
    status: '已抄單',
    payment_status: '',
    due_date: '2026-12-31',
    created_at: '2026-12-29T03:30:00.000Z',
  });

  const svc = new h.D1DashboardService(db);
  const stats = await svc.getDashboardStats(new Date('2026-12-29T06:00:00.000Z'));

  assert.equal(stats.source, 'd1');
  assert.equal(stats.totalOrders, 6);
  assert.equal(stats.todayOrders, 3);
  assert.equal(stats.weekOrders, 4);
  assert.equal(stats.pendingOrders, 4);
  assert.equal(stats.completedOrders, 2);
  assert.deepEqual(stats.statusBreakdown, {
    confirming: 2,
    processing: 2,
    shipping: 1,
    delivered: 0,
    cancelled: 1,
    completed: 1,
    pending: 4,
  });
  assert.deepEqual(stats.paymentBreakdown, {
    paid: 1,
    unpaid: 3,
    partial: 1,
  });
  assert.equal(stats.missingDueDateOrders, 2);
  assert.equal(stats.invalidPhoneOrders, 2);
  assert.equal(stats.linkedCustomers, 3);
  assert.equal(stats.totalCustomers, 5);
});

test('GET /api/admin/dashboard runs on D1 without Google Sheets credentials and honors cache refresh', async () => {
  const { db, today } = await h.createSeededDb();
  const kvStore = new Map();
  const env = h.makeEnv(db, {
    GOOGLE_SERVICE_ACCOUNT_KEY: '',
    GOOGLE_SHEET_ID: '',
    CACHE_KV: {
      async get(key, type) {
        const raw = kvStore.get(key);
        if (raw === undefined) return null;
        return type === 'json' ? JSON.parse(raw) : raw;
      },
      async put(key, val) {
        kvStore.set(key, typeof val === 'string' ? val : JSON.stringify(val));
      },
      async delete(key) {
        kvStore.delete(key);
      },
    },
  });

  await h.createNormalOrder(db, {
    id: '20000000-0000-4000-8000-000000000001',
    preferred_date: today,
  });

  const res1 = await h.api(env, 'readonly', '/api/admin/dashboard');
  assert.equal(res1.status, 200);
  const body1 = await res1.json();
  assert.equal(body1.success, true);
  assert.equal(body1.data.source, 'd1');
  assert.equal(body1.data.totalOrders, 1);
  assert.equal(body1.data.statusBreakdown.confirming, 1);

  await h.createNormalOrder(db, {
    id: '20000000-0000-4000-8000-000000000002',
    phone: '0955666777',
    preferred_date: today,
    fpChar: 'b',
  });

  const resCached = await h.api(env, 'readonly', '/api/admin/dashboard');
  assert.equal(resCached.status, 200);
  assert.equal(resCached.headers.get('X-Cache'), 'HIT');
  const bodyCached = await resCached.json();
  assert.equal(bodyCached.data.totalOrders, 1);

  const resFresh = await h.api(env, 'readonly', '/api/admin/dashboard?refresh=1');
  assert.equal(resFresh.status, 200);
  assert.equal(resFresh.headers.get('X-Cache'), 'MISS');
  const bodyFresh = await resFresh.json();
  assert.equal(bodyFresh.data.totalOrders, 2);
});
