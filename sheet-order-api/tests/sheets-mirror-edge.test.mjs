import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSQLiteTestDatabase } from './sqlite-d1-adapter.mjs';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(apiRoot, 'node_modules', 'wrangler', 'package.json'));
const esbuild = require('esbuild');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lopokao-mirror-edge-'));
const entryFile = path.join(tempDir, 'entry.ts');
const bundleFile = path.join(tempDir, 'bundle.mjs');

fs.writeFileSync(
  entryFile,
  `export { default as app } from ${JSON.stringify(path.join(apiRoot, 'src/index.ts'))};
export { SheetsMirrorService } from ${JSON.stringify(path.join(apiRoot, 'src/services/SheetsMirrorService.ts'))};
export { GoogleSheetsMirrorClient, SheetsMirrorTransportError, parseRetryAfter } from ${JSON.stringify(path.join(apiRoot, 'src/services/SheetsMirrorClient.ts'))};
export { runScheduledJobs, DEFAULT_WEEKLY_BACKUP_CRON, DEFAULT_MIRROR_CRON } from ${JSON.stringify(path.join(apiRoot, 'src/endpoints/sheetsMirrorRoutes.ts'))};
export { clearGoogleTokenCache } from ${JSON.stringify(path.join(apiRoot, 'src/services/GoogleSheetsService.ts'))};
export { ApiError } from ${JSON.stringify(path.join(apiRoot, 'src/types.ts'))};
`,
);
esbuild.buildSync({
  entryPoints: [entryFile],
  outfile: bundleFile,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  nodePaths: [path.join(apiRoot, 'node_modules')],
});

const {
  app,
  SheetsMirrorService,
  GoogleSheetsMirrorClient,
  runScheduledJobs,
  DEFAULT_WEEKLY_BACKUP_CRON,
  DEFAULT_MIRROR_CRON,
  clearGoogleTokenCache,
  ApiError,
} = await import(pathToFileURL(bundleFile).href);

const team = 'mirror-edge.cloudflareaccess.com';
const audience = 'mirror-edge-aud';
const origin = 'https://dashboard.mirror-edge.example.invalid';
const jwksUrl = `https://${team}/cdn-cgi/access/certs`;

const accessKeyPair = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify'],
);
const jwk = await crypto.subtle.exportKey('jwk', accessKeyPair.publicKey);
jwk.kid = 'mirror-edge-kid';

// Generate a real PKCS8 RSA key for synthetic Google Service Account JWT signing in tests
const saKeyPair = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify'],
);
const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', saKeyPair.privateKey)).toString('base64');
const saPem = `-----BEGIN PRIVATE KEY-----\n${pkcs8.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----`;
const syntheticSaKey = JSON.stringify({ client_email: 'mirror-test@example.invalid', private_key: saPem, private_key_id: 'kid-1' });

const b64u = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
async function makeJwt(email) {
  const iat = Math.floor(Date.now() / 1000);
  const head = b64u({ alg: 'RS256', kid: jwk.kid });
  const claims = b64u({ sub: `sub-${email}`, email, iss: `https://${team}`, aud: audience, iat, exp: iat + 600 });
  const input = `${head}.${claims}`;
  const sig = Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', accessKeyPair.privateKey, new TextEncoder().encode(input))).toString('base64url');
  return `${input}.${sig}`;
}

const writerJwt = await makeJwt('writer@example.invalid');
const originalFetch = globalThis.fetch;

async function createDb() {
  const db = createSQLiteTestDatabase();
  for (const file of ['0001_catalog.sql', '0002_order_operations.sql', '0003_orders_customers.sql']) {
    const sqlText = fs.readFileSync(path.join(apiRoot, 'migrations', file), 'utf8');
    for (const stmt of sqlText.split(/;\s*(?=CREATE |$)/).filter((s) => s.trim())) await db.prepare(stmt).run();
  }
  await db.prepare('INSERT INTO catalog_state VALUES(1, 1, ?, ?, 1)').bind(JSON.stringify({ products: [], delivery: {} }), new Date().toISOString()).run();
  return db;
}

function createMemoryR2() {
  const objects = new Map();
  return {
    objects,
    async put(key, val) { objects.set(key, typeof val === 'string' ? val : new TextDecoder().decode(val)); },
    async get(key) {
      const val = objects.get(key);
      return val === undefined ? null : { text: async () => val, arrayBuffer: async () => new TextEncoder().encode(val).buffer };
    },
    async delete(keys) { for (const k of Array.isArray(keys) ? keys : [keys]) objects.delete(k); },
  };
}

test.after(() => {
  globalThis.fetch = originalFetch;
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('P1-2 lease expiry takeover prevents stale overwrite AND detects lost lease on commit', async () => {
  const db = await createDb();
  try {
    await db.prepare('INSERT INTO sheet_sync_state(id, desired_version, synced_version) VALUES(1, 2, 0)').run();
    const writes = [];

    let releaseAGrid;
    const aGridDone = new Promise((r) => { releaseAGrid = r; });
    let resumeA;
    const aWait = new Promise((r) => { resumeA = r; });

    const transportA = {
      getSheetGrid: async () => {
        releaseAGrid();
        await aWait;
        return { sheetId: 1, rowCount: 2000, columnCount: 18 };
      },
      overwriteSheet: async () => { writes.push('A'); },
    };
    const transportB = {
      getSheetGrid: async () => ({ sheetId: 1, rowCount: 2000, columnCount: 18 }),
      overwriteSheet: async () => { writes.push('B'); },
    };

    const t0 = new Date('2026-12-29T06:00:00.000Z');
    const runA = new SheetsMirrorService(db, transportA, '當期訂單').sync({ manual: false, now: t0 });
    await aGridDone;

    // 61s later, B takes over the expired lease and finishes cleanly
    const tTakeover = new Date(t0.getTime() + 61_000);
    const resB = await new SheetsMirrorService(db, transportB, '當期訂單').sync({ manual: false, now: tTakeover });
    assert.equal(resB.status, 'synced');
    assert.deepEqual(writes, ['B']);

    // Now A wakes up: pre-write renewal fails -> A aborts WITHOUT overwriting Sheet
    resumeA();
    const resA = await runA;
    assert.equal(resA.status, 'skipped');
    assert.equal(resA.reason, 'LEASE_LOST');
    assert.deepEqual(writes, ['B'], 'Expired run A must never overwrite Sheet after B took over');

    // Also test commit-time LEASE_LOST (lease stolen mid-overwriteSheet)
    await db.prepare('UPDATE sheet_sync_state SET desired_version = 3 WHERE id = 1').run();
    const svcLostCommit = new SheetsMirrorService(db, {
      getSheetGrid: async () => ({ sheetId: 1, rowCount: 2000, columnCount: 18 }),
      overwriteSheet: async () => {
        await db.prepare("UPDATE sheet_sync_state SET lease_token = 'stolen-by-other' WHERE id = 1").run();
      },
    }, '當期訂單');
    const resLost = await svcLostCommit.sync({ manual: true, now: new Date(tTakeover.getTime() + 5000) });
    assert.equal(resLost.status, 'failed');
    assert.equal(resLost.code, 'LEASE_LOST');
    assert.equal(resLost.http_status, 409);
  } finally {
    db.close();
  }
});

test('P2-1 lost response shrinkage clears all grid rows, P2-3 long Retry-After & P2-4 ApiError code', async () => {
  const db = await createDb();
  try {
    // P2-1: last_row_count is still 0 (previous 2100-row write lost its response), but grid.rowCount is 2101
    await db.prepare('INSERT INTO sheet_sync_state(id, desired_version, synced_version, last_row_count) VALUES(1, 1, 0, 0)').run();
    let observedTarget = 0;
    const svc = new SheetsMirrorService(db, {
      getSheetGrid: async () => ({ sheetId: 5, rowCount: 2101, columnCount: 18 }),
      overwriteSheet: async (req) => { observedTarget = req.targetRowCount; },
    }, '當期訂單');
    const ok = await svc.sync({ manual: false });
    assert.equal(ok.status, 'synced');
    assert.equal(observedTarget, 2101, 'Clears rows 2001..2101 even when last_row_count was 0');

    // P2-4: ApiError AUTH_FAILED preserves safe code without leaking raw message
    const svcAuthErr = new SheetsMirrorService(db, {
      getSheetGrid: async () => { throw new ApiError(401, 'raw-secret-message', 'AUTH_FAILED'); },
      overwriteSheet: async () => {},
    }, '當期訂單');
    const authRes = await svcAuthErr.sync({ manual: true });
    assert.equal(authRes.status, 'failed');
    assert.equal(authRes.code, 'AUTH_FAILED');
    assert.ok(!authRes.last_error.includes('raw-secret-message'));
  } finally {
    db.close();
  }
});

test('HTTP client layer: stream timeout, Retry-After > 1800, 401 token reset, >2MB, bad JSON & column append', async () => {
  clearGoogleTokenCache();
  let oauthCalls = 0;
  let sheetsMode = 'append-cols';
  let capturedBatch = null;

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === jwksUrl) return Response.json({ keys: [jwk] });
    if (url === 'https://oauth2.googleapis.com/token') {
      oauthCalls++;
      return Response.json({ access_token: `tok-${oauthCalls}`, expires_in: 3600 });
    }
    if (url.includes('?fields=sheets')) {
      if (sheetsMode === 'stream-timeout') {
        const stream = new ReadableStream({
          pull() {
            const err = new Error('Timed out reading body');
            err.name = 'TimeoutError';
            throw err;
          },
        });
        return new Response(stream, { status: 200 });
      }
      if (sheetsMode === 'too-large') {
        return new Response('x'.repeat(2 * 1024 * 1024 + 64), { status: 200 });
      }
      if (sheetsMode === 'bad-json') {
        return new Response('{not-json', { status: 200 });
      }
      if (sheetsMode === '401') {
        return new Response('unauthorized', { status: 401 });
      }
      if (sheetsMode === '429-long') {
        return new Response('quota', { status: 429, headers: { 'Retry-After': '2400' } });
      }
      return Response.json({
        sheets: [{ properties: { sheetId: 9, title: '當期訂單', gridProperties: { rowCount: 1500, columnCount: 12 } } }],
      });
    }
    if (url.endsWith(':batchUpdate')) {
      capturedBatch = JSON.parse(String(init?.body || '{}'));
      return Response.json({});
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const client = new GoogleSheetsMirrorClient(syntheticSaKey, 'sheet-http-test');
  const db = await createDb();
  try {
    // 1. P2-7: columnCount=12 < 18 -> prepends BOTH row and column appendDimension
    const svc = new SheetsMirrorService(db, client, '當期訂單');
    const synced = await svc.sync({ manual: true });
    assert.equal(synced.status, 'synced');
    assert.equal(capturedBatch.requests.length, 3);
    assert.deepEqual(capturedBatch.requests[0].appendDimension, { sheetId: 9, dimension: 'ROWS', length: 500 });
    assert.deepEqual(capturedBatch.requests[1].appendDimension, { sheetId: 9, dimension: 'COLUMNS', length: 6 });

    // 2. P2-2: body stream timeout classified as SHEETS_TIMEOUT (504)
    sheetsMode = 'stream-timeout';
    const timeoutRes = await svc.sync({ manual: true });
    assert.equal(timeoutRes.status, 'failed');
    assert.equal(timeoutRes.code, 'SHEETS_TIMEOUT');
    assert.equal(timeoutRes.http_status, 504);

    // 3. P2-3: 429 Retry-After=2400 is NOT truncated at 1800s
    sheetsMode = '429-long';
    const tFail = new Date('2026-12-29T07:00:00.000Z');
    const rlRes = await svc.sync({ manual: true, now: tFail });
    assert.equal(rlRes.status, 'failed');
    assert.equal(rlRes.http_status, 429);
    assert.equal(rlRes.next_retry_at, new Date(tFail.getTime() + 2400 * 1000).toISOString());

    // 4. 401 invalidates token cache -> next call re-fetches OAuth token
    const oauthBefore401 = oauthCalls;
    sheetsMode = '401';
    const unauthRes = await svc.sync({ manual: true });
    assert.equal(unauthRes.status, 'failed');
    assert.equal(unauthRes.code, 'SHEETS_HTTP_401');
    sheetsMode = 'bad-json';
    const badJsonRes = await svc.sync({ manual: true });
    assert.equal(oauthCalls, oauthBefore401 + 1, '401 invalidated isolate token cache');
    assert.equal(badJsonRes.code, 'SHEETS_INVALID_JSON');

    // 5. > 2MB response rejected
    sheetsMode = 'too-large';
    const largeRes = await svc.sync({ manual: true });
    assert.equal(largeRes.code, 'SHEETS_RESPONSE_TOO_LARGE');

    // 6. Manual HTTP endpoint status codes: 200, 429, 503 (disabled)
    const baseEnv = {
      APP_ENV: 'production',
      ACCESS_TEAM_DOMAIN: team,
      ACCESS_AUDIENCE: audience,
      ALLOWED_ORIGINS: origin,
      ADMIN_EMAILS: 'writer@example.invalid',
      ADMIN_WRITE_EMAILS: 'writer@example.invalid',
      ORDERS_D1_ENABLED: '1',
      SHEETS_MIRROR_ENABLED: '1',
      GOOGLE_SERVICE_ACCOUNT_KEY: syntheticSaKey,
      GOOGLE_SHEET_ID: 'sheet-http-test',
      CATALOG_DB: db,
    };
    const headers = { 'Cf-Access-Jwt-Assertion': writerJwt, Origin: origin };

    sheetsMode = 'append-cols';
    assert.equal((await app.request('https://admin.edge.internal/api/sheets-mirror/sync', { method: 'POST', headers }, baseEnv)).status, 200);
    sheetsMode = '429-long';
    assert.equal((await app.request('https://admin.edge.internal/api/sheets-mirror/sync', { method: 'POST', headers }, baseEnv)).status, 429);
    assert.equal((await app.request('https://admin.edge.internal/api/sheets-mirror/sync', { method: 'POST', headers }, { ...baseEnv, SHEETS_MIRROR_ENABLED: '0' })).status, 503);
  } finally {
    db.close();
  }
});

test('P1-1 cron routing, P1-3 failure logging & throw, P2-5 bucket name required & real app.scheduled()', async () => {
  assert.equal(DEFAULT_WEEKLY_BACKUP_CRON, '0 19 * * SUN');
  assert.equal(DEFAULT_MIRROR_CRON, '* * * * *');

  const db = await createDb();
  const r2 = createMemoryR2();
  const errors = [];
  const origErr = console.error;
  console.error = (...args) => errors.push(args.map(String).join(' '));
  try {
    const env = {
      APP_ENV: 'production',
      ORDERS_D1_ENABLED: '1',
      SHEETS_MIRROR_ENABLED: '1',
      CATALOG_DB: db,
    };

    // P1-1: old invalid '0 19 * * 0' does NOT silently fall into mirror
    const unknown = await runScheduledJobs({ cron: '0 19 * * 0' }, env);
    assert.equal(unknown.unknown_cron, '0 19 * * 0');
    assert.equal(unknown.mirror, undefined);
    assert.ok(errors.some((e) => e.includes('scheduled_unknown_cron')));

    // P1-3: missing ORDER_BACKUPS binding logs and throws
    await assert.rejects(() => runScheduledJobs({ cron: DEFAULT_WEEKLY_BACKUP_CRON }, env), /WEEKLY_BACKUP_BUCKET_MISSING/);
    assert.ok(errors.some((e) => e.includes('weekly_order_backup_missing_binding')));

    // P2-5: missing ORDER_BACKUPS_BUCKET_NAME logs and throws
    await assert.rejects(
      () => runScheduledJobs({ cron: DEFAULT_WEEKLY_BACKUP_CRON }, { ...env, ORDER_BACKUPS: r2 }),
      /ORDER_BACKUPS_BUCKET_NAME_REQUIRED/,
    );

    // P1-3: backup 3x snapshot drift logs and throws
    await assert.rejects(
      () => runScheduledJobs(
        { cron: DEFAULT_WEEKLY_BACKUP_CRON },
        { ...env, ORDER_BACKUPS: r2, ORDER_BACKUPS_BUCKET_NAME: 'lopokao-order-backups-private' },
        {
          onAfterBackupTable: async (table) => {
            if (table === 'catalog_state') {
              await db.prepare('UPDATE catalog_state SET revision = revision + 1 WHERE id = 1').run();
            }
          },
        },
      ),
      /SNAPSHOT_REVISION_DRIFT/,
    );
    assert.ok(errors.some((e) => e.includes('weekly_order_backup_failed')));

    // P1-3: mirror sync failure emits structured error log
    const errCountBefore = errors.length;
    const failedMirror = await runScheduledJobs(
      { cron: DEFAULT_MIRROR_CRON },
      env,
      {
        mirrorTransport: {
          getSheetGrid: async () => { throw new Error('boom'); },
          overwriteSheet: async () => {},
        },
      },
    );
    assert.equal(failedMirror.mirror.status, 'failed');
    assert.ok(errors.slice(errCountBefore).some((e) => e.includes('sheets_mirror_cron_failed')));

    // Real app.scheduled() call delivers promise to ctx.waitUntil and succeeds on weekly backup
    const waited = [];
    app.scheduled(
      { cron: DEFAULT_WEEKLY_BACKUP_CRON, scheduledTime: Date.now() },
      { ...env, ORDER_BACKUPS: r2, ORDER_BACKUPS_BUCKET_NAME: 'lopokao-order-backups-private' },
      { waitUntil: (p) => waited.push(p) },
    );
    assert.equal(waited.length, 1);
    const schedResult = await waited[0];
    assert.equal(schedResult.backup.success, true);
  } finally {
    console.error = origErr;
    db.close();
  }
});

test('single-cron mode (WEEKLY_BACKUP_IN_MIRROR_CRON=1) runs weekly backup once during Sunday 19:00-19:14 UTC and deduplicates', async () => {
  const db = await createDb();
  const r2 = createMemoryR2();
  try {
    const env = {
      APP_ENV: 'production',
      ORDERS_D1_ENABLED: '1',
      SHEETS_MIRROR_ENABLED: '0',
      WEEKLY_BACKUP_IN_MIRROR_CRON: '1',
      ORDER_BACKUPS: r2,
      ORDER_BACKUPS_BUCKET_NAME: 'lopokao-order-backups',
      CATALOG_DB: db,
    };

    // Outside Sunday 19:00 UTC window (Monday 19:00 UTC) -> does not run backup
    const monTick = await runScheduledJobs(
      { cron: DEFAULT_MIRROR_CRON },
      env,
      { now: new Date('2026-12-28T19:00:00.000Z') },
    );
    assert.equal(monTick.backup, undefined);
    assert.equal(monTick.backup_skipped, undefined);

    // Sunday 19:00 UTC (2026-12-27 is Sunday) -> runs weekly backup
    const sunTick1 = await runScheduledJobs(
      { cron: DEFAULT_MIRROR_CRON },
      env,
      { now: new Date('2026-12-27T19:00:00.000Z') },
    );
    assert.equal(sunTick1.backup.success, true);

    // Next minute (Sunday 19:01 UTC) -> deduplicated by backup_runs
    const sunTick2 = await runScheduledJobs(
      { cron: DEFAULT_MIRROR_CRON },
      env,
      { now: new Date('2026-12-27T19:01:00.000Z') },
    );
    assert.equal(sunTick2.backup, undefined);
    assert.equal(sunTick2.backup_skipped, 'ALREADY_DONE_OR_RUNNING_THIS_WEEK');

    // Concurrent ticks in a fresh week (2027-01-03 is Sunday) -> atomic lease allows only one backup
    const concurrentNow = new Date('2027-01-03T19:00:00.000Z');
    const [c1, c2] = await Promise.all([
      runScheduledJobs({ cron: DEFAULT_MIRROR_CRON }, env, { now: concurrentNow }),
      runScheduledJobs({ cron: DEFAULT_MIRROR_CRON }, env, { now: concurrentNow }),
    ]);
    const ranCount = [c1, c2].filter((r) => r.backup?.success === true).length;
    const skippedCount = [c1, c2].filter((r) => r.backup_skipped === 'ALREADY_DONE_OR_RUNNING_THIS_WEEK').length;
    assert.equal(ranCount, 1);
    assert.equal(skippedCount, 1);

    // Failed backup releases atomic lease so the next minute tick can retry
    const retryWeek1 = new Date('2027-01-10T19:00:00.000Z');
    const origErr = console.error;
    console.error = () => {};
    try {
      await assert.rejects(
        () => runScheduledJobs(
          { cron: DEFAULT_MIRROR_CRON },
          { ...env, ORDER_BACKUPS: undefined },
          { now: retryWeek1 },
        ),
        /WEEKLY_BACKUP_BUCKET_MISSING/,
      );
    } finally {
      console.error = origErr;
    }
    const retryTick = await runScheduledJobs(
      { cron: DEFAULT_MIRROR_CRON },
      env,
      { now: new Date('2027-01-10T19:01:00.000Z') },
    );
    assert.equal(retryTick.backup.success, true);
  } finally {
    db.close();
  }
});
