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
  const opts = {
    sqlite: null,
    scope: 'active',
    since: null,
    includeLegacyImport: false,
    format: 'json',
    out: null,
    noQuotePhone: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--sqlite') opts.sqlite = argv[++i] ?? null;
    else if (arg === '--scope') opts.scope = argv[++i] ?? 'active';
    else if (arg === '--since') opts.since = argv[++i] ?? null;
    else if (arg === '--include-legacy-import') opts.includeLegacyImport = true;
    else if (arg === '--format') opts.format = argv[++i] ?? 'json';
    else if (arg === '--out') opts.out = argv[++i] ?? null;
    else if (arg === '--no-quote-phone') opts.noQuotePhone = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/export-d1-to-sheet1.mjs --sqlite <db.sqlite> [--scope active|since|all] [--since <ISO>] [--include-legacy-import] [--format json|csv] [--no-quote-phone] [--out <file>]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!opts.sqlite) throw new Error('--sqlite <db.sqlite> is required.');
  if (!['active', 'since', 'all'].includes(opts.scope)) throw new Error(`Invalid --scope: ${opts.scope}`);
  if (!['json', 'csv'].includes(opts.format)) throw new Error(`Invalid --format: ${opts.format}`);
  return opts;
}

function wrapSqliteReadonly(sqlitePath) {
  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  const makeStmt = (sql, values = []) => ({
    bind: (...next) => makeStmt(sql, next),
    async all() {
      return { results: db.prepare(sql).all(...values), success: true };
    },
  });
  return {
    prepare: (sql) => makeStmt(sql),
    close: () => db.close(),
  };
}

const opts = parseArgs(process.argv);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lopokao-sheet1-export-'));
const db = wrapSqliteReadonly(opts.sqlite);
try {
  const entry = path.join(temp, 'entry.ts');
  const outfile = path.join(temp, 'entry.mjs');
  fs.writeFileSync(
    entry,
    `export { exportD1ToSheet1 } from ${JSON.stringify(path.join(apiRoot, 'src/services/EmergencySheetExport.ts'))};`,
  );
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    outfile,
    nodePaths: [path.join(apiRoot, 'node_modules')],
  });
  const { exportD1ToSheet1 } = await import(pathToFileURL(outfile).href);

  const result = await exportD1ToSheet1(db, {
    scope: opts.scope,
    since: opts.since ?? undefined,
    includeLegacyImport: opts.includeLegacyImport,
    quotePhoneForSheet: !opts.noQuotePhone,
  });

  if (opts.out) {
    const payload = opts.format === 'csv' ? result.csv : JSON.stringify(result.sheet_values, null, 2);
    fs.writeFileSync(opts.out, payload, 'utf8');
    // Print only zero-PII summary to stdout when writing to file.
    console.log(JSON.stringify({ out: opts.out, format: opts.format, summary: result.summary }, null, 2));
  } else {
    process.stdout.write(opts.format === 'csv' ? result.csv : `${JSON.stringify(result.sheet_values, null, 2)}\n`);
  }
} finally {
  db.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
