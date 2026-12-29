import assert from 'node:assert/strict';
import test from 'node:test';
import { loadD1AdminTestHarness } from './d1-admin-api-harness.mjs';

const { CatalogService, createSeededDb, makeEnv, api, createNormalOrder, cleanup } = await loadD1AdminTestHarness();

test.after(() => cleanup());

test('historical order keeps manual restock warning after item edit and cancellation', async () => {
  const { db, today } = await createSeededDb();
  const env = makeEnv(db);
  try {
    const histId = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.prepare(
      `INSERT INTO orders(id, order_number, order_type, source, inventory_authority, lifecycle_state, status,
        payment_method, payment_status, amount_state, subtotal_cents, shipping_cents, adjustment_cents, total_cents,
        due_date, delivery_method, delivery_address, customer_name, customer_phone, normalized_phone,
        items_summary, created_at_precision, created_at, updated_at)
       VALUES(?, 'LEG-O-77', 'normal', 'legacy_sheet', 'none', 'active', '訂單確認中',
        '貨到付款', '未收費', 'total_only', NULL, NULL, 0, 40000,
        ?, '宅配到府', '舊單地址', '歷史修改客', '0911222444', '+886911222444',
        '原味蘿蔔糕 x 2', 'ms', ?, ?)`,
    ).bind(histId, today, now, now).run();

    // 1. Confirm pricing (allocated_quantity stays 0 for original 2 units)
    const priced = await (await api(env, 'pricing', `/api/orders/${histId}/pricing`, {
      method: 'POST',
      body: {
        expected_revision: 1,
        operation_id: crypto.randomUUID(),
        reason: '核對歷史單價',
        items: [{ product_id: 'radish', unit_price_cents: 15000, quantity: 2 }],
        shipping_cents: 10000,
      },
    })).json();
    assert.equal(priced.success, true);

    // 2. Edit items: 2 -> 3 (only +1 deducted from stock; allocated_quantity becomes 1)
    const stockBefore = (await new CatalogService(db).snapshot()).products.find((p) => p.id === 'radish').stock_quantity;
    const edited = await (await api(env, 'writer', '/api/orders/items', {
      method: 'PUT',
      body: {
        id: histId,
        expected_revision: 2,
        operation_id: crypto.randomUUID(),
        items: [{ product_id: 'radish', quantity: 3 }],
      },
    })).json();
    assert.equal(edited.success, true);
    assert.equal((await new CatalogService(db).snapshot()).products.find((p) => p.id === 'radish').stock_quantity, stockBefore - 1);
    const authAfterEdit = await db.prepare('SELECT inventory_authority FROM orders WHERE id = ?').bind(histId).first();
    assert.equal(authAfterEdit.inventory_authority, 'none', 'updateItems must not overwrite historical inventory_authority');

    // 3. Cancel order: restores only 1 proven unit and STILL emits manual stocktaking warning
    const cancelled = await (await api(env, 'writer', '/api/orders/status', {
      method: 'PUT',
      body: {
        id: histId,
        expected_revision: 3,
        operation_id: crypto.randomUUID(),
        status: '取消訂單',
      },
    })).json();
    assert.equal(cancelled.success, true);
    assert.equal((await new CatalogService(db).snapshot()).products.find((p) => p.id === 'radish').stock_quantity, stockBefore);
    assert.ok(typeof cancelled.warning === 'string' && cancelled.warning.includes('人工盤點'), 'Historical order cancellation must keep manual restock warning');
  } finally {
    db.close();
  }
});

test('17+ Chinese character search works across orders and customers without LIKE limit', async () => {
  const { db, today } = await createSeededDb();
  const env = makeEnv(db);
  try {
    const longQuery = '台北市信義區松仁路超長二十個中文字地址測試區段';
    assert.ok(Buffer.byteLength(longQuery, 'utf8') > 50, 'Query exceeds Cloudflare D1 50-byte LIKE limit');
    const created = await createNormalOrder(db, {
      preferred_date: today,
      phone: '0955-123-456',
      customer_name: longQuery,
      delivery_address: `${longQuery}99號`,
      fpChar: '8',
    });

    const unlinkedId = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.prepare(
      `INSERT INTO orders(id, order_number, customer_id, order_type, source, inventory_authority, lifecycle_state, archived_at, archived_by,
        status, amount_state, customer_name, customer_phone, normalized_phone, items_summary, created_at_precision, created_at, updated_at)
       VALUES(?, 'LEG-C-888', NULL, 'legacy_import', 'legacy_import', 'none', 'archived', ?, 'import',
        'legacy_status_unknown', 'unknown', ?, 'invalid-x', NULL, '原味蘿蔔糕 x 1', 'date_only', ?, ?)`,
    ).bind(unlinkedId, now, longQuery, now, now).run();

    const ordersRes = await api(env, 'readonly', `/api/orders?search=${encodeURIComponent(longQuery)}`);
    assert.equal(ordersRes.status, 200);
    const ordersBody = await ordersRes.json();
    assert.deepEqual(ordersBody.data.map((o) => o.id), [created.order_id]);

    const linkedCustRes = await api(env, 'readonly', `/api/customers?tab=linked&search=${encodeURIComponent(longQuery)}`);
    assert.equal(linkedCustRes.status, 200);
    assert.equal((await linkedCustRes.json()).data.length, 1);

    const invalidCustRes = await api(env, 'readonly', `/api/customers?tab=invalid_phone&search=${encodeURIComponent(longQuery)}`);
    assert.equal(invalidCustRes.status, 200);
    assert.deepEqual((await invalidCustRes.json()).data.map((o) => o.id), [unlinkedId]);
  } finally {
    db.close();
  }
});

test('changing only store_id replaces old 6-digit store suffix without duplication, and trimmed COD is rejected on reship', async () => {
  const { db, today, nextWeek } = await createSeededDb();
  const env = makeEnv(db);
  try {
    const order = await createNormalOrder(db, {
      preferred_date: today,
      delivery_method: '7-11門市',
      delivery_address: '仁愛門市',
      store_id: '123456',
      store_name: '仁愛門市',
      fpChar: '9',
    });

    // Update only store_id -> replaces 123456 with 654321
    const updated = await (await api(env, 'writer', `/api/orders/${order.order_id}/details`, {
      method: 'PUT',
      body: {
        expected_revision: 1,
        operation_id: crypto.randomUUID(),
        store_id: '654321',
      },
    })).json();
    assert.equal(updated.success, true);
    const rowAfterDetails = await db.prepare('SELECT delivery_address, store_id FROM orders WHERE id = ?').bind(order.order_id).first();
    assert.equal(rowAfterDetails.store_id, '654321');
    assert.equal(rowAfterDetails.delivery_address, '仁愛門市 654321');

    // Reship rejects "貨到付款 " with trailing whitespace
    const paddedCodReship = await api(env, 'writer', `/api/orders/${order.order_id}/reship`, {
      method: 'POST',
      body: {
        operation_id: crypto.randomUUID(),
        due_date: nextWeek,
        items: [{ product_id: 'radish', quantity: 1 }],
        payment_method: '貨到付款 ',
        reason: '空白繞過測試',
      },
    });
    assert.equal(paddedCodReship.status, 400);
    assert.equal((await paddedCodReship.json()).code, 'RESHIP_COD_FORBIDDEN');

    // Reship with changed store_id only also replaces old store_id suffix
    const reship = await (await api(env, 'writer', `/api/orders/${order.order_id}/reship`, {
      method: 'POST',
      body: {
        operation_id: crypto.randomUUID(),
        due_date: nextWeek,
        items: [{ product_id: 'radish', quantity: 1 }],
        store_id: '778899',
        reason: '改門市補寄',
      },
    })).json();
    assert.equal(reship.success, true);
    const reshipRow = await db.prepare('SELECT delivery_address, store_id FROM orders WHERE id = ?').bind(reship.id).first();
    assert.equal(reshipRow.store_id, '778899');
    assert.equal(reshipRow.delivery_address, '仁愛門市 778899');

    // Updating reship details with " 貨到付款 " is also rejected with 400
    const paddedCodDetails = await api(env, 'writer', `/api/orders/${reship.id}/details`, {
      method: 'PUT',
      body: {
        expected_revision: 1,
        operation_id: crypto.randomUUID(),
        payment_method: ' 貨到付款 ',
      },
    });
    assert.equal(paddedCodDetails.status, 400);
    assert.equal((await paddedCodDetails.json()).code, 'RESHIP_COD_FORBIDDEN');
  } finally {
    db.close();
  }
});

test('non-string cursor id returns 400 and archive replay includes missing_due_date_orders', async () => {
  const { db, today } = await createSeededDb();
  const env = makeEnv(db);
  try {
    const order = await createNormalOrder(db, { preferred_date: today, fpChar: 'b' });
    const customer = await db.prepare("SELECT id FROM customers LIMIT 1").first();

    // Malformed cursor with array id returns 400 (never 503)
    const badListCursor = Buffer.from(JSON.stringify({ v: 1, tab: 'linked', ts: new Date().toISOString(), id: [customer.id] })).toString('base64url');
    const badListRes = await api(env, 'readonly', `/api/customers?cursor=${encodeURIComponent(badListCursor)}`);
    assert.equal(badListRes.status, 400);

    const badDetailCursor = Buffer.from(JSON.stringify({ v: 1, created_at: new Date().toISOString(), id: [order.order_id] })).toString('base64url');
    const badDetailRes = await api(env, 'readonly', `/api/customers/${customer.id}?cursor=${encodeURIComponent(badDetailCursor)}`);
    assert.equal(badDetailRes.status, 400);

    // Archive + replay includes missing_due_date_orders
    const missingId = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.prepare(
      `INSERT INTO orders(id, order_number, order_type, source, inventory_authority, lifecycle_state, status,
        payment_method, payment_status, amount_state, subtotal_cents, shipping_cents, adjustment_cents, total_cents,
        due_date, delivery_method, delivery_address, customer_name, customer_phone, normalized_phone,
        items_summary, created_at_precision, created_at, updated_at)
       VALUES(?, 'LEG-O-901', 'normal', 'legacy_sheet', 'none', 'active', '訂單確認中',
        '貨到付款', '未收費', 'total_only', NULL, NULL, 0, 30000,
        NULL, '宅配到府', '無日期測試', '無日客2', '0922333444', '+886922333444',
        '原味蘿蔔糕 x 2', 'ms', ?, ?)`,
    ).bind(missingId, now, now).run();

    await api(env, 'writer', '/api/orders/status', {
      method: 'PUT',
      body: { id: order.order_id, expected_revision: 1, operation_id: crypto.randomUUID(), status: '已出貨' },
    });

    const archiveOp = crypto.randomUUID();
    const payload = { operation_id: archiveOp, orders: [{ id: order.order_id, expected_revision: 2 }] };
    const first = await (await api(env, 'archiver', '/api/orders/archive', { method: 'POST', body: payload })).json();
    assert.equal(first.success, true);
    assert.equal(first.missing_due_date_orders.length, 1);

    const replay = await (await api(env, 'archiver', '/api/orders/archive', { method: 'POST', body: payload })).json();
    assert.equal(replay.success, true);
    assert.equal(replay.reused, true);
    assert.equal(replay.missing_due_date_orders.length, 1);
    assert.equal(replay.missing_due_date_orders[0].id, missingId);
  } finally {
    db.close();
  }
});

test('Phase 3B review guards: exact pricing respects allow_total_change=false, total_only confirms with items, and customers returns full global buckets', async () => {
  const { db, today } = await createSeededDb();
  const env = makeEnv(db);
  try {
    // 1) exact order with explicit allow_total_change: false rejects total change (P2-2)
    const created = await createNormalOrder(db, {
      id: '31111111-1111-4111-8111-111111111111',
      phone: '0912000111',
      preferred_date: today,
    });
    const rejectExact = await api(env, 'pricing', `/api/orders/${created.order_id}/pricing`, {
      method: 'POST',
      body: {
        expected_revision: 1,
        operation_id: crypto.randomUUID(),
        reason: '嘗試改總額但未勾選允許',
        adjustment_cents: -5000,
        allow_total_change: false,
      },
    });
    assert.equal(rejectExact.status, 409);
    assert.equal((await rejectExact.json()).code, 'PRICE_TOTAL_MISMATCH');

    // 2) total_only order confirms via items + shipping_cents + allow_total_change=false (P0-2)
    const totalOnlyId = '32222222-2222-4222-8222-222222222222';
    await db
      .prepare(
        `INSERT INTO orders (
          id, order_number, legacy_order_number, revision, customer_id, order_type, source,
          inventory_authority, lifecycle_state, status, payment_method, payment_status,
          amount_state, subtotal_cents, shipping_cents, adjustment_cents, total_cents,
          due_date, delivery_method, delivery_address, delivery_time, store_id, store_name, store_address,
          customer_name, customer_phone, normalized_phone, contact_method, social_account,
          customer_note, admin_note, items_summary, created_at_precision, created_at, updated_at
        ) VALUES (?, 'MIG-TOTAL-ONLY', '', 1, NULL, 'normal', 'sheet_migration', 'none', 'active', '訂單確認中', '銀行轉帳', '未收費',
          'total_only', NULL, NULL, 0, 40000, ?, '宅配到府', '台北市測試路', '', '', '', '',
          '舊單客', '0912000222', '+886912000222', '', '', '', '', '原味蘿蔔糕 x2', 'ms', ?, ?)`,
      )
      .bind(totalOnlyId, today, new Date().toISOString(), new Date().toISOString())
      .run();

    const confirmRes = await api(env, 'pricing', `/api/orders/${totalOnlyId}/pricing`, {
      method: 'POST',
      body: {
        expected_revision: 1,
        operation_id: crypto.randomUUID(),
        reason: '核對舊出貨單確認單價',
        items: [{ product_id: 'radish', product_name: '原味蘿蔔糕', unit_price_cents: 15000, quantity: 2 }],
        shipping_cents: 10000,
        allow_total_change: false,
      },
    });
    assert.equal(confirmRes.status, 200);
    const confirmBody = await confirmRes.json();
    assert.equal(confirmBody.amount_state, 'exact');
    assert.equal(confirmBody.total_cents, 40000);

    // 3) GET /api/customers ranks ordered customers ahead of newer zero-order contacts and paginates cleanly
    const contactOnlyId = '44444444-4444-4444-8444-444444444444';
    const futureTs = '2099-01-01T00:00:00.000Z';
    await db
      .prepare(
        `INSERT INTO customers (
          id, revision, normalized_phone, display_phone, latest_name,
          contact_method, social_account, tags, internal_note, created_at, updated_at
        ) VALUES (?, 1, '+886988000999', '0988000999', '純聯絡人', '', '', '[]', '', ?, ?)`,
      )
      .bind(contactOnlyId, futureTs, futureTs)
      .run();

    const custRes = await api(env, 'readonly', '/api/customers?page_size=1');
    assert.equal(custRes.status, 200);
    const custBody = await custRes.json();
    assert.equal(custBody.linked_customer_count, 2);
    assert.deepEqual(custBody.purchase_count_buckets, { '1': 1, '2-5': 0, '5+': 0 });
    assert.ok(custBody.top_region && typeof custBody.top_region.name === 'string' && custBody.top_region.count >= 1);
    assert.notEqual(custBody.data[0].id, contactOnlyId);
    assert.ok(typeof custBody.data[0].address === 'string' && custBody.data[0].address.length > 0);
    assert.equal(custBody.pagination.has_more, true);

    const page2Res = await api(env, 'readonly', `/api/customers?page_size=1&cursor=${encodeURIComponent(custBody.pagination.next_cursor)}`);
    assert.equal(page2Res.status, 200);
    const page2Body = await page2Res.json();
    assert.equal(page2Body.data[0].id, contactOnlyId);
    assert.equal(page2Body.pagination.has_more, false);
  } finally {
    db.close();
  }
});

test('orders search matches full UUID and 8-char UUID prefix (case-insensitive)', async () => {
  const { db, today } = await createSeededDb();
  const env = makeEnv(db);
  try {
    const targetId = 'bf1a63ab-ff14-4222-aa9f-1fd34aa88dee';
    const created = await createNormalOrder(db, {
      id: targetId,
      preferred_date: today,
      phone: '0912333444',
      customer_name: 'UUID搜尋測試客',
      fpChar: 'c',
    });
    assert.equal(created.order_id, targetId);

    // Full UUID match
    const fullRes = await api(env, 'readonly', `/api/orders?search=${encodeURIComponent(targetId)}`);
    assert.equal(fullRes.status, 200);
    const fullBody = await fullRes.json();
    assert.deepEqual(fullBody.data.map((o) => o.id), [targetId]);

    // 8-char uppercase prefix match
    const prefixRes = await api(env, 'readonly', `/api/orders?search=${encodeURIComponent('BF1A63AB')}`);
    assert.equal(prefixRes.status, 200);
    const prefixBody = await prefixRes.json();
    assert.deepEqual(prefixBody.data.map((o) => o.id), [targetId]);
  } finally {
    db.close();
  }
});
