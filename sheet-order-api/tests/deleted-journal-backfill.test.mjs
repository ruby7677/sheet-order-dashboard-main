import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSQLiteTestDatabase } from './sqlite-d1-adapter.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(path.join(root, 'node_modules', 'wrangler', 'package.json'));
const tempBase = path.resolve(os.tmpdir());
const tempDir = fs.mkdtempSync(path.join(tempBase, 'lopokao-deleted-journal-backfill-'));
const tempPrefix = (tempBase.endsWith(path.sep) ? tempBase : tempBase + path.sep).toLowerCase();
if (!path.resolve(tempDir).toLowerCase().startsWith(tempPrefix)) throw new Error('Unsafe temporary directory');

const bundle = path.join(tempDir, 'backfill-test-bundle.mjs');
const entry = path.join(tempDir, 'backfill-test-entry.ts');
let db;

try {
  fs.writeFileSync(entry, `export * from ${JSON.stringify(path.join(root, 'src/services/DeletedJournalBackfill.ts'))};`);
  require('esbuild').buildSync({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    nodePaths: [path.join(root, 'node_modules')],
  });
  const { backfillDeletedJournals, canAutoBackfillDeletedJournals } = await import(pathToFileURL(bundle).href);

  db = createSQLiteTestDatabase();
  try {
    for (const file of ['0001_catalog.sql', '0002_order_operations.sql']) {
      const s = fs.readFileSync(path.join(root, 'migrations', file), 'utf8');
      for (const sql of s.split(/;\s*(?=CREATE |$)/).filter(part => part.trim())) {
        await db.prepare(sql).run();
      }
    }

    const insertOp = async (orderId, kind, phase) => {
      const ts = new Date().toISOString();
      await db
        .prepare('INSERT INTO order_operations(id,order_id,expected_hash,fingerprint,actor,kind,before_fields,after_fields,phase,result,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(crypto.randomUUID(), orderId, 'a'.repeat(64), 'b'.repeat(64), 'admin@example.invalid', kind, '{}', '{}', phase, '{}', ts, ts)
        .run();
    };

    assert.equal(canAutoBackfillDeletedJournals(' Admin@Example.invalid , other@example.invalid ', 'admin@example.invalid'), true);
    assert.equal(canAutoBackfillDeletedJournals('other@example.invalid', 'readonly@example.invalid'), false);
    assert.equal(canAutoBackfillDeletedJournals(undefined, 'admin@example.invalid'), false);

    // 1. 沒有候選時不查 D1，不觸發結案
    let sqlQueries = 0;
    const spyDb = {
      prepare: sql => {
        sqlQueries += 1;
        return db.prepare(sql);
      },
    };
    const closedNoCandidate = [];
    const noCandidateResult = await backfillDeletedJournals({
      db: spyDb,
      items: [
        { order_id: 'ord-primary-true', primary_present: true, phase: 'order_written' },
        { order_id: 'ord-other-phase', primary_present: false, phase: 'completed' },
      ],
      close: async id => { closedNoCandidate.push(id); },
    });
    assert.equal(sqlQueries, 0, 'No D1 query when there are no eligible candidates');
    assert.deepEqual(closedNoCandidate, []);
    assert.deepEqual(noCandidateResult, { attempted: 0, closed: 0, refetch: false });

    // 2. 沒有已完成刪除紀錄（含 kind='delete' 但 phase='pending'、或 kind!='delete' phase='completed'）不結案
    const pendingDeleteId = crypto.randomUUID();
    const completedUpdateId = crypto.randomUUID();
    const missingJournalId = crypto.randomUUID();
    await insertOp(pendingDeleteId, 'delete', 'pending');
    await insertOp(completedUpdateId, 'status', 'completed');
    const closedUnmatched = [];
    const unmatchedResult = await backfillDeletedJournals({
      db,
      items: [
        { order_id: pendingDeleteId, primary_present: false, phase: 'order_written' },
        { order_id: completedUpdateId, primary_present: false, phase: 'order_written' },
        { order_id: missingJournalId, primary_present: false, phase: 'order_written' },
      ],
      close: async id => { closedUnmatched.push(id); },
    });
    assert.deepEqual(closedUnmatched, []);
    assert.deepEqual(unmatchedResult, { attempted: 0, closed: 0, refetch: false });

    // 3. 最多補結 3 筆，且非候選項目不會被結案
    const id1 = crypto.randomUUID();
    const id2 = crypto.randomUUID();
    const id3 = crypto.randomUUID();
    const id4 = crypto.randomUUID();
    const nonCandidateCompleted = crypto.randomUUID();
    for (const id of [id1, id2, id3, id4, nonCandidateCompleted]) {
      await insertOp(id, 'delete', 'completed');
    }
    const closedBatch = [];
    const cappedResult = await backfillDeletedJournals({
      db,
      items: [
        { order_id: nonCandidateCompleted, primary_present: true, phase: 'order_written' },
        { order_id: id1, primary_present: false, phase: 'order_written' },
        { order_id: id2, primary_present: false, phase: 'order_written' },
        { order_id: id3, primary_present: false, phase: 'order_written' },
        { order_id: id4, primary_present: false, phase: 'order_written' },
      ],
      close: async id => { closedBatch.push(id); },
    });
    assert.deepEqual(closedBatch, [id1, id2, id3]);
    assert.deepEqual(cappedResult, { attempted: 3, closed: 3, refetch: true });

    // 4. 單筆失敗仍繼續，只要有成功就回傳 refetch: true
    const closedPartial = [];
    const partialResult = await backfillDeletedJournals({
      db,
      items: [
        { order_id: id1, primary_present: false, phase: 'order_written' },
        { order_id: id2, primary_present: false, phase: 'order_written' },
        { order_id: id3, primary_present: false, phase: 'order_written' },
      ],
      close: async id => {
        closedPartial.push(id);
        if (id === id2) throw new Error('Simulated close failure');
      },
    });
    assert.deepEqual(closedPartial, [id1, id2, id3]);
    assert.deepEqual(partialResult, { attempted: 3, closed: 2, refetch: true });

    // 5. 全部失敗時 refetch: false
    const allFailResult = await backfillDeletedJournals({
      db,
      items: [
        { order_id: id1, primary_present: false, phase: 'order_written' },
        { order_id: id2, primary_present: false, phase: 'order_written' },
      ],
      close: async () => { throw new Error('All failed'); },
    });
    assert.deepEqual(allFailResult, { attempted: 2, closed: 0, refetch: false });

    // 6. D1 查詢出錯時不拋出例外，回傳 refetch: false
    const brokenDb = {
      prepare: () => { throw new Error('D1 unavailable'); },
    };
    const dbErrorResult = await backfillDeletedJournals({
      db: brokenDb,
      items: [{ order_id: id1, primary_present: false, phase: 'order_written' }],
      close: async () => { throw new Error('Should not be called'); },
    });
    assert.deepEqual(dbErrorResult, { attempted: 0, closed: 0, refetch: false });

    console.log('PASS: DeletedJournalBackfill filters non-candidates, requires completed delete journal, caps at 3, continues on single failure, and signals refetch only on success.');
  } finally {
    db.close();
  }
} finally {
  const target = path.resolve(tempDir);
  if (target.toLowerCase().startsWith(tempPrefix)) {
    const info = fs.lstatSync(target);
    if (info.isDirectory() && !info.isSymbolicLink()) {
      fs.rmSync(target, { recursive: true, force: true });
    }
  }
}
