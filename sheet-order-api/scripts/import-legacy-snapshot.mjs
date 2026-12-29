import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(apiRoot, 'node_modules/wrangler/package.json'));
const esbuild = require('esbuild');

function parseArgs(argv) {
  const opts = { snapshot: null, sqlite: ':memory:', dryRun: true, migrate: false };
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--snapshot') opts.snapshot = argv[++i] ?? null;
    else if (arg === '--sqlite') opts.sqlite = argv[++i] ?? ':memory:';
    else if (arg === '--apply') opts.dryRun = false;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--migrate') opts.migrate = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/import-legacy-snapshot.mjs --snapshot <file.json> [--sqlite <db.sqlite>] [--migrate] [--dry-run | --apply]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!opts.snapshot) throw new Error('--snapshot <file.json> is required.');
  return opts;
}

function wrapSqliteAsD1(sqlitePath) {
  const db = new DatabaseSync(sqlitePath);
  const runStmt = (sql, values) => db.prepare(sql).run(...values);
  const makeStmt = (sql, values = []) => ({
    bind: (...next) => makeStmt(sql, next),
    async first() { return db.prepare(sql).get(...values) ?? null; },
    async all() { return { results: db.prepare(sql).all(...values), success: true }; },
    async run() {
      const info = runStmt(sql, values);
      return { success: true, meta: { changes: Number(info.changes ?? 0) } };
    },
    _sql: sql,
    _values: values,
  });
  return {
    prepare: (sql) => makeStmt(sql),
    async batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = [];
        for (const s of statements) {
          if (/^\s*(SELECT|PRAGMA|WITH|EXPLAIN)/i.test(s._sql)) {
            out.push({ results: db.prepare(s._sql).all(...s._values), success: true });
          } else {
            const info = runStmt(s._sql, s._values);
            out.push({ results: [], success: true, meta: { changes: Number(info.changes ?? 0) } });
          }
        }
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    close: () => db.close(),
  };
}

const opts = parseArgs(process.argv);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lopokao-legacy-import-'));
const db = wrapSqliteAsD1(opts.sqlite);
try {
  const entry = path.join(temp, 'entry.ts');
  const outfile = path.join(temp, 'entry.mjs');
  fs.writeFileSync(entry, `export { importLegacySnapshot } from ${JSON.stringify(path.join(apiRoot, 'src/services/LegacySnapshotImporter.ts'))};`);
  await esbuild.build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile, nodePaths: [path.join(apiRoot, 'node_modules')] });
  const { importLegacySnapshot } = await import(pathToFileURL(outfile).href);

  await db.prepare('PRAGMA foreign_keys = ON').run();
  if (opts.migrate) {
    for (const file of ['0001_catalog.sql', '0002_order_operations.sql', '0003_orders_customers.sql']) {
      const raw = fs.readFileSync(path.join(apiRoot, 'migrations', file), 'utf8');
      for (const sql of raw.split(/;\s*(?=CREATE |$)/).filter((s) => s.trim())) {
        await db.prepare(sql).run();
      }
    }
  }

  const snapshot = JSON.parse(fs.readFileSync(opts.snapshot, 'utf8'));
  const report = await importLegacySnapshot(db, snapshot, { dryRun: opts.dryRun });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.blocked ? 2 : 0);
} finally {
  db.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
