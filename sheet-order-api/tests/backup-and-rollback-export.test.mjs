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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lopokao-backup-rollback-test-'));
const entry = path.join(tempDir, 'entry.ts');
const bundle = path.join(tempDir, 'bundle.mjs');
fs.writeFileSync(
  entry,
  `export * from ${JSON.stringify(path.join(apiRoot, 'src/services/OrderBackupService.ts'))};\n`
  + `export * from ${JSON.stringify(path.join(apiRoot, 'src/services/EmergencySheetExport.ts'))};\n`
  + `export { OrderColumn } from ${JSON.stringify(path.join(apiRoot, 'src/services/OrderContract.ts'))};\n`,
);
await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  outfile: bundle,
  nodePaths: [path.join(apiRoot, 'node_modules')],
});
const {
  AUTHORITATIVE_BACKUP_TABLES,
  computeSnapshotRevision,
  runOrderBackup,
  restoreOrderBackup,
  exportD1ToSheet1,
  OrderColumn,
} = await import(pathToFileURL(bundle).href);

test.after(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function createMigratedDb() {
  const db = createSQLiteTestDatabase();
  await db.prepare('PRAGMA foreign_keys = ON').run();
  for (const file of ['0001_catalog.sql', '0002_order_operations.sql', '0003_orders_customers.sql']) {
    const raw = fs.readFileSync(path.join(apiRoot, 'migrations', file), 'utf8');
    for (const sql of raw.split(/;\s*(?=CREATE |$)/).filter((s) => s.trim())) {
      await db.prepare(sql).run();
    }
  }
  return db;
}

function createMemoryR2Bucket() {
  const store = new Map();
  return {
    store,
    async put(key, value) {
      store.set(key, typeof value === 'string' ? value : new TextDecoder().decode(value));
    },
    async get(key) {
      if (!store.has(key)) return null;
      const text = store.get(key);
      return {
        async text() { return text; },
        async arrayBuffer() { return new TextEncoder().encode(text).buffer; },
      };
    },
    async delete(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
  };
}

async function seedAuthoritativeData(db) {
  const t0 = '2026-12-28T02:30:45.000Z'; // 2026-12-28 10:30:45 Asia/Taipei
  const t1 = '2026-12-29T01:00:00.000Z'; // 2026-12-29 09:00:00 Asia/Taipei
  const fp = 'a'.repeat(64);
  const custKeep = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  const custRedact = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  const ordNormal = '11111111-1111-4111-8111-111111111101';
  const ordReship = '11111111-1111-4111-8111-111111111102';
  const ordNoDate = '11111111-1111-4111-8111-111111111103';
  const ordArchived = '11111111-1111-4111-8111-111111111104';
  const ordLegacy = '11111111-1111-4111-8111-111111111105';
  const op1 = '99999999-9999-4999-8999-999999999901';
  const ev1 = '88888888-8888-4888-8888-888888888801';

  await db.batch([
    db.prepare('INSERT INTO catalog_state(id,revision,payload,updated_at,write_ready) VALUES(1,5,?,?,1)')
      .bind('{"products":[]}', t0),
    db.prepare('INSERT INTO catalog_mutations(id,expected_revision,payload,kind,actor,details,created_at,guard) VALUES(?,4,?,?,?,?,?,1)')
      .bind('cm-1', '{}', 'update', 'admin', '{}', t0),
    db.prepare('INSERT INTO stock_reservations(id,fingerprint,quantities,snapshot,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
      .bind('res-1', fp, '{"radish":2}', '{}', 'confirmed', t0, t0),
    db.prepare('INSERT INTO order_operations(id,order_id,expected_hash,fingerprint,actor,kind,before_fields,after_fields,phase,result,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind('oop-1', ordNormal, fp, fp, 'admin', 'status', '{}', '{}', 'completed', '{}', t0, t0),
    db.prepare('INSERT INTO order_operation_effects(operation_id,effect,actor,reason,created_at) VALUES(?,?,?,?,?)')
      .bind('oop-1', 'completed', 'admin', 'ok', t0),
    db.prepare('INSERT INTO order_inventory(order_id,proof,updated_at) VALUES(?,?,?)')
      .bind(ordNormal, '{"prices":{},"quantities":{},"allocations":{},"historical":false,"restored":false,"shipping":0}', t0),
    db.prepare('INSERT INTO customers(id,revision,normalized_phone,display_phone,latest_name,contact_method,social_account,line_user_id,tags,internal_note,created_at,updated_at) VALUES(?,1,?,?,?,?,?,?,?, ?,?,?)')
      .bind(custKeep, '+886912345678', '0912345678', '王小明', 'Line', '@ming', null, '["VIP"]', '常客', t0, t0),
    db.prepare('INSERT INTO customers(id,revision,normalized_phone,display_phone,latest_name,contact_method,social_account,line_user_id,tags,internal_note,created_at,updated_at) VALUES(?,2,?,?,?,?,?,?,?, ?,?,?)')
      .bind(custRedact, '+886223456789', '02-2345-6789', '林保密', '電話', '', null, '[]', '敏感客', t0, t0),
    db.prepare('INSERT INTO order_number_sequences(day_key,last_seq,updated_at) VALUES(?,3,?)').bind('261228', t0),
    // Normal active 7-11 order (with store_id not yet suffixed in delivery_address + formula injection attempt in note)
    db.prepare(
      `INSERT INTO orders(
        id,order_number,legacy_order_number,revision,customer_id,parent_order_id,order_type,source,inventory_authority,
        lifecycle_state,archived_at,archived_by,status,payment_method,payment_status,amount_state,
        subtotal_cents,shipping_cents,adjustment_cents,total_cents,due_date,legacy_due_date_raw,
        delivery_method,delivery_address,delivery_time,store_id,store_name,store_address,
        customer_name,customer_phone,normalized_phone,contact_method,social_account,customer_note,admin_note,
        items_summary,legacy_unparsed,has_shipped,stock_restored,request_fingerprint,legacy_import_key,legacy_raw_json,
        created_at_precision,created_at,updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      ordNormal, 'ORD-261228-0001', '', 1, custKeep, null, 'normal', 'web', 'd1_items',
      'active', null, null, '已出貨', '貨到付款', '未收費', 'exact',
      30050, 10000, 0, 40050, '2027-01-02', '',
      '7-11門市', '7-11 西螺門市', '上午', '123456', '西螺門市', '雲林縣西螺鎮',
      '=王小明', "'0912345678", '+886912345678', 'Line', '=SUM(1,1)', '+快點送', '管理備註',
      '原味蘿蔔糕 x 2', 0, 1, 0, fp, null, null,
      'ms', t0, t0,
    ),
    // Zero-dollar reship order referencing ordNormal (inserted after parent)
    db.prepare(
      `INSERT INTO orders(
        id,order_number,legacy_order_number,revision,customer_id,parent_order_id,order_type,source,inventory_authority,
        lifecycle_state,archived_at,archived_by,status,payment_method,payment_status,amount_state,
        subtotal_cents,shipping_cents,adjustment_cents,total_cents,due_date,legacy_due_date_raw,
        delivery_method,delivery_address,delivery_time,store_id,store_name,store_address,
        customer_name,customer_phone,normalized_phone,contact_method,social_account,customer_note,admin_note,
        items_summary,legacy_unparsed,has_shipped,stock_restored,request_fingerprint,legacy_import_key,legacy_raw_json,
        created_at_precision,created_at,updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      ordReship, 'ORD-261229-0001', '', 1, custKeep, ordNormal, 'reship', 'manual', 'd1_items',
      'active', null, null, '訂單確認中', '銀行轉帳', '已收費', 'exact',
      0, 0, 0, 0, '2027-01-06', '',
      '宅配到府', '台中市西區1號', '下午', '', '', '',
      '王小明', '0912345678', '+886912345678', 'Line', '@ming', '', '漏寄補寄',
      '芋頭粿 x 1', 0, 0, 0, fp, null, null,
      'ms', t1, t1,
    ),
    // Active order with missing due_date (also the target for N11 redaction test)
    db.prepare(
      `INSERT INTO orders(
        id,order_number,legacy_order_number,revision,customer_id,parent_order_id,order_type,source,inventory_authority,
        lifecycle_state,archived_at,archived_by,status,payment_method,payment_status,amount_state,
        subtotal_cents,shipping_cents,adjustment_cents,total_cents,due_date,legacy_due_date_raw,
        delivery_method,delivery_address,delivery_time,store_id,store_name,store_address,
        customer_name,customer_phone,normalized_phone,contact_method,social_account,customer_note,admin_note,
        items_summary,legacy_unparsed,has_shipped,stock_restored,request_fingerprint,legacy_import_key,legacy_raw_json,
        created_at_precision,created_at,updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      ordNoDate, 'ORD-261229-0002', '12', 1, custRedact, null, 'normal', 'manual', 'd1_items',
      'active', null, null, '已抄單', '銀行轉帳', '待轉帳', 'exact',
      20000, 10000, 0, 30000, null, '',
      '宅配到府', '台北市信義區100號', '', '', '', '',
      '林保密', '02-2345-6789', '+886223456789', '電話', '', '個人隱私備註', '內部備註',
      '原味蘿蔔糕 x 1', 0, 0, 0, fp, null, '{"secret":"yes"}',
      'ms', t1, t1,
    ),
    // Archived normal order updated after t1 (included by scope="since")
    db.prepare(
      `INSERT INTO orders(
        id,order_number,legacy_order_number,revision,customer_id,parent_order_id,order_type,source,inventory_authority,
        lifecycle_state,archived_at,archived_by,status,payment_method,payment_status,amount_state,
        subtotal_cents,shipping_cents,adjustment_cents,total_cents,due_date,legacy_due_date_raw,
        delivery_method,delivery_address,delivery_time,store_id,store_name,store_address,
        customer_name,customer_phone,normalized_phone,contact_method,social_account,customer_note,admin_note,
        items_summary,legacy_unparsed,has_shipped,stock_restored,request_fingerprint,legacy_import_key,legacy_raw_json,
        created_at_precision,created_at,updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      ordArchived, 'ORD-261228-0002', '', 2, custKeep, null, 'normal', 'web', 'd1_items',
      'archived', t1, 'admin@example.com', '已出貨', '銀行轉帳', '已收費', 'exact',
      50000, 0, 0, 50000, '2026-12-30', '',
      '門市取貨', '', '', '', '', '',
      '王小明', '0912345678', '+886912345678', 'Line', '@ming', '', '',
      '原味蘿蔔糕 x 3', 0, 1, 0, fp, null, null,
      'ms', t0, t1,
    ),
    // Archived legacy_import row (excluded from default scope="since" / "all" unless requested)
    db.prepare(
      `INSERT INTO orders(
        id,order_number,legacy_order_number,revision,customer_id,parent_order_id,order_type,source,inventory_authority,
        lifecycle_state,archived_at,archived_by,status,payment_method,payment_status,amount_state,
        subtotal_cents,shipping_cents,adjustment_cents,total_cents,due_date,legacy_due_date_raw,
        delivery_method,delivery_address,delivery_time,store_id,store_name,store_address,
        customer_name,customer_phone,normalized_phone,contact_method,social_account,customer_note,admin_note,
        items_summary,legacy_unparsed,has_shipped,stock_restored,request_fingerprint,legacy_import_key,legacy_raw_json,
        created_at_precision,created_at,updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      ordLegacy, 'LEG-C-99', '', 1, custKeep, null, 'legacy_import', 'legacy_import', 'none',
      'archived', t0, 'legacy_import', 'legacy_status_unknown', '', '', 'unknown',
      null, null, 0, null, null, '',
      '宅配到府', '舊地址', '', '', '', '',
      '王小明', '0912345678', '+886912345678', '', '', '', '',
      '舊品項 x 1', 0, 0, 0, null, 'snap_1:customers:99', '{}',
      'unknown', '1970-01-01T00:00:00.000Z', t1,
    ),
    db.prepare('INSERT INTO order_items(order_id,product_id,product_name,unit_price_cents,quantity,allocated_quantity,sort_order) VALUES(?,?,?,?,?,?,?)')
      .bind(ordNormal, 'radish', '原味蘿蔔糕', 15025, 2, 2, 0),
    db.prepare('INSERT INTO order_items(order_id,product_id,product_name,unit_price_cents,quantity,allocated_quantity,sort_order) VALUES(?,?,?,?,?,?,?)')
      .bind(ordReship, 'taro', '芋頭粿', 0, 1, 1, 0),
    db.prepare('INSERT INTO order_mutations(operation_id,order_id,kind,expected_revision,request_fingerprint,actor,result_json,created_at,guard) VALUES(?,?,?,?,?,?,?,?,1)')
      .bind(op1, ordNormal, 'create', null, fp, 'web', '{"order_number":"ORD-261228-0001"}', t0),
    db.prepare('INSERT INTO order_events(id,order_id,operation_id,event_type,actor,reason,changes_json,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .bind(ev1, ordNormal, op1, 'created', 'web', '', '{"status":"已出貨"}', t0),
    // Operational tables that MUST be excluded from backup shards and revision stamps
    db.prepare('INSERT INTO sheet_sync_state(id,desired_version,synced_version) VALUES(1,10,9)'),
    db.prepare('INSERT INTO order_write_lease(id,token,expires_at) VALUES(1,?,?)').bind('tok', 1999999999),
    db.prepare('INSERT INTO admin_request_limits(identity,bucket,window_start,count) VALUES(?,?,?,?)').bind('a@b', 'orders', 1, 5),
  ]);

  return { t0, t1, custKeep, custRedact, ordNormal, ordReship, ordNoDate, ordArchived, ordLegacy };
}

test('R2 sharded NDJSON backup covers all 12 tables, excludes sheet_sync_state, verifies SHA-256, restores cleanly, and replays N11 redactions', async () => {
  const srcDb = await createMigratedDb();
  const dstDb = await createMigratedDb();
  const bucket = createMemoryR2Bucket();
  try {
    const ids = await seedAuthoritativeData(srcDb);

    // Public bucket guard
    await assert.rejects(
      () => runOrderBackup(srcDb, bucket, { bucketName: 'lopokao-product-images' }),
      /FORBIDDEN_PUBLIC_BACKUP_BUCKET/,
    );

    // Revision stamp ignores sheet_sync_state changes but reacts to customers.revision (N8)
    const rev1 = await computeSnapshotRevision(srcDb);
    await srcDb.prepare('UPDATE sheet_sync_state SET desired_version = 99 WHERE id = 1').run();
    const revAfterSyncState = await computeSnapshotRevision(srcDb);
    assert.equal(revAfterSyncState, rev1);

    await srcDb.prepare('UPDATE customers SET revision = revision + 1 WHERE id = ?').bind(ids.custKeep).run();
    const revAfterCustomerEdit = await computeSnapshotRevision(srcDb);
    assert.notEqual(revAfterCustomerEdit, rev1);

    // Run sharded backup with small maxShardBytes (512 bytes) to force multi-part shards on orders
    const backup = await runOrderBackup(srcDb, bucket, {
      scope: 'weekly_full',
      now: new Date('2026-12-29T04:00:00.000Z'),
      maxShardBytes: 512,
      pageSize: 2,
      bucketName: 'lopokao-order-backups-private',
    });

    assert.equal(backup.success, true);
    assert.equal(backup.attempts, 1);
    assert.equal(backup.snapshot_revision_before, backup.snapshot_revision_after);
    assert.match(backup.backup_key, /^backups\/2026\/53\/[0-9a-f-]{36}\/$/);
    assert.match(backup.manifest_key, /^backups\/2026\/53\/[0-9a-f-]{36}\/manifest\.json$/);
    assert.equal(backup.sha256.length, 64);
    assert.ok(backup.shard_count > 12, `Expected multi-part sharding, got ${backup.shard_count}`);

    // Verify manifest excludes sheet_sync_state & operational tables
    const manifest = JSON.parse(bucket.store.get(backup.manifest_key));
    assert.deepEqual(manifest.tables, [...AUTHORITATIVE_BACKUP_TABLES]);
    assert.equal(manifest.tables.includes('sheet_sync_state'), false);
    assert.equal(manifest.tables.includes('backup_runs'), false);
    const orderShards = manifest.shards.filter((s) => s.table === 'orders');
    assert.ok(orderShards.length >= 2, 'Expected orders table split into multiple NDJSON shards');

    // Verify backup_runs table row
    const runRow = await srcDb.prepare('SELECT status,shard_count,sha256,snapshot_revision_before,snapshot_revision_after FROM backup_runs WHERE id=?')
      .bind(backup.run_id).first();
    assert.equal(runRow.status, 'completed');
    assert.equal(runRow.shard_count, backup.shard_count);
    assert.equal(runRow.sha256, backup.sha256);
    assert.equal(runRow.snapshot_revision_before, runRow.snapshot_revision_after);

    // Verify-only mode does not write to dstDb
    const verifyOnly = await restoreOrderBackup(dstDb, bucket, backup.manifest_key, {
      verifyOnly: true,
      expectedManifestSha256: backup.sha256,
    });
    assert.equal(verifyOnly.verified_shards, backup.shard_count);
    assert.equal((await dstDb.prepare('SELECT COUNT(*) AS c FROM orders').first()).c, 0);

    // Real restore + N11 redaction replay for ordNoDate (and its sole owner custRedact)
    const restored = await restoreOrderBackup(dstDb, bucket, backup.manifest_key, {
      expectedManifestSha256: backup.sha256,
      redactionReplayList: [
        { order_id: ids.ordNoDate, customer_id: ids.custRedact, redacted_at: '2026-12-30T00:00:00.000Z' },
      ],
    });
    assert.equal(restored.restored_rows.orders, 5);
    assert.equal(restored.restored_rows.customers, 2);
    assert.equal(restored.redactions_applied, 1);
    assert.equal(restored.deleted_orphan_customers, 1);

    // Confirm restored parent-child reship intact & redacted order scrubbed + orphan customer removed
    const reshipRow = await dstDb.prepare('SELECT parent_order_id,total_cents FROM orders WHERE id=?').bind(ids.ordReship).first();
    assert.equal(reshipRow.parent_order_id, ids.ordNormal);
    assert.equal(reshipRow.total_cents, 0);

    const scrubbed = await dstDb.prepare('SELECT customer_id,customer_name,customer_phone,normalized_phone,delivery_address,admin_note,legacy_raw_json FROM orders WHERE id=?')
      .bind(ids.ordNoDate).first();
    assert.equal(scrubbed.customer_id, null);
    assert.equal(scrubbed.customer_name, '[已去識別化]');
    assert.equal(scrubbed.customer_phone, '[已去識別化]');
    assert.equal(scrubbed.normalized_phone, null);
    assert.equal(scrubbed.delivery_address, '');
    assert.equal(scrubbed.admin_note, '');
    assert.equal(scrubbed.legacy_raw_json, null);

    assert.equal(await dstDb.prepare('SELECT id FROM customers WHERE id=?').bind(ids.custRedact).first(), null);
    assert.notEqual(await dstDb.prepare('SELECT id FROM customers WHERE id=?').bind(ids.custKeep).first(), null);

    // Tamper detection: corrupt 1 shard byte -> restore rejects before writing anything
    const tamperedDb = await createMigratedDb();
    try {
      const targetShardKey = orderShards[0].key;
      bucket.store.set(targetShardKey, `${bucket.store.get(targetShardKey)} `);
      await assert.rejects(
        () => restoreOrderBackup(tamperedDb, bucket, backup.manifest_key),
        /BACKUP_INTEGRITY_ERROR/,
      );
      assert.equal((await tamperedDb.prepare('SELECT COUNT(*) AS c FROM orders').first()).c, 0);
    } finally {
      tamperedDb.close();
    }
  } finally {
    srcDb.close();
    dstDb.close();
  }
});

test('backup detects concurrent writes via snapshot revision drift, retries cleanly, and fails after maxRetries', async () => {
  const db = await createMigratedDb();
  const bucket = createMemoryR2Bucket();
  try {
    const ids = await seedAuthoritativeData(db);

    // Case A: concurrent write on attempt 1 only -> attempt 1 fails & cleans up, attempt 2 succeeds
    const retryOk = await runOrderBackup(db, bucket, {
      maxRetries: 3,
      onAfterTableExport: async (table, attempt) => {
        if (attempt === 1 && table === 'customers') {
          await db.prepare('UPDATE customers SET revision = revision + 1 WHERE id = ?').bind(ids.custKeep).run();
        }
      },
    });
    assert.equal(retryOk.success, true);
    assert.equal(retryOk.attempts, 2);
    const failedCount = (await db.prepare("SELECT COUNT(*) AS c FROM backup_runs WHERE status='failed'").first()).c;
    const okCount = (await db.prepare("SELECT COUNT(*) AS c FROM backup_runs WHERE status='completed'").first()).c;
    assert.equal(failedCount, 1);
    assert.equal(okCount, 1);

    // Case B: persistent concurrent writes exhaust maxRetries -> returns success=false & leaves no manifest
    const bucket2 = createMemoryR2Bucket();
    const retryFail = await runOrderBackup(db, bucket2, {
      maxRetries: 2,
      onAfterTableExport: async (table) => {
        if (table === 'orders') {
          await db.prepare('UPDATE orders SET revision = revision + 1 WHERE id = ?').bind(ids.ordNormal).run();
        }
      },
    });
    assert.equal(retryFail.success, false);
    assert.equal(retryFail.attempts, 2);
    assert.match(retryFail.error_message, /SNAPSHOT_REVISION_DRIFT/);
    assert.equal(bucket2.store.size, 0, 'Abandoned shards and manifest must not remain in R2 on failed runs');
  } finally {
    db.close();
  }
});

test('D1 -> Sheet1 emergency export preserves 18-column contract, Taipei time, formula safety, 7-11 store_id, reship tag, and since scope', async () => {
  const db = await createMigratedDb();
  try {
    const ids = await seedAuthoritativeData(db);

    const activeExport = await exportD1ToSheet1(db, { scope: 'active' });
    assert.equal(activeExport.summary.total_orders, 3);
    assert.equal(activeExport.summary.active_orders, 3);
    assert.equal(activeExport.summary.archived_orders, 0);
    assert.equal(activeExport.summary.reship_orders, 1);
    assert.equal(activeExport.summary.missing_due_date_orders, 1);
    assert.equal(activeExport.summary.total_amount_cents, 70050);

    // Summary must never contain PII
    const summaryJson = JSON.stringify(activeExport.summary);
    assert.equal(summaryJson.includes('王小明'), false);
    assert.equal(summaryJson.includes('0912345678'), false);
    assert.equal(summaryJson.includes('林保密'), false);

    // Ordering: dated active orders first (2027-01-02, 2027-01-06), missing due_date last
    assert.equal(activeExport.rows.length, 3);
    const [rNormal, rReship, rNoDate] = activeExport.rows;

    // Row 0: normal 7-11 order
    assert.equal(rNormal.length, 18);
    assert.equal(rNormal[OrderColumn.timestamp], '2026-12-28 10:30:45');
    assert.equal(rNormal[OrderColumn.customerName], "'=王小明");
    assert.equal(rNormal[OrderColumn.phone], "'0912345678"); // single apostrophe, not doubled
    assert.equal(rNormal[OrderColumn.address], '7-11 西螺門市 123456'); // suffixed with 6-digit store_id
    assert.equal(rNormal[OrderColumn.preferredDate], '2027-01-02');
    assert.equal(rNormal[OrderColumn.notes], "'+快點送 | [管理] 管理備註");
    assert.equal(rNormal[OrderColumn.items], '原味蘿蔔糕 x 2');
    assert.equal(rNormal[OrderColumn.totalAmount], '400.5');
    assert.equal(rNormal[OrderColumn.socialAccount], "'=SUM(1,1)");
    assert.equal(rNormal[OrderColumn.legacyRow], 'ORD-261228-0001');
    assert.equal(rNormal[OrderColumn.status], '已出貨');
    assert.equal(rNormal[OrderColumn.uuid], ids.ordNormal);
    assert.equal(rNormal[OrderColumn.archivedAt], '');

    // Row 1: zero-dollar reship order
    assert.equal(rReship[OrderColumn.totalAmount], '0');
    assert.equal(rReship[OrderColumn.notes], '[補寄原單:ORD-261228-0001] | 漏寄補寄');
    assert.equal(rReship[OrderColumn.items], '芋頭粿 x 1');
    assert.equal(rReship[OrderColumn.uuid], ids.ordReship);

    // Row 2: missing due_date order with landline & legacy_order_number
    assert.equal(rNoDate[OrderColumn.preferredDate], '');
    assert.equal(rNoDate[OrderColumn.phone], "'02-2345-6789");
    assert.equal(rNoDate[OrderColumn.legacyRow], '12');
    assert.equal(rNoDate[OrderColumn.items], '原味蘿蔔糕 x 1'); // falls back to items_summary

    // CSV includes UTF-8 BOM and header + 3 data rows
    assert.equal(activeExport.csv.startsWith('\uFEFF訂單時間,客戶姓名,客戶電話,'), true);

    // scope="since" captures archived normal orders updated >= since, while excluding legacy_import by default
    const sinceExport = await exportD1ToSheet1(db, { scope: 'since', since: ids.t1 });
    const sinceIds = sinceExport.rows.map((r) => r[OrderColumn.uuid]);
    assert.equal(sinceIds.includes(ids.ordArchived), true);
    assert.equal(sinceIds.includes(ids.ordReship), true);
    assert.equal(sinceIds.includes(ids.ordNoDate), true);
    assert.equal(sinceIds.includes(ids.ordLegacy), false);
    const archivedRow = sinceExport.rows.find((r) => r[OrderColumn.uuid] === ids.ordArchived);
    assert.equal(archivedRow[OrderColumn.archivedAt], '2026-12-29 09:00:00');

    // includeLegacyImport=true includes legacy_import with blank sentinel timestamp and blank unknown status
    const sinceWithLegacy = await exportD1ToSheet1(db, { scope: 'since', since: ids.t1, includeLegacyImport: true });
    const legacyRow = sinceWithLegacy.rows.find((r) => r[OrderColumn.uuid] === ids.ordLegacy);
    assert.ok(legacyRow);
    assert.equal(legacyRow[OrderColumn.timestamp], '');
    assert.equal(legacyRow[OrderColumn.status], '');
  } finally {
    db.close();
  }
});
