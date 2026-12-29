import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createSQLiteTestDatabase } from './sqlite-d1-adapter.mjs';

const apiRoot = fileURLToPath(new URL('../', import.meta.url));
const migrationsDir = path.join(apiRoot, 'migrations');
const migrationFiles = ['0001_catalog.sql', '0002_order_operations.sql', '0003_orders_customers.sql'];
const NOW = '2026-12-29T04:00:00.000Z';
const FP = 'a'.repeat(64);
const LINE_ID = 'U' + '0123456789abcdef'.repeat(2);

async function setupMigratedDb() {
  const db = createSQLiteTestDatabase();
  await db.prepare('PRAGMA foreign_keys = ON').run();
  for (const file of migrationFiles) {
    const raw = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    // Verify compatibility with the exact splitter used across existing tests.
    for (const sql of raw.split(/;\s*(?=CREATE |$)/).filter((s) => s.trim())) {
      await db.prepare(sql).run();
    }
  }
  return db;
}

test('0003 migration creates all expected tables & indexes and is idempotent (L5)', async () => {
  const db = await setupMigratedDb();
  try {
    // Re-running 0003 must succeed idempotently.
    const raw0003 = fs.readFileSync(path.join(migrationsDir, '0003_orders_customers.sql'), 'utf8');
    for (const sql of raw0003.split(/;\s*(?=CREATE |$)/).filter((s) => s.trim())) {
      await db.prepare(sql).run();
    }

    const tables = new Set(
      (await db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).results.map((r) => r.name),
    );
    for (const expectedTable of [
      'customers',
      'order_number_sequences',
      'orders',
      'order_items',
      'order_mutations',
      'order_events',
      'sheet_sync_state',
      'backup_runs',
    ]) {
      assert.ok(tables.has(expectedTable), `Missing table ${expectedTable}`);
    }

    const indexes = new Set(
      (await db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all()).results.map((r) => r.name),
    );
    for (const expectedIndex of [
      'idx_customers_line_user',
      'idx_customers_updated',
      'idx_orders_active_due',
      'idx_orders_archived_due',
      'idx_orders_missing_due',
      'idx_orders_customer_time',
      'idx_orders_unlinked_phone',
      'idx_orders_phone_due',
      'idx_orders_parent',
      'idx_orders_legacy_import_key',
      'idx_order_items_order',
      'idx_order_items_product',
      'idx_order_items_order_product',
      'idx_order_mutations_order',
      'idx_order_events_order',
      'idx_order_events_recent',
      'idx_order_events_op_order_type',
      'idx_backup_runs_created',
    ]) {
      assert.ok(indexes.has(expectedIndex), `Missing index ${expectedIndex}`);
    }
  } finally {
    db.close();
  }
});

test('customers supports Taiwan mobile/landline E.164, shared LINE userId, and revision optimistic lock (N4/N8/L1)', async () => {
  const db = await setupMigratedDb();
  try {
    const c1 = '11111111-1111-4111-8111-111111111101';
    const c2 = '11111111-1111-4111-8111-111111111102';

    await db.prepare(
      `INSERT INTO customers(id,normalized_phone,display_phone,latest_name,line_user_id,tags,internal_note,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?)`,
    ).bind(c1, '+886912345678', '0912345678', '王小明', LINE_ID, '["熟客"]', '習慣不切', NOW, NOW).run();

    // Landline E.164 sharing the same LINE userId must succeed (no UNIQUE block on line_user_id).
    await db.prepare(
      `INSERT INTO customers(id,normalized_phone,display_phone,latest_name,line_user_id,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?)`,
    ).bind(c2, '+886223456789', '02-2345-6789', '王宅市話', LINE_ID, NOW, NOW).run();

    // Non-hex LINE userId rejected.
    await assert.rejects(
      () => db.prepare(
        `INSERT INTO customers(id,normalized_phone,display_phone,latest_name,line_user_id,created_at,updated_at)
         VALUES('11111111-1111-4111-8111-111111111103','+886900000001','0900000001','測試',?,?,?)`,
      ).bind('U' + 'G'.repeat(32), NOW, NOW).run(),
      /CHECK/i,
    );

    // Revision optimistic lock on customer updates.
    const ok = await db.prepare(
      `UPDATE customers SET internal_note='更新備註',revision=revision+1,updated_at=? WHERE id=? AND revision=1`,
    ).bind(NOW, c1).run();
    assert.equal(ok.meta.changes, 1);

    const stale = await db.prepare(
      `UPDATE customers SET internal_note='過期寫入',revision=revision+1,updated_at=? WHERE id=? AND revision=1`,
    ).bind(NOW, c1).run();
    assert.equal(stale.meta.changes, 0);
  } finally {
    db.close();
  }
});

test('same-batch daily sequence allocates monotonically, overflows 9999 cleanly, and rolls back on failure (H3/M2)', async () => {
  const db = await setupMigratedDb();
  try {
    const custId = '11111111-1111-4111-8111-111111111111';
    const ord1 = '22222222-2222-4222-8222-222222222201';
    const ord2 = '22222222-2222-4222-8222-222222222202';
    const ordOverflow = '22222222-2222-4222-8222-222222222203';

    await db.prepare(
      `INSERT INTO customers(id,normalized_phone,display_phone,latest_name,created_at,updated_at) VALUES(?,?,?,?,?,?)`,
    ).bind(custId, '+886912345678', '0912345678', '王小明', NOW, NOW).run();

    const insertWithSeq = (id, dayKey, dueDate) => db.batch([
      db.prepare(
        `INSERT INTO order_number_sequences(day_key,last_seq,updated_at) VALUES(?1,1,?2)
         ON CONFLICT(day_key) DO UPDATE SET last_seq=last_seq+1,updated_at=excluded.updated_at`,
      ).bind(dayKey, NOW),
      db.prepare(
        `INSERT INTO orders(id,order_number,customer_id,order_type,source,lifecycle_state,amount_state,subtotal_cents,shipping_cents,adjustment_cents,total_cents,due_date,customer_name,customer_phone,normalized_phone,created_at,updated_at)
         SELECT ?1,'ORD-'||?2||'-'||printf('%04d',(SELECT last_seq FROM order_number_sequences WHERE day_key=?2)),(SELECT id FROM customers WHERE normalized_phone=?3),'normal','web','active','exact',30000,10000,0,40000,?4,'王小明','0912345678',?3,?5,?5`,
      ).bind(id, dayKey, '+886912345678', dueDate, NOW),
    ]);

    await insertWithSeq(ord1, '261229', '2027-01-02');
    assert.deepEqual(
      { ...(await db.prepare('SELECT order_number,customer_id FROM orders WHERE id=?').bind(ord1).first()) },
      { order_number: 'ORD-261229-0001', customer_id: custId },
    );

    // Failed batch (invalid calendar date) must roll back sequence increment.
    await assert.rejects(() => insertWithSeq(ord2, '261229', '2026-02-30'), /CHECK/i);
    assert.equal((await db.prepare("SELECT last_seq FROM order_number_sequences WHERE day_key='261229'").first()).last_seq, 1);

    // Next valid order receives 0002 (no gap from failed batch).
    await insertWithSeq(ord2, '261229', '2028-02-29');
    assert.equal((await db.prepare('SELECT order_number FROM orders WHERE id=?').bind(ord2).first()).order_number, 'ORD-261229-0002');

    // Beyond 9999 naturally formats as 5 digits without collision.
    await db.prepare("UPDATE order_number_sequences SET last_seq=9999 WHERE day_key='261229'").run();
    await insertWithSeq(ordOverflow, '261229', '2027-01-06');
    assert.equal((await db.prepare('SELECT order_number FROM orders WHERE id=?').bind(ordOverflow).first()).order_number, 'ORD-261229-10000');
  } finally {
    db.close();
  }
});

test('amount_state, reship, calendar dates, and legacy_import constraints enforce invariants (N1/H2/M4/M10/M11)', async () => {
  const db = await setupMigratedDb();
  try {
    const ordParent = '22222222-2222-4222-8222-222222222210';
    const ordTotalOnly = '22222222-2222-4222-8222-222222222211';
    const ordReship = '33333333-3333-4333-8333-333333333310';
    const ordLegacy = '44444444-4444-4444-8444-444444444410';

    // Exact with negative adjustment (discount) succeeds when total >= 0.
    await db.prepare(
      `INSERT INTO orders(id,order_number,order_type,source,lifecycle_state,amount_state,subtotal_cents,shipping_cents,adjustment_cents,total_cents,due_date,customer_name,customer_phone,created_at,updated_at)
       VALUES(?,'ORD-261229-0010','normal','web','active','exact',30000,10000,-5000,35000,'2027-01-02','王小明','0912345678',?,?)`,
    ).bind(ordParent, NOW, NOW).run();

    // N1: normal order cannot use amount_state='unknown'.
    await assert.rejects(
      () => db.prepare(
        `INSERT INTO orders(id,order_number,order_type,source,lifecycle_state,amount_state,customer_name,customer_phone,created_at,updated_at)
         VALUES('77777777-7777-4777-8777-777777777701','ORD-BAD-UNK','normal','web','active','unknown','測試','0911111111',?,?)`,
      ).bind(NOW, NOW).run(),
      /CHECK/i,
    );

    // N1: total_only rejects non-null subtotal/shipping or non-zero adjustment.
    await assert.rejects(
      () => db.prepare(
        `INSERT INTO orders(id,order_number,order_type,source,lifecycle_state,amount_state,subtotal_cents,total_cents,customer_name,customer_phone,created_at,updated_at)
         VALUES('77777777-7777-4777-8777-777777777702','ORD-BAD-TOT','normal','sheet_import','active','total_only',10000,20000,'測試','0911111111',?,?)`,
      ).bind(NOW, NOW).run(),
      /CHECK/i,
    );

    // Valid total_only active old order (with blank-name fallback per N3) upgrades atomically to exact.
    await db.prepare(
      `INSERT INTO orders(id,order_number,legacy_order_number,order_type,source,inventory_authority,lifecycle_state,amount_state,total_cents,due_date,customer_name,customer_phone,legacy_raw_json,created_at,updated_at)
       VALUES(?,'LEG-O-10','ORD-010','normal','sheet_import','none','active','total_only',45000,'2027-01-03','（未填姓名）','0912345678','{"raw_name":""}',?,?)`,
    ).bind(ordTotalOnly, NOW, NOW).run();
    await db.prepare(
      `UPDATE orders SET amount_state='exact',subtotal_cents=45000,shipping_cents=0,adjustment_cents=0,revision=revision+1 WHERE id=?`,
    ).bind(ordTotalOnly).run();

    // M10: reship rejects COD and non-zero total, accepts zero non-COD.
    await assert.rejects(
      () => db.prepare(
        `INSERT INTO orders(id,order_number,parent_order_id,order_type,source,lifecycle_state,payment_method,amount_state,subtotal_cents,shipping_cents,adjustment_cents,total_cents,due_date,customer_name,customer_phone,created_at,updated_at)
         VALUES(?,'ORD-R-BAD',?,'reship','manual','active','貨到付款','exact',0,0,0,0,'2027-01-06','王小明','0912345678',?,?)`,
      ).bind(ordReship, ordParent, NOW, NOW).run(),
      /CHECK/i,
    );
    await db.prepare(
      `INSERT INTO orders(id,order_number,parent_order_id,order_type,source,lifecycle_state,payment_method,amount_state,subtotal_cents,shipping_cents,adjustment_cents,total_cents,due_date,customer_name,customer_phone,created_at,updated_at)
       VALUES(?,'ORD-R-001',?,'reship','manual','active','','exact',0,0,0,0,'2027-01-06','王小明','0912345678',?,?)`,
    ).bind(ordReship, ordParent, NOW, NOW).run();

    // H2/N2/Phase 0: legacy_import with unknown status, unknown amount, blank-time sentinel, and unique snapshot key.
    await db.prepare(
      `INSERT INTO orders(id,order_number,order_type,source,inventory_authority,lifecycle_state,archived_at,archived_by,status,amount_state,customer_name,customer_phone,legacy_import_key,created_at_precision,created_at,updated_at)
       VALUES(?,'LEG-C-12','legacy_import','legacy_import','none','archived',?,'migration','legacy_status_unknown','unknown','（未填姓名）','無效電話','snap1:customers:12','unknown','1970-01-01T00:00:00.000Z',?)`,
    ).bind(ordLegacy, NOW, NOW).run();

    // Re-importing same snapshot key must fail idempotently.
    await assert.rejects(
      () => db.prepare(
        `INSERT INTO orders(id,order_number,order_type,source,inventory_authority,lifecycle_state,archived_at,archived_by,status,amount_state,customer_name,customer_phone,legacy_import_key,created_at,updated_at)
         VALUES('44444444-4444-4444-8444-444444444499','LEG-C-12-DUP','legacy_import','legacy_import','none','archived',?,'migration','legacy_status_unknown','unknown','（未填姓名）','無效電話','snap1:customers:12',?,?)`,
      ).bind(NOW, NOW, NOW).run(),
      /UNIQUE/i,
    );

    // Non-legacy order cannot use legacy_status_unknown; legacy_import cannot be active.
    await assert.rejects(
      () => db.prepare(
        `INSERT INTO orders(id,order_number,order_type,source,lifecycle_state,status,amount_state,subtotal_cents,shipping_cents,total_cents,customer_name,customer_phone,created_at,updated_at)
         VALUES('77777777-7777-4777-8777-777777777704','ORD-BAD-ST','normal','web','active','legacy_status_unknown','exact',10000,0,10000,'測試','0911111111',?,?)`,
      ).bind(NOW, NOW).run(),
      /CHECK/i,
    );
    await assert.rejects(
      () => db.prepare(
        `INSERT INTO orders(id,order_number,order_type,source,lifecycle_state,status,amount_state,customer_name,customer_phone,created_at,updated_at)
         VALUES('77777777-7777-4777-8777-777777777705','LEG-ACT','legacy_import','legacy_import','active','legacy_status_unknown','unknown','','',?,?)`,
      ).bind(NOW, NOW).run(),
      /CHECK/i,
    );
  } finally {
    db.close();
  }
});

test('order_mutations guard aborts stale single & batch mutations, order_events supports batch ops, and FK RESTRICT blocks deletes (C1/C3/N5/N6/M3)', async () => {
  const db = await setupMigratedDb();
  try {
    const ord1 = '22222222-2222-4222-8222-222222222221';
    const ord2 = '22222222-2222-4222-8222-222222222222';
    const opSingleStale = '66666666-6666-4666-8666-666666666601';
    const opBatchStale = '66666666-6666-4666-8666-666666666602';
    const opBatchOk = '66666666-6666-4666-8666-666666666603';

    for (const [id, num, due] of [[ord1, 'ORD-261229-0021', '2027-01-02'], [ord2, 'ORD-261229-0022', null]]) {
      await db.prepare(
        `INSERT INTO orders(id,order_number,order_type,source,lifecycle_state,status,amount_state,subtotal_cents,shipping_cents,total_cents,due_date,customer_name,customer_phone,created_at,updated_at)
         VALUES(?,?,'normal','web','active','已出貨','exact',30000,10000,40000,?,'王小明','0912345678',?,?)`,
      ).bind(id, num, due, NOW, NOW).run();
    }

    // C1: single-order stale revision guard aborts the entire batch.
    await assert.rejects(
      () => db.batch([
        db.prepare(
          `INSERT INTO order_mutations(operation_id,order_id,kind,expected_revision,request_fingerprint,actor,result_json,created_at,guard)
           SELECT ?1,?2,'status',99,?3,'admin@test','{}',?4,CASE WHEN (SELECT revision FROM orders WHERE id=?2)=99 THEN 1 ELSE NULL END`,
        ).bind(opSingleStale, ord1, FP, NOW),
        db.prepare(`UPDATE orders SET status='取消訂單',revision=revision+1 WHERE id=?`).bind(ord1),
      ]),
      /NOT NULL|guard/i,
    );
    assert.equal((await db.prepare('SELECT status,revision FROM orders WHERE id=?').bind(ord1).first()).status, '已出貨');

    // N5: batch archive with one stale revision aborts all rows.
    const badBatch = JSON.stringify([{ id: ord1, expected_revision: 1 }, { id: ord2, expected_revision: 2 }]);
    await assert.rejects(
      () => db.batch([
        db.prepare(
          `INSERT INTO order_mutations(operation_id,order_id,kind,expected_revision,request_fingerprint,actor,result_json,created_at,guard)
           SELECT ?1,NULL,'archive_batch',NULL,?2,'admin@test','{}',?3,
           CASE WHEN (
             SELECT COUNT(*) FROM orders o JOIN json_each(?4) j
             ON o.id=json_extract(j.value,'$.id') AND o.revision=json_extract(j.value,'$.expected_revision')
             WHERE o.lifecycle_state='active' AND o.status IN ('已出貨','取消訂單')
           )=json_array_length(?4) THEN 1 ELSE NULL END`,
        ).bind(opBatchStale, FP, NOW, badBatch),
        db.prepare(`UPDATE orders SET lifecycle_state='archived',archived_at=?1,archived_by='admin@test',revision=revision+1 WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?2))`).bind(NOW, badBatch),
      ]),
      /NOT NULL|guard/i,
    );
    assert.equal((await db.prepare('SELECT lifecycle_state FROM orders WHERE id=?').bind(ord1).first()).lifecycle_state, 'active');

    // C3 + N5 + N6: valid batch archive writes multiple order_events under one operation_id, increments revision, and updates result_json.
    const okBatch = JSON.stringify([{ id: ord1, expected_revision: 1 }, { id: ord2, expected_revision: 1 }]);
    await db.batch([
      db.prepare(
        `INSERT INTO order_mutations(operation_id,order_id,kind,expected_revision,request_fingerprint,actor,result_json,created_at,guard)
         SELECT ?1,NULL,'archive_batch',NULL,?2,'admin@test','{}',?3,
         CASE WHEN (
           SELECT COUNT(*) FROM orders o JOIN json_each(?4) j
           ON o.id=json_extract(j.value,'$.id') AND o.revision=json_extract(j.value,'$.expected_revision')
           WHERE o.lifecycle_state='active' AND o.status IN ('已出貨','取消訂單')
         )=json_array_length(?4) THEN 1 ELSE NULL END`,
      ).bind(opBatchOk, FP, NOW, okBatch),
      db.prepare(`UPDATE orders SET lifecycle_state='archived',archived_at=?1,archived_by='admin@test',revision=revision+1 WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?2))`).bind(NOW, okBatch),
      db.prepare(`INSERT INTO order_events(id,order_id,operation_id,event_type,actor,changes_json,created_at) VALUES('55555555-5555-4555-8555-555555555501',?,?,'archived','admin@test','{"lifecycle_state":["active","archived"]}',?)`).bind(ord1, opBatchOk, NOW),
      db.prepare(`INSERT INTO order_events(id,order_id,operation_id,event_type,actor,changes_json,created_at) VALUES('55555555-5555-4555-8555-555555555502',?,?,'archived','admin@test','{"lifecycle_state":["active","archived"]}',?)`).bind(ord2, opBatchOk, NOW),
      db.prepare(`UPDATE order_mutations SET result_json='{"archived_count":2}' WHERE operation_id=?`).bind(opBatchOk),
    ]);

    assert.equal((await db.prepare('SELECT revision FROM orders WHERE id=?').bind(ord1).first()).revision, 2);
    assert.equal((await db.prepare('SELECT result_json FROM order_mutations WHERE operation_id=?').bind(opBatchOk).first()).result_json, '{"archived_count":2}');

    // Duplicate (operation_id, order_id, event_type) rejected.
    await assert.rejects(
      () => db.prepare(`INSERT INTO order_events(id,order_id,operation_id,event_type,actor,changes_json,created_at) VALUES('55555555-5555-4555-8555-555555555503',?,?,'archived','admin@test','{}',?)`).bind(ord1, opBatchOk, NOW).run(),
      /UNIQUE/i,
    );

    // M3: ON DELETE RESTRICT blocks deleting orders referenced by order_events.
    await assert.rejects(() => db.prepare('DELETE FROM orders WHERE id=?').bind(ord1).run(), /FOREIGN KEY/i);
  } finally {
    db.close();
  }
});

test('sheet_sync_state lease, backup_runs lifecycle, and core EXPLAIN QUERY PLAN index hits (H6/N7/M8/N12)', async () => {
  const db = await setupMigratedDb();
  try {
    // N7: INSERT OR IGNORE initializes singleton row; lease respects expiry and next_retry_at.
    await db.prepare('INSERT OR IGNORE INTO sheet_sync_state(id) VALUES(1)').run();
    const firstLease = await db.prepare(
      `UPDATE sheet_sync_state SET lease_token='tok-1',lease_until='2026-12-29T04:01:00.000Z',last_attempt_at=?1
       WHERE id=1 AND (lease_until IS NULL OR lease_until<?1) AND (next_retry_at IS NULL OR next_retry_at<=?1)`,
    ).bind(NOW).run();
    assert.equal(firstLease.meta.changes, 1);

    const competingLease = await db.prepare(
      `UPDATE sheet_sync_state SET lease_token='tok-2',lease_until='2026-12-29T04:02:00.000Z',last_attempt_at=?1
       WHERE id=1 AND (lease_until IS NULL OR lease_until<?1) AND (next_retry_at IS NULL OR next_retry_at<=?1)`,
    ).bind('2026-12-29T04:00:30.000Z').run();
    assert.equal(competingLease.meta.changes, 0);

    // M8: backup_runs running -> completed.
    await db.prepare(
      `INSERT INTO backup_runs(id,backup_key,manifest_key,scope,status,snapshot_revision_before,created_at)
       VALUES('88888888-8888-4888-8888-888888888801','backups/2026/52/r1','backups/2026/52/r1/manifest.json','weekly_full','running','v1',?)`,
    ).bind(NOW).run();
    await db.prepare(
      `UPDATE backup_runs SET status='completed',shard_count=12,snapshot_revision_after='v1',finished_at=? WHERE id='88888888-8888-4888-8888-888888888801'`,
    ).bind(NOW).run();

    // N12: verify all 6 core queries use their intended indexes.
    const planDetail = async (sql, ...binds) =>
      (await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...binds).all()).results.map((r) => r.detail).join(' | ');

    assert.match(
      await planDetail("SELECT id FROM orders WHERE lifecycle_state='active' AND (due_date IS NULL)=0 AND due_date BETWEEN '2027-01-01' AND '2027-01-07' ORDER BY due_date,created_at,id"),
      /SEARCH orders USING (COVERING )?INDEX idx_orders_active_due/,
    );
    assert.match(
      await planDetail("SELECT id FROM orders WHERE due_date IS NULL AND lifecycle_state='active' ORDER BY created_at DESC,id"),
      /USING (COVERING )?INDEX idx_orders_missing_due/,
    );
    assert.match(
      await planDetail('SELECT id FROM orders WHERE customer_id IS NULL ORDER BY created_at DESC,id'),
      /USING (COVERING )?INDEX idx_orders_unlinked_phone/,
    );
    assert.match(
      await planDetail('SELECT id FROM orders WHERE customer_id=? ORDER BY created_at DESC,id', '11111111-1111-4111-8111-111111111101'),
      /SEARCH orders USING (COVERING )?INDEX idx_orders_customer_time/,
    );
    assert.match(
      await planDetail('SELECT id FROM orders WHERE normalized_phone=? AND due_date=?', '+886912345678', '2027-01-02'),
      /SEARCH orders USING INDEX idx_orders_phone_due/,
    );
    assert.match(
      await planDetail('SELECT id FROM orders WHERE parent_order_id=?', '22222222-2222-4222-8222-222222222201'),
      /SEARCH orders USING INDEX idx_orders_parent/,
    );
  } finally {
    db.close();
  }
});
