import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { inlineSqlParams } from './d1-sql-utils.mjs';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(apiRoot, 'node_modules/wrangler/package.json'));
const esbuild = require('esbuild');
const wranglerBin = path.join(apiRoot, 'node_modules/wrangler/bin/wrangler.js');

function parseArgs(argv) {
  const opts = {
    snapshot: null,
    sqlite: ':memory:',
    remoteD1: null,
    envName: 'production',
    sqlChunkSize: 150,
    dryRun: true,
    migrate: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--snapshot') opts.snapshot = argv[++i] ?? null;
    else if (arg === '--sqlite') opts.sqlite = argv[++i] ?? ':memory:';
    else if (arg === '--remote-d1') opts.remoteD1 = argv[++i] ?? null;
    else if (arg === '--env') opts.envName = argv[++i] ?? 'production';
    else if (arg === '--sql-chunk-size') opts.sqlChunkSize = Math.max(10, Math.min(500, Number(argv[++i] ?? 150)));
    else if (arg === '--apply') opts.dryRun = false;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--migrate') opts.migrate = true;
    else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage:\n'
          + '  Local SQLite: node scripts/import-legacy-snapshot.mjs --snapshot <file.json> [--sqlite <db.sqlite>] [--migrate] [--dry-run | --apply]\n'
          + '  Remote D1:    node scripts/import-legacy-snapshot.mjs --snapshot <file.json> --remote-d1 <db-name> [--env production] [--sql-chunk-size 150] [--dry-run | --apply]',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!opts.snapshot) throw new Error('--snapshot <file.json> is required.');
  if (opts.remoteD1 && opts.migrate) {
    throw new Error('--migrate is only for local --sqlite. Apply remote migrations via `npx wrangler d1 migrations apply`.');
  }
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
    async flush() {},
    close: () => db.close(),
  };
}

function runWranglerD1(args) {
  return execFileSync(process.execPath, [wranglerBin, 'd1', 'execute', ...args], {
    cwd: apiRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function wrapRemoteD1({ dbName, envName, chunkSize, tempDir }) {
  let writeBuffer = [];
  let chunkCounter = 0;

  const baseArgs = [dbName, '--remote', '--yes'];
  if (envName) baseArgs.push('--env', envName);

  const queryRemote = (sql, values) => {
    const rendered = inlineSqlParams(sql, values);
    const raw = runWranglerD1([...baseArgs, '--json', '--command', rendered]);
    const parsed = JSON.parse(raw);
    const first = Array.isArray(parsed) ? parsed[0] : parsed;
    if (!first || first.success !== true) {
      throw new Error(`Remote D1 query failed: ${sql.slice(0, 80)}`);
    }
    return first.results ?? [];
  };

  const flushChunk = () => {
    if (writeBuffer.length === 0) return;
    chunkCounter += 1;
    const chunkFile = path.join(tempDir, `d1-import-chunk-${String(chunkCounter).padStart(4, '0')}.sql`);
    const sqlText = `${writeBuffer.join(';\n')};\n`;
    writeBuffer = [];
    try {
      fs.writeFileSync(chunkFile, sqlText, 'utf8');
      runWranglerD1([...baseArgs, '--file', chunkFile]);
    } finally {
      fs.rmSync(chunkFile, { force: true });
    }
  };

  const makeStmt = (sql, values = []) => ({
    bind: (...next) => makeStmt(sql, next),
    async first() {
      const rows = queryRemote(sql, values);
      return rows[0] ?? null;
    },
    async all() {
      return { results: queryRemote(sql, values), success: true };
    },
    async run() {
      if (/^\s*PRAGMA\b/i.test(sql)) return { success: true, meta: { changes: 0 } };
      writeBuffer.push(inlineSqlParams(sql, values));
      if (writeBuffer.length >= chunkSize) flushChunk();
      return { success: true, meta: { changes: 0 } };
    },
    _sql: sql,
    _values: values,
  });

  return {
    prepare: (sql) => makeStmt(sql),
    async batch(statements) {
      const out = [];
      for (const s of statements) {
        if (/^\s*(SELECT|PRAGMA|WITH|EXPLAIN)/i.test(s._sql)) {
          out.push({ results: queryRemote(s._sql, s._values), success: true });
        } else {
          writeBuffer.push(inlineSqlParams(s._sql, s._values));
          out.push({ results: [], success: true, meta: { changes: 0 } });
        }
      }
      if (writeBuffer.length >= chunkSize) flushChunk();
      return out;
    },
    async flush() {
      flushChunk();
    },
    close: () => {},
  };
}

const opts = parseArgs(process.argv);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lopokao-legacy-import-'));
const db = opts.remoteD1
  ? wrapRemoteD1({ dbName: opts.remoteD1, envName: opts.envName, chunkSize: opts.sqlChunkSize, tempDir: temp })
  : wrapSqliteAsD1(opts.sqlite);

try {
  const entry = path.join(temp, 'entry.ts');
  const outfile = path.join(temp, 'entry.mjs');
  fs.writeFileSync(entry, `export { importLegacySnapshot } from ${JSON.stringify(path.join(apiRoot, 'src/services/LegacySnapshotImporter.ts'))};`);
  await esbuild.build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'browser', outfile, nodePaths: [path.join(apiRoot, 'node_modules')] });
  const { importLegacySnapshot } = await import(pathToFileURL(outfile).href);

  if (!opts.remoteD1) {
    await db.prepare('PRAGMA foreign_keys = ON').run();
    if (opts.migrate) {
      for (const file of ['0001_catalog.sql', '0002_order_operations.sql', '0003_orders_customers.sql']) {
        const raw = fs.readFileSync(path.join(apiRoot, 'migrations', file), 'utf8');
        for (const sql of raw.split(/;\s*(?=CREATE |$)/).filter((s) => s.trim())) {
          await db.prepare(sql).run();
        }
      }
    }
  }

  const snapshot = JSON.parse(fs.readFileSync(opts.snapshot, 'utf8'));
  const report = await importLegacySnapshot(db, snapshot, { dryRun: opts.dryRun });
  if (!opts.dryRun) await db.flush();
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.blocked ? 2 : 0);
} finally {
  db.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
