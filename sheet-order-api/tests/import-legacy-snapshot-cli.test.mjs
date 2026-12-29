import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { formatSqlLiteral, inlineSqlParams } from '../scripts/d1-sql-utils.mjs';

test('formatSqlLiteral escapes quotes, nulls, booleans, and numbers safely', () => {
  assert.equal(formatSqlLiteral(null), 'NULL');
  assert.equal(formatSqlLiteral(undefined), 'NULL');
  assert.equal(formatSqlLiteral(true), '1');
  assert.equal(formatSqlLiteral(false), '0');
  assert.equal(formatSqlLiteral(42), '42');
  assert.equal(formatSqlLiteral("O'Brien"), "'O''Brien'");
  assert.throws(() => formatSqlLiteral(Number.NaN), /Non-finite/);
  assert.throws(() => formatSqlLiteral('abc\0def'), /NUL byte/);
});

test('inlineSqlParams handles positional ?, numbered ?1/?2, and ignores ? inside quotes', () => {
  const sql1 = "INSERT INTO t(a, b, c) VALUES(?, 'what?', ?)";
  assert.equal(inlineSqlParams(sql1, ["it's", 100]), "INSERT INTO t(a, b, c) VALUES('it''s', 'what?', 100)");

  const sql2 = "INSERT INTO order_items(order_id, name) SELECT ?1, json_extract(j.value, '$.name') FROM json_each(?2) j";
  const rendered = inlineSqlParams(sql2, ['uuid-1', '[{"name":"原味"}]']);
  assert.equal(
    rendered,
    "INSERT INTO order_items(order_id, name) SELECT 'uuid-1', json_extract(j.value, '$.name') FROM json_each('[{\"name\":\"原味\"}]') j",
  );

  // Verify the rendered SQL executes cleanly in SQLite with json_each
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE order_items (order_id TEXT, name TEXT)');
  db.exec(rendered);
  const rows = db.prepare('SELECT order_id, name FROM order_items').all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ order_id: 'uuid-1', name: '原味' }]);
  db.close();
});
