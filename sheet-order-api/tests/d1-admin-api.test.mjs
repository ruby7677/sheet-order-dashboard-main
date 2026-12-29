import assert from 'node:assert/strict';
import test from 'node:test';
import { loadD1AdminTestHarness } from './d1-admin-api-harness.mjs';

const { CatalogService, createSeededDb, makeEnv, api, createNormalOrder, cleanup } = await loadD1AdminTestHarness();

test.after(() => cleanup());

test('orders list, N12 index plan, keyset pagination with NULL due_date, detail & duplicates', async () => {
  const { db, today, nextWeek } = await createSeededDb();
  const env = makeEnv(db);
  try {
    const o1 = await createNormalOrder(db, { preferred_date: today, phone: '02-2345-6789', customer_name: '市話王', fpChar: '1' });
    const o2 = await createNormalOrder(db, { preferred_date: nextWeek, phone: '0912-345-678', customer_name: '手機陳', fpChar: '2' });
    const missingId = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.prepare(
      `INSERT INTO orders(id, order_number, order_type, source, inventory_authority, lifecycle_state, status,
        payment_method, payment_status, amount_state, subtotal_cents, shipping_cents, adjustment_cents, total_cents,
        due_date, delivery_method, delivery_address, customer_name, customer_phone, normalized_phone,
        items_summary, created_at_precision, created_at, updated_at)
       VALUES(?, 'LEG-O-99', 'normal', 'legacy_sheet', 'none', 'active', '訂單確認中',
        '貨到付款', '未收費', 'total_only', NULL, NULL, 0, 40000,
        NULL, '宅配到府', '台中市無日期路', '無日客', '0933111222', '+886933111222',
        '原味蘿蔔糕 x 2', 'ms', ?, ?)`,
    ).bind(missingId, now, now).run();

    // Verify N12 index usage via EXPLAIN QUERY PLAN
    const planRange = await db.prepare(
      "EXPLAIN QUERY PLAN SELECT id FROM orders WHERE lifecycle_state = 'active' AND (due_date IS NULL) = 0 AND due_date BETWEEN ? AND ? ORDER BY (due_date IS NULL) ASC, due_date ASC, created_at ASC, id ASC LIMIT 20",
    ).bind(today, nextWeek).all();
    assert.ok(planRange.results.some((r) => String(r.detail).includes('idx_orders_active_due')));

    const planMissing = await db.prepare(
      "EXPLAIN QUERY PLAN SELECT id FROM orders WHERE lifecycle_state = 'active' AND due_date IS NULL ORDER BY created_at DESC, id DESC LIMIT 20",
    ).all();
    assert.ok(planMissing.results.some((r) => String(r.detail).includes('idx_orders_missing_due')));

    // Keyset pagination across non-null and null due_date without losing rows
    const p1 = await (await api(env, 'readonly', '/api/orders?lifecycle=active&page_size=2')).json();
    assert.equal(p1.success, true);
    assert.equal(p1.data.length, 2);
    assert.equal(p1.missing_due_date_count, 1);
    assert.equal(p1.pagination.has_more, true);
    assert.ok(!p1.pagination.next_cursor.includes('市話王') && !p1.pagination.next_cursor.includes('0912'));

    const p2 = await (await api(env, 'readonly', `/api/orders?lifecycle=active&page_size=2&cursor=${encodeURIComponent(p1.pagination.next_cursor)}`)).json();
    assert.equal(p2.success, true);
    assert.equal(p2.data.length, 1);
    assert.equal(p2.data[0].id, missingId);
    assert.equal(p2.pagination.has_more, false);
    assert.deepEqual([...p1.data, ...p2.data].map((o) => o.id), [o1.order_id, o2.order_id, missingId]);

    // due_from/due_to excludes NULL due_date; due=missing only returns NULL due_date
    const ranged = await (await api(env, 'readonly', `/api/orders?due_from=${today}&due_to=${today}`)).json();
    assert.deepEqual(ranged.data.map((o) => o.id), [o1.order_id]);

    const onlyMissing = await (await api(env, 'readonly', '/api/orders?due=missing')).json();
    assert.deepEqual(onlyMissing.data.map((o) => o.id), [missingId]);

    assert.equal((await api(env, 'readonly', `/api/orders?due=missing&due_from=${today}`)).status, 400);

    // Order detail
    const detail = await (await api(env, 'readonly', `/api/orders/${o1.order_id}`)).json();
    assert.equal(detail.success, true);
    assert.equal(detail.data.order_items.length, 1);
    assert.equal(detail.data.events.length, 1);

    // Duplicate lookup with Taiwan landline E.164
    const dup = await (await api(env, 'writer', '/api/manual-orders/duplicates', {
      method: 'POST',
      body: { phone: '0223456789', date: today },
    })).json();
    assert.equal(dup.success, true);
    assert.equal(dup.data.length, 1);
    assert.equal(dup.data[0].orderNumber, o1.order_number);
  } finally {
    db.close();
  }
});

test('details update, items stock sync, pricing confirmation/adjustment, cancellation restock & non-PII events', async () => {
  const { db, today, nextWeek } = await createSeededDb();
  const env = makeEnv(db);
  try {
    const created = await createNormalOrder(db, { preferred_date: today, products: { radish: 2 }, fpChar: '3' });
    assert.equal((await new CatalogService(db).snapshot()).products.find((p) => p.id === 'radish').stock_quantity, 48);

    // Readonly admin cannot write details
    const roWrite = await api(env, 'readonly', `/api/orders/${created.order_id}/details`, {
      method: 'PUT',
      body: { expected_revision: 1, operation_id: crypto.randomUUID(), admin_note: 'forbidden' },
    });
    assert.equal(roWrite.status, 403);

    // Update details: reschedule due_date + switch to 7-11 store + change phone (relinks customer)
    const opDetails = crypto.randomUUID();
    const detailsPayload = {
      expected_revision: 1,
      operation_id: opDetails,
      due_date: nextWeek,
      delivery_method: '7-11門市',
      delivery_address: '北市仁愛門市',
      store_id: '123456',
      store_name: '仁愛門市',
      customer_phone: '02-8765-4321',
      admin_note: '客要求改下週',
    };
    const detRes = await (await api(env, 'writer', `/api/orders/${created.order_id}/details`, { method: 'PUT', body: detailsPayload })).json();
    assert.equal(detRes.success, true);
    assert.equal(detRes.revision, 2);

    // Replay same operation_id returns reused without double increment
    const detReplay = await (await api(env, 'writer', `/api/orders/${created.order_id}/details`, { method: 'PUT', body: detailsPayload })).json();
    assert.equal(detReplay.reused, true);
    assert.equal(detReplay.revision, 2);

    // Verify 7-11 store_id suffix and zero PII in order_events
    const afterDet = await db.prepare('SELECT delivery_address, normalized_phone, customer_id FROM orders WHERE id = ?').bind(created.order_id).first();
    assert.ok(afterDet.delivery_address.endsWith('123456'));
    assert.equal(afterDet.normalized_phone, '+886287654321');
    assert.ok(afterDet.customer_id);
    const detEvent = await db.prepare("SELECT changes_json FROM order_events WHERE order_id = ? AND event_type = 'details_updated'").bind(created.order_id).first();
    assert.ok(!detEvent.changes_json.includes('8765') && !detEvent.changes_json.includes('客要求改下週') && !detEvent.changes_json.includes('仁愛門市'));

    // Update items: 2 -> 3 radish crosses free-shipping threshold (450 >= 350 => shipping=0)
    const itemsRes = await (await api(env, 'writer', '/api/orders/items', {
      method: 'PUT',
      body: { id: created.order_id, expected_revision: 2, operation_id: crypto.randomUUID(), items: [{ product_id: 'radish', quantity: 3 }] },
    })).json();
    assert.equal(itemsRes.success, true);
    assert.equal(itemsRes.revision, 3);
    assert.equal(itemsRes.shipping_cents, 0);
    assert.equal(itemsRes.total_cents, 45000);
    assert.equal((await new CatalogService(db).snapshot()).products.find((p) => p.id === 'radish').stock_quantity, 47);

    // Pricing adjustment requires ADMIN_PRICING_EMAILS
    assert.equal((await api(env, 'writer', `/api/orders/${created.order_id}/pricing`, {
      method: 'POST',
      body: { expected_revision: 3, operation_id: crypto.randomUUID(), adjustment_cents: -5000, reason: '熟客折扣' },
    })).status, 403);

    const priceRes = await (await api(env, 'pricing', `/api/orders/${created.order_id}/pricing`, {
      method: 'POST',
      body: { expected_revision: 3, operation_id: crypto.randomUUID(), adjustment_cents: -5000, reason: '熟客折扣' },
    })).json();
    assert.equal(priceRes.success, true);
    assert.equal(priceRes.revision, 4);
    assert.equal(priceRes.total_cents, 40000);

    // Stale revision rejected
    assert.equal((await api(env, 'writer', '/api/orders/payment', {
      method: 'PUT',
      body: { id: created.order_id, expected_revision: 3, operation_id: crypto.randomUUID(), status: '已收費' },
    })).status, 409);

    // Cancel unshipped order restores all 3 allocated units
    const cancelRes = await (await api(env, 'writer', '/api/orders/status', {
      method: 'PUT',
      body: { id: created.order_id, expected_revision: 4, operation_id: crypto.randomUUID(), status: '取消訂單' },
    })).json();
    assert.equal(cancelRes.success, true);
    assert.equal(cancelRes.revision, 5);
    assert.equal((await new CatalogService(db).snapshot()).products.find((p) => p.id === 'radish').stock_quantity, 50);

    // Cancelled order cannot revert to active status
    assert.equal((await api(env, 'writer', '/api/orders/status', {
      method: 'PUT',
      body: { id: created.order_id, expected_revision: 5, operation_id: crypto.randomUUID(), status: '已抄單' },
    })).status, 409);

    // Total-only historical active order blocks item edits until pricing confirmation
    const histId = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.prepare(
      `INSERT INTO orders(id, order_number, order_type, source, inventory_authority, lifecycle_state, status,
        payment_method, payment_status, amount_state, subtotal_cents, shipping_cents, adjustment_cents, total_cents,
        due_date, delivery_method, delivery_address, customer_name, customer_phone, normalized_phone,
        items_summary, created_at_precision, created_at, updated_at)
       VALUES(?, 'LEG-O-50', 'normal', 'legacy_sheet', 'none', 'active', '訂單確認中',
        '貨到付款', '未收費', 'total_only', NULL, NULL, 0, 40000,
        ?, '宅配到府', '舊單地址', '舊單客', '0911222333', '+886911222333',
        '原味蘿蔔糕 x 2', 'ms', ?, ?)`,
    ).bind(histId, today, now, now).run();

    const blockedItems = await api(env, 'writer', '/api/orders/items', {
      method: 'PUT',
      body: { id: histId, expected_revision: 1, operation_id: crypto.randomUUID(), items: [{ product_id: 'radish', quantity: 3 }] },
    });
    assert.equal(blockedItems.status, 409);
    assert.equal((await blockedItems.json()).code, 'PRICING_CONFIRMATION_REQUIRED');

    const confirmPrice = await (await api(env, 'pricing', `/api/orders/${histId}/pricing`, {
      method: 'POST',
      body: {
        expected_revision: 1,
        operation_id: crypto.randomUUID(),
        reason: '核對舊表單價',
        items: [{ product_id: 'radish', unit_price_cents: 15000, quantity: 2 }],
        shipping_cents: 10000,
      },
    })).json();
    assert.equal(confirmPrice.success, true);
    assert.equal(confirmPrice.amount_state, 'exact');
    assert.equal(confirmPrice.total_cents, 40000);

    // Physical delete disabled in D1 mode (410)
    const delResp = await api(env, 'archiver', '/api/orders', { method: 'DELETE', body: { id: histId } });
    assert.equal(delResp.status, 410);
    assert.equal((await delResp.json()).code, 'ORDER_PHYSICAL_DELETE_DISABLED');
  } finally {
    db.close();
  }
});

test('zero-dollar reship order, batch archive atomic rollback & unarchive guard', async () => {
  const { db, today, nextWeek } = await createSeededDb();
  const env = makeEnv(db);
  try {
    const shipped = await createNormalOrder(db, { preferred_date: today, products: { radish: 2 }, payment_method: '貨到付款', fpChar: '4' });
    const unshipped = await createNormalOrder(db, { preferred_date: today, products: { taro: 1 }, fpChar: '5' });

    await api(env, 'writer', '/api/orders/status', {
      method: 'PUT',
      body: { id: shipped.order_id, expected_revision: 1, operation_id: crypto.randomUUID(), status: '已出貨' },
    });
    const stockBeforeReship = (await new CatalogService(db).snapshot()).products.find((p) => p.id === 'radish').stock_quantity;

    // Reship rejects COD explicitly
    const codReship = await api(env, 'writer', `/api/orders/${shipped.order_id}/reship`, {
      method: 'POST',
      body: { operation_id: crypto.randomUUID(), due_date: nextWeek, items: [{ product_id: 'radish', quantity: 1 }], payment_method: '貨到付款', reason: '少寄一條原味' },
    });
    assert.equal(codReship.status, 400);
    assert.equal((await codReship.json()).code, 'RESHIP_COD_FORBIDDEN');

    // Valid reship auto-converts parent COD, enforces zero total, deducts stock
    const reshipOp = crypto.randomUUID();
    const reshipPayload = { operation_id: reshipOp, due_date: nextWeek, items: [{ product_id: 'radish', quantity: 1 }], reason: '漏寄一條原味蘿蔔糕' };
    const reshipResp = await api(env, 'writer', `/api/orders/${shipped.order_id}/reship`, { method: 'POST', body: reshipPayload });
    assert.equal(reshipResp.status, 201);
    const reshipBody = await reshipResp.json();
    assert.equal(reshipBody.total_cents, 0);
    assert.equal(reshipBody.payment_method, '補寄免收費');
    assert.match(reshipBody.order_number, /^ORD-\d{6}-\d{4,}$/);
    assert.equal((await new CatalogService(db).snapshot()).products.find((p) => p.id === 'radish').stock_quantity, stockBeforeReship - 1);

    // Replay reship does not double deduct
    const reshipReplay = await (await api(env, 'writer', `/api/orders/${shipped.order_id}/reship`, { method: 'POST', body: reshipPayload })).json();
    assert.equal(reshipReplay.reused, true);
    assert.equal(reshipReplay.order_number, reshipBody.order_number);
    assert.equal((await new CatalogService(db).snapshot()).products.find((p) => p.id === 'radish').stock_quantity, stockBeforeReship - 1);

    // Cannot create nested reship or adjust pricing on reship
    assert.equal((await api(env, 'writer', `/api/orders/${reshipBody.id}/reship`, {
      method: 'POST',
      body: { operation_id: crypto.randomUUID(), due_date: nextWeek, items: [{ product_id: 'radish', quantity: 1 }], reason: '二次補寄' },
    })).status, 409);
    assert.equal((await api(env, 'pricing', `/api/orders/${reshipBody.id}/pricing`, {
      method: 'POST',
      body: { expected_revision: 1, operation_id: crypto.randomUUID(), adjustment_cents: 5000, reason: '嘗試調價' },
    })).status, 409);

    // Batch archive requires ADMIN_DELETE_EMAILS
    assert.equal((await api(env, 'writer', '/api/orders/archive', {
      method: 'POST',
      body: { operation_id: crypto.randomUUID(), orders: [{ id: shipped.order_id, expected_revision: 2 }] },
    })).status, 403);

    // Batch archive atomic rollback when any archivable order has stale revision
    const staleBatch = await api(env, 'archiver', '/api/orders/archive', {
      method: 'POST',
      body: { operation_id: crypto.randomUUID(), orders: [{ id: shipped.order_id, expected_revision: 1 }, { id: unshipped.order_id, expected_revision: 1 }] },
    });
    assert.equal(staleBatch.status, 409);
    const staleBody = await staleBatch.json();
    assert.equal(staleBody.code, 'ARCHIVE_BATCH_CONFLICT');
    assert.equal(staleBody.conflicts.length, 1);

    // Valid batch archive: skips unshipped, archives shipped, increments revision
    const archResp = await (await api(env, 'archiver', '/api/orders/archive', {
      method: 'POST',
      body: { operation_id: crypto.randomUUID(), orders: [{ id: shipped.order_id, expected_revision: 2 }, { id: unshipped.order_id, expected_revision: 1 }] },
    })).json();
    assert.equal(archResp.success, true);
    assert.deepEqual(archResp.archived_ids, [shipped.order_id]);
    assert.deepEqual(archResp.skipped_unshipped_ids, [unshipped.order_id]);
    assert.ok(Array.isArray(archResp.missing_due_date_orders));

    // Unarchive restores to active and increments revision
    const unarch = await (await api(env, 'archiver', `/api/orders/${shipped.order_id}/unarchive`, {
      method: 'POST',
      body: { expected_revision: 3, operation_id: crypto.randomUUID(), reason: '發現需更正資訊' },
    })).json();
    assert.equal(unarch.success, true);
    assert.equal(unarch.lifecycle_state, 'active');
    assert.equal(unarch.revision, 4);

    // Unarchive on legacy_import rejected with 409 LEGACY_IMPORT_CANNOT_UNARCHIVE
    const legacyId = crypto.randomUUID();
    const now = new Date().toISOString();
    await db.prepare(
      `INSERT INTO orders(id, order_number, order_type, source, inventory_authority, lifecycle_state, archived_at, archived_by,
        status, amount_state, due_date, customer_name, customer_phone, items_summary, created_at_precision, created_at, updated_at)
       VALUES(?, 'LEG-C-10', 'legacy_import', 'legacy_import', 'none', 'archived', ?, 'import',
        'legacy_status_unknown', 'unknown', NULL, '歷史客', 'bad-phone', '芋頭粿 x 1', 'date_only', ?, ?)`,
    ).bind(legacyId, now, now, now).run();
    const legacyUnarch = await api(env, 'archiver', `/api/orders/${legacyId}/unarchive`, {
      method: 'POST',
      body: { expected_revision: 1, operation_id: crypto.randomUUID() },
    });
    assert.equal(legacyUnarch.status, 409);
    assert.equal((await legacyUnarch.json()).code, 'LEGACY_IMPORT_CANNOT_UNARCHIVE');

    const syncState = await db.prepare('SELECT desired_version FROM sheet_sync_state WHERE id = 1').first();
    assert.ok(syncState.desired_version >= 4);
  } finally {
    db.close();
  }
});

test('customers list, verified/legacy stats separation, invalid_phone tab, frequent addresses & revision lock', async () => {
  const { db, today, nextWeek } = await createSeededDb();
  const env = makeEnv(db);
  try {
    const o1 = await createNormalOrder(db, {
      preferred_date: today,
      phone: '0988-111-222',
      customer_name: '林老客',
      delivery_address: '新北市常去地址10號',
      products: { radish: 2 },
      fpChar: '6',
    });
    await createNormalOrder(db, {
      preferred_date: nextWeek,
      phone: '0988111222',
      customer_name: '林老客',
      delivery_address: '新北市常去地址10號',
      products: { taro: 2 },
      fpChar: '7',
    });
    await api(env, 'writer', `/api/orders/${o1.order_id}/reship`, {
      method: 'POST',
      body: { operation_id: crypto.randomUUID(), due_date: nextWeek, items: [{ product_id: 'radish', quantity: 1 }], reason: '漏寄補寄' },
    });

    const customer = await db.prepare("SELECT id, revision FROM customers WHERE normalized_phone = '+886988111222'").first();
    assert.equal(customer.revision, 2, 'Second order upsert increments customer revision');

    const now = new Date().toISOString();
    await db.prepare(
      `INSERT INTO orders(id, order_number, customer_id, order_type, source, inventory_authority, lifecycle_state, archived_at, archived_by,
        status, amount_state, customer_name, customer_phone, normalized_phone, items_summary, created_at_precision, created_at, updated_at)
       VALUES(?, 'LEG-C-1', ?, 'legacy_import', 'legacy_import', 'none', 'archived', ?, 'import',
        '已出貨', 'unknown', '林老客', '0988111222', '+886988111222', '原味蘿蔔糕 x 1', 'date_only', ?, ?)`,
    ).bind(crypto.randomUUID(), customer.id, now, '2025-10-01T00:00:00.000Z', now).run();
    await db.prepare(
      `INSERT INTO orders(id, order_number, customer_id, order_type, source, inventory_authority, lifecycle_state, archived_at, archived_by,
        status, amount_state, customer_name, customer_phone, normalized_phone, items_summary, created_at_precision, created_at, updated_at)
       VALUES(?, 'LEG-C-2', ?, 'legacy_import', 'legacy_import', 'none', 'archived', ?, 'import',
        'legacy_status_unknown', 'unknown', '林老客', '0988111222', '+886988111222', '芋頭粿 x 1', 'date_only', ?, ?)`,
    ).bind(crypto.randomUUID(), customer.id, now, '2025-09-01T00:00:00.000Z', now).run();
    const unlinkedId = crypto.randomUUID();
    await db.prepare(
      `INSERT INTO orders(id, order_number, customer_id, order_type, source, inventory_authority, lifecycle_state, archived_at, archived_by,
        status, amount_state, customer_name, customer_phone, normalized_phone, items_summary, created_at_precision, created_at, updated_at)
       VALUES(?, 'LEG-C-332', NULL, 'legacy_import', 'legacy_import', 'none', 'archived', ?, 'import',
        'legacy_status_unknown', 'unknown', '無效電話客', 'abc-999', NULL, '原味蘿蔔糕 x 1', 'date_only', ?, ?)`,
    ).bind(unlinkedId, now, '2025-08-01T00:00:00.000Z', now).run();

    // Readonly admin cannot edit customer
    assert.equal((await api(env, 'readonly', `/api/customers/${customer.id}`, {
      method: 'PUT',
      body: { expected_revision: customer.revision, internal_note: 'denied' },
    })).status, 403);

    // Update customer tags & note with current expected_revision (2 -> 3)
    const upd1 = await (await api(env, 'writer', `/api/customers/${customer.id}`, {
      method: 'PUT',
      body: { expected_revision: customer.revision, tags: ['VIP', '常客', 'VIP'], internal_note: '固定週四宅配' },
    })).json();
    assert.equal(upd1.success, true);
    assert.equal(upd1.customer.revision, 3);
    assert.deepEqual(upd1.customer.tags, ['VIP', '常客']);

    // Stale customer revision rejected (N8)
    const staleCust = await api(env, 'writer', `/api/customers/${customer.id}`, {
      method: 'PUT',
      body: { expected_revision: 2, internal_note: '過期覆寫' },
    });
    assert.equal(staleCust.status, 409);
    assert.equal((await staleCust.json()).code, 'STALE_CUSTOMER');

    // List customers with tag filter & stats check
    const list = await (await api(env, 'readonly', '/api/customers?tab=linked&tag=VIP')).json();
    assert.equal(list.success, true);
    assert.equal(list.data.length, 1);
    assert.equal(list.invalid_phone_count, 1);
    const stats = list.data[0].stats;
    assert.equal(stats.verified_order_count, 2);
    assert.equal(stats.legacy_order_count, 1);
    assert.equal(stats.legacy_unknown_count, 1);
    assert.equal(stats.reship_order_count, 1);
    assert.equal(stats.exact_revenue_cents, 80000);
    assert.equal(stats.aov_cents, 40000);

    // Invalid phone tab
    const inv = await (await api(env, 'readonly', '/api/customers?tab=invalid_phone')).json();
    assert.equal(inv.success, true);
    assert.equal(inv.data.length, 1);
    assert.equal(inv.data[0].id, unlinkedId);

    // Customer detail with frequent addresses
    const detail = await (await api(env, 'readonly', `/api/customers/${customer.id}`)).json();
    assert.equal(detail.success, true);
    assert.equal(detail.frequent_addresses[0].delivery_address, '新北市常去地址10號');
    assert.equal(detail.frequent_addresses[0].use_count, 2);
    assert.equal(detail.orders.length, 5);

    // Legacy phone orders route in D1 mode
    const byPhone = await (await api(env, 'readonly', '/api/customers/orders?phone=0988-111-222')).json();
    assert.equal(byPhone.success, true);
    assert.equal(byPhone.data.length, 5);

    // ORDER_WRITE_READY=0 blocks writes with 503 while keeping reads available
    const readOnlyEnv = makeEnv(db, { ORDER_WRITE_READY: '0' });
    assert.equal((await api(readOnlyEnv, 'readonly', '/api/orders')).status, 200);
    assert.equal((await api(readOnlyEnv, 'writer', `/api/customers/${customer.id}`, {
      method: 'PUT',
      body: { expected_revision: 3, internal_note: '停寫期間' },
    })).status, 503);
  } finally {
    db.close();
  }
});
