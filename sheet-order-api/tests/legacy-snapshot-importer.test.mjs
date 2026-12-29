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
const vectors = JSON.parse(fs.readFileSync(path.join(apiRoot, 'tests/fixtures/phone-identity-vectors.json'), 'utf8'));

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lopokao-legacy-importer-test-'));
const entry = path.join(tempDir, 'entry.ts');
const bundle = path.join(tempDir, 'bundle.mjs');
fs.writeFileSync(
  entry,
  `export { normalizePhoneIdentity, tryNormalizePhoneIdentity, PhoneIdentityError } from ${JSON.stringify(path.join(apiRoot, 'src/services/PhoneIdentity.ts'))};\n`
  + `export { importLegacySnapshot } from ${JSON.stringify(path.join(apiRoot, 'src/services/LegacySnapshotImporter.ts'))};\n`,
);
await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  outfile: bundle,
  nodePaths: [path.join(apiRoot, 'node_modules')],
});
const { normalizePhoneIdentity, tryNormalizePhoneIdentity, PhoneIdentityError, importLegacySnapshot } = await import(pathToFileURL(bundle).href);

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

test('PhoneIdentity.ts matches every shared PHP/TS test vector (mobile + Taiwan landlines + invalid)', () => {
  for (const item of vectors.valid) {
    assert.equal(normalizePhoneIdentity(item.input), item.e164, `Expected ${item.input} -> ${item.e164}`);
    assert.equal(tryNormalizePhoneIdentity(item.input), item.e164);
  }
  for (const bad of vectors.invalid) {
    assert.throws(
      () => normalizePhoneIdentity(bad),
      (err) => err instanceof PhoneIdentityError && err.code === 'INVALID_PHONE_IDENTITY',
      `Expected invalid phone rejected: ${JSON.stringify(bad)}`,
    );
    assert.equal(tryNormalizePhoneIdentity(bad), null);
  }
});

test('dual-track frozen snapshot importer handles proofs, journals, landlines, Phase 0 edge cases, idempotency, and PII redaction', async () => {
  const db = await createMigratedDb();
  try {
    const uActiveExact = '11111111-1111-4111-8111-111111111101';
    const uActiveTotalOnly = '11111111-1111-4111-8111-111111111102';
    const uHistJournalShipped = '22222222-2222-4222-8222-222222222201';
    const uHistJournalCancelled = '22222222-2222-4222-8222-222222222202';
    const now = '2026-12-29T04:00:00.000Z';

    // Seed D1 order_inventory proof for uActiveExact (300 + 100 = 400) and cancelled historical proof for uHistJournalCancelled.
    const proofExact = {
      prices: { radish: { name: '原味蘿蔔糕', price: 150 } },
      quantities: { radish: 2 },
      allocations: { radish: 2 },
      historical: false,
      restored: false,
      shipping: 100,
    };
    await db.prepare('INSERT INTO order_inventory(order_id,proof,updated_at) VALUES(?,?,?)')
      .bind(uActiveExact, JSON.stringify(proofExact), now).run();

    const proofCancelled = {
      prices: { taro: { name: '芋頭粿', price: 200 } },
      quantities: { taro: 2 },
      allocations: {},
      historical: false,
      restored: true,
      shipping: 0,
    };
    await db.prepare('INSERT INTO order_inventory(order_id,proof,updated_at) VALUES(?,?,?)')
      .bind(uHistJournalCancelled, JSON.stringify(proofCancelled), now).run();

    const canaryPii = [
      'SECRET_CUST_ALPHA',
      '0912345678',
      '02-2345-6789',
      'SECRET_ADDR_999',
      'SECRET_NOTE_777',
      'SECRET_SOCIAL_888',
    ];

    const snapshot = {
      snapshot_id: 'snap_20261229_01',
      orders_rows: [
        ['訂單時間', '客戶姓名', '客戶電話', '配送方式', '地址', '到貨日期', '時段', '備註', '訂購商品', '總金額', '聯繫', '社群', '付款', '列號', '訂單狀態', '款項狀態', 'UUID', '歸檔'],
        // Row 2: active order with D1 proof -> exact
        ['2026-12-28 10:00:00', canaryPii[0], canaryPii[1], '宅配到府', canaryPii[3], '2027-01-02', '上午', canaryPii[4], '原味蘿蔔糕 x 2', '400', 'Line', canaryPii[5], '貨到付款', '1', '已抄單', '未收費', uActiveExact, ''],
        // Row 3: active order without proof, blank name fallback, landline, legacy status 待處理 -> total_only
        ['2026-12-28 11:00:00', '', canaryPii[2], '7-11門市', '7-11 西螺門市 123456', '2027-01-03', '下午', '', '芋頭粿 x 2', '400', '電話', '', '銀行轉帳', '2', '待處理', '已收費', uActiveTotalOnly, ''],
        // Row 4: R-column deleted -> skipped
        ['2026-12-20 09:00:00', '已刪', '0911111111', '宅配到府', '地址', '2026-12-26', '', '', '原味蘿蔔糕 x 1', '250', '', '', '貨到付款', '3', '已出貨', '已收費', '33333333-3333-4333-8333-333333333301', '2026-12-27'],
      ],
      customers_rows: [
        ['姓名', '電話', '取貨方式', '地址', '透過什麼聯繫賣家', '社交軟體名字', '訂單時間', '購買項目'], // 8-col header (col I has no header!)
        // Row 2: overlaps orders sheet by col I UUID -> skipped
        [canaryPii[0], canaryPii[1], '宅配到府', canaryPii[3], 'Line', canaryPii[5], '2026-12-28', '原味蘿蔔糕 x 2', uActiveExact],
        // Row 3: deleted historical order with UUID + journal (shipped) -> restored
        ['老客A', '0922333444', '宅配到府', '台中市西區1號', 'Line', 'old_a', '2026-11-10', '原味蘿蔔糕 x 3', uHistJournalShipped],
        // Row 4: deleted historical order with UUID + D1 proof (cancelled/restored) -> restored as 取消訂單 + exact
        ['老客B', '037-123456', '宅配到府', '苗栗縣1號', '電話', '', '2026-11-12', '芋頭粿 x 2', uHistJournalCancelled],
        // Row 5: Phase 0 contact-only row (both orderTime & items blank) -> customer upserted, no fake order!
        ['純建檔老客', '049-234-5678', '', '南投縣1號', 'Line', 'contact_only', '', ''],
        // Row 6: Phase 0 blank orderTime with items -> sentinel 1970-01-01 + precision unknown
        ['缺時間老客', '089-123456', '宅配到府', '台東縣1號', '', '', '', '原味蘿蔔糕 x 1'],
        // Row 7: Phase 0 blank items with orderTime -> 0 order_items, legacy_unparsed=0
        ['缺商品老客', '0933444555', '宅配到府', '高雄市1號', '', '', '2025-07-01', ''],
        // Row 8: pre-2026-09-30 no-UUID suspected overlap with orders sheet row 2 -> suspected_duplicates (not imported)
        [canaryPii[0], canaryPii[1], '宅配到府', canaryPii[3], 'Line', canaryPii[5], '2026-12-28', '原味蘿蔔糕 x 2'],
        // Row 9: invalid historical phone -> customer_id NULL, legacy_status_unknown
        ['壞電話老客', 'INVALID_PHONE', '宅配到府', '地址', '', '', '2025-06-01', '芋頭粿 x 1'],
      ],
      journals_by_uuid: {
        [uHistJournalShipped]: {
          id: uHistJournalShipped,
          created_at: '2026-11-10T02:15:00+08:00',
          data: { totalAmount: 450, preferredDate: '2026-11-14', paymentMethod: '貨到付款' },
          formatted: { status: '已出貨', payment_status: '已收費' },
        },
        [uHistJournalCancelled]: {
          id: uHistJournalCancelled,
          created_at: '2026-11-12T04:00:00+08:00',
          data: { totalAmount: 400, shipping: 0 },
        },
      },
    };

    // Dry-run writes nothing
    const dryReport = await importLegacySnapshot(db, snapshot, { dryRun: true, importedAt: now });
    assert.equal(dryReport.blocked, false);
    assert.equal(dryReport.orders_sheet.imported, 2);
    assert.equal((await db.prepare('SELECT COUNT(*) AS c FROM orders').first()).c, 0);

    // Real import
    const report = await importLegacySnapshot(db, snapshot, { dryRun: false, importedAt: now });
    assert.equal(report.blocked, false);
    assert.equal(report.orders_sheet.imported, 2);
    assert.equal(report.orders_sheet.exact_amount, 1);
    assert.equal(report.orders_sheet.total_only_amount, 1);
    assert.equal(report.customers_sheet.skipped_overlaps_orders, 1);
    assert.equal(report.customers_sheet.contact_only_customers, 1);
    assert.equal(report.customers_sheet.imported_legacy_orders, 5);
    assert.equal(report.customers_sheet.journal_restored, 2);
    assert.equal(report.customers_sheet.blank_time_sentinel, 1);
    assert.equal(report.customers_sheet.blank_items_no_lines, 1);
    assert.equal(report.suspected_duplicates.length, 1);
    assert.equal(report.suspected_duplicates[0].customer_row, 8);
    assert.deepEqual(report.active_item_quantities_by_product, { radish: 2, 芋頭粿: 2 });

    // Verify DB records
    const exactOrder = await db.prepare('SELECT amount_state,inventory_authority,subtotal_cents,shipping_cents,total_cents,admin_note FROM orders WHERE id=?').bind(uActiveExact).first();
    assert.equal(exactOrder.amount_state, 'exact');
    assert.equal(exactOrder.inventory_authority, 'd1_items');
    assert.equal(exactOrder.total_cents, 40000);
    assert.equal(exactOrder.admin_note, canaryPii[4]);

    const totalOnlyOrder = await db.prepare('SELECT amount_state,customer_name,normalized_phone,store_id,status FROM orders WHERE id=?').bind(uActiveTotalOnly).first();
    assert.equal(totalOnlyOrder.amount_state, 'total_only');
    assert.equal(totalOnlyOrder.customer_name, '（未填姓名）');
    assert.equal(totalOnlyOrder.normalized_phone, '+886223456789');
    assert.equal(totalOnlyOrder.store_id, '123456');
    assert.equal(totalOnlyOrder.status, '訂單確認中');

    const restoredShipped = await db.prepare('SELECT status,has_shipped,amount_state,total_cents,due_date FROM orders WHERE id=?').bind(uHistJournalShipped).first();
    assert.equal(restoredShipped.status, '已出貨');
    assert.equal(restoredShipped.has_shipped, 1);
    assert.equal(restoredShipped.amount_state, 'total_only');
    assert.equal(restoredShipped.total_cents, 45000);
    assert.equal(restoredShipped.due_date, '2026-11-14');

    const restoredCancelled = await db.prepare('SELECT status,stock_restored,amount_state,subtotal_cents,shipping_cents,total_cents,normalized_phone FROM orders WHERE id=?').bind(uHistJournalCancelled).first();
    assert.equal(restoredCancelled.status, '取消訂單');
    assert.equal(restoredCancelled.stock_restored, 1);
    assert.equal(restoredCancelled.amount_state, 'exact');
    assert.equal(restoredCancelled.total_cents, 40000);
    assert.equal(restoredCancelled.normalized_phone, '+88637123456');

    // Contact-only customer exists in customers with 0 orders
    const contactOnly = await db.prepare("SELECT id,latest_name FROM customers WHERE normalized_phone='+886492345678'").first();
    assert.equal(contactOnly.latest_name, '純建檔老客');
    assert.equal((await db.prepare('SELECT COUNT(*) AS c FROM orders WHERE customer_id=?').bind(contactOnly.id).first()).c, 0);

    // Blank-time order used sentinel 1970-01-01 + precision='unknown'
    const blankTimeOrder = await db.prepare("SELECT created_at,created_at_precision FROM orders WHERE normalized_phone='+88689123456'").first();
    assert.equal(blankTimeOrder.created_at, '1970-01-01T00:00:00.000Z');
    assert.equal(blankTimeOrder.created_at_precision, 'unknown');

    // Zero-PII report assertion
    const reportJson = JSON.stringify(report);
    for (const secret of canaryPii) {
      assert.equal(reportJson.includes(secret), false, `Report must never leak PII: ${secret}`);
    }

    // Re-running with the EXACT same snapshot_id is 100% idempotent (0 new inserts)
    const rerun = await importLegacySnapshot(db, snapshot, { dryRun: false, importedAt: now });
    assert.equal(rerun.orders_sheet.imported, 0);
    assert.equal(rerun.orders_sheet.skipped_already_imported, 2);
    assert.equal(rerun.customers_sheet.imported_legacy_orders, 0);
    assert.equal(rerun.customers_sheet.skipped_already_imported, 5);

    // N2 guard: importing with a DIFFERENT snapshot_id must be rejected!
    await assert.rejects(
      () => importLegacySnapshot(db, { ...snapshot, snapshot_id: 'snap_20261230_02' }, { dryRun: false }),
      /CROSS_SNAPSHOT_IMPORT_BLOCKED/,
    );
  } finally {
    db.close();
  }
});

test('unparseable active order amount quarantines and blocks entire import with zero writes (N3)', async () => {
  const db = await createMigratedDb();
  try {
    const report = await importLegacySnapshot(
      db,
      {
        snapshot_id: 'snap_bad_amount',
        orders_rows: [
          ['訂單時間', '客戶姓名', '客戶電話', '配送方式', '地址', '到貨日期', '時段', '備註', '訂購商品', '總金額', '聯繫', '社群', '付款', '列號', '訂單狀態', '款項狀態', 'UUID', '歸檔'],
          ['2026-12-28 10:00:00', '張三', '0912345678', '宅配到府', '地址', '2027-01-02', '', '', '原味蘿蔔糕 x 1', '待補金額', '', '', '貨到付款', '1', '訂單確認中', '', '11111111-1111-4111-8111-111111111199', ''],
        ],
        customers_rows: [['姓名', '電話', '訂單時間', '購買項目']],
      },
      { dryRun: false },
    );
    assert.equal(report.blocked, true);
    assert.deepEqual(report.quarantined_orders, [{ sheet: 'orders', row: 2, reason: 'unparseable_or_empty_amount' }]);
    assert.equal((await db.prepare('SELECT COUNT(*) AS c FROM orders').first()).c, 0);
    assert.equal((await db.prepare('SELECT COUNT(*) AS c FROM customers').first()).c, 0);
  } finally {
    db.close();
  }
});
