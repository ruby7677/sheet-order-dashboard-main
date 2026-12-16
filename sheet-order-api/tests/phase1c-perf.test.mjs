// Phase 1C offline regression: isolate token/sheet-ID/JWKS-key caches and bounded admin limit cleanup.
// Synthetic fetch and in-memory SQLite only; no Google, Cloudflare Access or production calls.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createSQLiteTestDatabase} from './sqlite-d1-adapter.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(path.join(root, 'node_modules', 'wrangler', 'package.json'));
const tempRoot = path.resolve(os.tmpdir());
const temp = fs.mkdtempSync(path.join(tempRoot, 'lopokao-phase1c-'));
const entry = path.join(temp, 'entry.ts');
const src = file => JSON.stringify(path.join(root, 'src', file));
fs.writeFileSync(entry, [
  `export {GoogleSheetsService, clearGoogleTokenCache} from ${src('services/GoogleSheetsService.ts')};`,
  `export {OrderSheets, clearSelectedSheetIdCache} from ${src('services/OrderSheets.ts')};`,
  `export {verifyAccessToken} from ${src('security/access.ts')};`,
  `import {Hono} from 'hono';`,
  `import {adminPolicy} from ${src('security/adminPolicy.ts')};`,
  `export function policyApp(){const app=new Hono();app.use('*',async(c,next)=>{c.set('admin',{id:'fixture',email:'admin@example.invalid',role:'admin'});await next();});app.use('*',adminPolicy);app.get('*',c=>c.text('ok'));return app;}`,
].join('\n'));
const bundle = path.join(temp, 'bundle.mjs');
require('esbuild').buildSync({entryPoints: [entry], outfile: bundle, bundle: true, format: 'esm', platform: 'browser', nodePaths: [path.join(root, 'node_modules')]});
const mod = await import(pathToFileURL(bundle).href);
const {GoogleSheetsService, clearGoogleTokenCache, OrderSheets, clearSelectedSheetIdCache, verifyAccessToken, policyApp} = mod;

const realNow = Date.now, originalFetch = globalThis.fetch;
let clock = Math.floor(realNow() / 60000) * 60000 + 1000;
Date.now = () => clock;
test.after(() => {
  Date.now = realNow; globalThis.fetch = originalFetch;
  const resolved = path.resolve(temp);
  if (!resolved.startsWith(tempRoot + path.sep)) throw Error('UNSAFE_TEMP_CLEANUP');
  fs.rmSync(resolved, {recursive: true, force: true});
});

const rsa = await crypto.subtle.generateKey({name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'}, true, ['sign', 'verify']);
const pem = '-----BEGIN PRIVATE KEY-----\n' + Buffer.from(await crypto.subtle.exportKey('pkcs8', rsa.privateKey)).toString('base64') + '\n-----END PRIVATE KEY-----\n';
const keyJson = (extra = {}) => JSON.stringify({client_email: 'fixture@example.invalid', private_key_id: 'kid-a', private_key: pem, ...extra});

let oauthCalls = 0, oauthMode = 'ok', expiresIn = 3600, sheetsCalls = [];
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  if (url.href === 'https://oauth2.googleapis.com/token') {
    oauthCalls++;
    await new Promise(resolve => setTimeout(resolve, 20));
    if (oauthMode === 'fail') return new Response('denied', {status: 500});
    return Response.json({access_token: `synthetic-token-${oauthCalls}`, expires_in: expiresIn, token_type: 'Bearer'});
  }
  if (url.hostname === 'sheets.googleapis.com') { sheetsCalls.push({url, init}); return sheetsResponder(url, init); }
  throw Error('Unexpected external request: ' + url.href);
};
let sheetsResponder = () => Response.json({});

test('GoogleSheetsService: L1 hit, key isolation, failure recovery, short lifetime, 401 invalidation', async () => {
  clearGoogleTokenCache(); oauthCalls = 0; oauthMode = 'ok'; expiresIn = 3600;
  const a = new GoogleSheetsService(keyJson(), 'sheet-a');
  assert.equal(await a.getAccessToken(), 'synthetic-token-1');
  assert.equal(oauthCalls, 1, 'cold call exchanges one OAuth token');
  const tokens = await Promise.all(Array.from({length: 6}, () => new GoogleSheetsService(keyJson(), 'other-sheet').getAccessToken()));
  assert.equal(oauthCalls, 1, 'warm L1 cache serves concurrent instances without extra OAuth calls');
  assert.ok(tokens.every(t => t === 'synthetic-token-1'));

  await new GoogleSheetsService(keyJson({private_key_id: 'kid-b'}), 'sheet-a').getAccessToken();
  assert.equal(oauthCalls, 2, 'a different private_key_id is isolated');
  const noKidPem = '-----BEGIN PRIVATE KEY-----\n' + Buffer.from(await crypto.subtle.exportKey('pkcs8', (await crypto.subtle.generateKey({name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'}, true, ['sign'])).privateKey)).toString('base64') + '\n-----END PRIVATE KEY-----\n';
  await new GoogleSheetsService(keyJson({private_key: noKidPem}), 'sheet-a').getAccessToken();
  assert.equal(oauthCalls, 3, 'same email and key id but different key material is isolated');
  await new GoogleSheetsService(keyJson({client_email: 'other@example.invalid'}), 'sheet-a').getAccessToken();
  assert.equal(oauthCalls, 4, 'a different client_email is isolated');

  clock += 3600 * 1000;
  await new GoogleSheetsService(keyJson(), 'sheet-a').getAccessToken();
  assert.equal(oauthCalls, 5, 'an expired L1 entry is refreshed');

  clearGoogleTokenCache(); oauthCalls = 0; oauthMode = 'fail';
  const failing = new GoogleSheetsService(keyJson(), 'sheet-a');
  await assert.rejects(failing.getAccessToken(), e => e.code === 'AUTH_FAILED');
  assert.equal(oauthCalls, 1);
  oauthMode = 'ok';
  assert.equal(await failing.getAccessToken(), 'synthetic-token-2', 'a failed exchange never blocks or poisons later calls');
  assert.equal(oauthCalls, 2);

  clearGoogleTokenCache(); oauthCalls = 0;
  for (const value of [60, undefined, Number.NaN]) {
    expiresIn = value;
    await new GoogleSheetsService(keyJson(), 'sheet-a').getAccessToken();
  }
  assert.equal(oauthCalls, 3, 'expires_in <= 60 or non-finite is never cached');
  expiresIn = 3600;

  clearGoogleTokenCache(); oauthCalls = 0;
  const holder = new GoogleSheetsService(keyJson(), 'sheet-a');
  await holder.getAccessToken();
  holder.invalidateAccessTokenCache();
  await new GoogleSheetsService(keyJson(), 'sheet-a').getAccessToken();
  assert.equal(oauthCalls, 2, 'invalidation after 401 drops the shared entry');
  const stale = new GoogleSheetsService(keyJson(), 'sheet-a');
  stale.accessToken = 'older-token';
  stale.tokenCacheKey = holder.tokenCacheKey;
  stale.invalidateAccessTokenCache();
  await new GoogleSheetsService(keyJson(), 'sheet-a').getAccessToken();
  assert.equal(oauthCalls, 2, 'invalidating an older token keeps a fresher shared entry');
});

test('OrderSheets: Sheets 401 invalidates the token without retrying', async () => {
  clearGoogleTokenCache(); oauthCalls = 0; sheetsCalls = [];
  sheetsResponder = () => Response.json({error: {code: 401}}, {status: 401});
  const store = new OrderSheets(keyJson(), 'spreadsheet-401', 'Sheet1');
  await assert.rejects(store.rows(), e => e.code === 'SHEETS_UNAVAILABLE' && e.status === 503, 'existing error contract unchanged');
  assert.equal(sheetsCalls.length, 1, 'no automatic retry');
  sheetsResponder = () => Response.json({values: []});
  await new OrderSheets(keyJson(), 'spreadsheet-401', 'Sheet1').rows();
  assert.equal(oauthCalls, 2, 'the next request re-authenticates');
});

test('OrderSheets.selectedId: cross-instance cache, isolation, TTL and 400/404 invalidation', async () => {
  clearSelectedSheetIdCache(); sheetsCalls = [];
  const prev = OrderSheets.prototype.getAccessToken;
  OrderSheets.prototype.getAccessToken = async () => 'synthetic-access-token';
  try {
    let metaReads = 0, valuesStatus = 200;
    sheetsResponder = url => {
      if (url.search.includes('fields=sheets')) { metaReads++; return Response.json({sheets: [{properties: {sheetId: 0, title: 'Sheet1'}}, {properties: {sheetId: 42, title: 'Other'}}]}); }
      if (valuesStatus !== 200) return Response.json({error: {code: valuesStatus}}, {status: valuesStatus});
      return Response.json({values: []});
    };
    assert.equal(await new OrderSheets('{}', 'spreadsheet-1', 'Sheet1').selectedId(), 0);
    assert.equal(await new OrderSheets('{}', 'spreadsheet-1', 'Sheet1').selectedId(), 0);
    assert.equal(metaReads, 1, 'second instance reuses the isolate cache');
    assert.equal(await new OrderSheets('{}', 'spreadsheet-2', 'Sheet1').selectedId(), 0);
    assert.equal(metaReads, 2, 'different spreadsheet is isolated');
    assert.equal(await new OrderSheets('{}', 'spreadsheet-1', 'Other').selectedId(), 42);
    assert.equal(metaReads, 3, 'different tab name is isolated');
    await assert.rejects(new OrderSheets('{}', 'spreadsheet-1', 'Missing').selectedId(), e => e.code === 'SHEET_MISSING');
    await assert.rejects(new OrderSheets('{}', 'spreadsheet-1', 'Missing').selectedId(), e => e.code === 'SHEET_MISSING');
    assert.equal(metaReads, 5, 'a missing tab is never cached');

    for (const status of [404, 400]) {
      valuesStatus = status;
      const before = metaReads;
      await assert.rejects(new OrderSheets('{}', 'spreadsheet-1', 'Sheet1').rows(), e => e.code === 'SHEETS_UNAVAILABLE');
      valuesStatus = 200;
      await new OrderSheets('{}', 'spreadsheet-1', 'Sheet1').selectedId();
      assert.equal(metaReads, before + 1, `HTTP ${status} forces the tab ID to be re-resolved`);
    }
    await new OrderSheets('{}', 'spreadsheet-2', 'Sheet1').selectedId();
    const afterHits = metaReads;
    clock += 600001;
    await new OrderSheets('{}', 'spreadsheet-2', 'Sheet1').selectedId();
    assert.equal(metaReads, afterHits + 1, 'entries expire after the TTL');

    const beforeMismatch = metaReads;
    sheetsResponder = url => {
      if (url.search.includes('fields=sheets')) { metaReads++; return Response.json({sheets: [{properties: {sheetId: 99, title: 'Sheet1'}}]}); }
      return Response.json({valueRanges: [{valueRange: {range: "'RenamedSheet'!A2:R2", values: [[]]}}]});
    };
    await assert.rejects(
      new OrderSheets('{}', 'spreadsheet-2', 'Sheet1').locateForDelete('11111111-1111-4111-8111-111111111111'),
      e => e.code === 'ORDER_METADATA_CONFLICT' && e.status === 409,
    );
    assert.equal(await new OrderSheets('{}', 'spreadsheet-2', 'Sheet1').selectedId(), 99);
    assert.equal(metaReads, beforeMismatch + 1, 'foreign-sheet range mismatch clears cached tab ID');
  } finally { OrderSheets.prototype.getAccessToken = prev; }
});

test('verifyAccessToken: one importKey per kid per JWKS lifetime, re-import after refresh', async () => {
  const env = {ACCESS_TEAM_DOMAIN: 'perf-test.cloudflareaccess.com', ACCESS_AUDIENCE: 'perf-aud', ADMIN_EMAILS: 'admin@example.invalid'};
  const jwk = await crypto.subtle.exportKey('jwk', rsa.publicKey); jwk.kid = 'perf-key';
  let jwksCalls = 0;
  const fetcher = async url => { assert.equal(String(url), 'https://perf-test.cloudflareaccess.com/cdn-cgi/access/certs'); jwksCalls++; return Response.json({keys: [jwk]}); };
  const encode = x => Buffer.from(JSON.stringify(x)).toString('base64url');
  const token = async () => {
    const now = Math.floor(Date.now() / 1000);
    const input = `${encode({alg: 'RS256', kid: 'perf-key'})}.${encode({sub: 's', email: 'admin@example.invalid', iss: 'https://perf-test.cloudflareaccess.com', aud: 'perf-aud', iat: now, exp: now + 3600})}`;
    return `${input}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', rsa.privateKey, new TextEncoder().encode(input))).toString('base64url')}`;
  };
  const subtle = globalThis.crypto.subtle, realImport = subtle.importKey;
  let imports = 0;
  subtle.importKey = function (...args) { if (args[0] === 'jwk') imports++; return realImport.apply(this, args); };
  try {
    const valid = await token();
    for (let i = 0; i < 5; i++) assert.equal((await verifyAccessToken(valid, env, fetcher)).role, 'admin');
    assert.equal(jwksCalls, 1); assert.equal(imports, 1, 'cached CryptoKey reused within the JWKS lifetime');
    const forged = valid.slice(0, valid.lastIndexOf('.') + 1) + 'AAAA';
    await assert.rejects(verifyAccessToken(forged, env, fetcher), e => e.status === 401, 'cached key still rejects forged signatures');
    clock += 300001;
    assert.equal((await verifyAccessToken(await token(), env, fetcher)).role, 'admin');
    assert.equal(jwksCalls, 2); assert.equal(imports, 2, 'JWKS refresh drops and re-imports the key');
  } finally { subtle.importKey = realImport; }
});

test('adminPolicy: 120/min read cap, fail-closed 503, bounded expired cleanup that never breaks requests', async () => {
  const app = policyApp();
  const db = createSQLiteTestDatabase();
  for (const file of ['0001_catalog.sql', '0002_order_operations.sql'])
    for (const sql of fs.readFileSync(path.join(root, 'migrations', file), 'utf8').split(/;\s*(?=CREATE |$)/).filter(x => x.trim())) await db.prepare(sql).run();
  const get = env => app.request('https://admin-api.internal/api/orders', {}, env);
  const count = async where => (await db.prepare(`SELECT COUNT(*) AS n FROM admin_request_limits WHERE ${where}`).first()).n;

  clock = (Math.floor(clock / 60000) + 1) * 60000 + 1000;
  let window = Math.floor(clock / 60000) * 60;
  for (let i = 0; i < 150; i++) await db.prepare('INSERT INTO admin_request_limits(identity,bucket,window_start,count) VALUES(?,?,?,1)').bind('old-' + i, 'read', window - 600).run();
  await db.prepare('INSERT INTO admin_request_limits(identity,bucket,window_start,count) VALUES(?,?,?,1)').bind('recent', 'read', window - 120).run();

  for (let i = 0; i < 120; i++) assert.equal((await get({CATALOG_DB: db})).status, 200);
  assert.equal((await get({CATALOG_DB: db})).status, 429, '121st read in a window is limited');
  assert.equal(await count(`window_start < ${window - 300}`), 50, 'cleanup deletes at most 100 expired rows');
  assert.equal(await count(`identity = 'recent'`), 1, 'rows inside the retention window are kept');
  assert.equal(await count(`identity = 'admin@example.invalid'`), 1, 'the live limit row is untouched');

  clock += 60000; window += 60;
  assert.equal((await get({CATALOG_DB: db})).status, 200, 'a new window resets the cap');
  assert.equal(await count(`window_start < ${window - 300}`), 0, 'next minute continues the bounded cleanup');

  const failingDelete = {prepare: sql => { if (sql.startsWith('DELETE')) throw Error('synthetic cleanup failure'); return db.prepare(sql); }};
  clock += 60000;
  assert.equal((await get({CATALOG_DB: failingDelete})).status, 200, 'cleanup failure never affects the request');
  const rejectingDelete = {prepare: sql => sql.startsWith('DELETE') ? {bind: () => ({run: async () => { throw Error('synthetic cleanup rejection'); }})} : db.prepare(sql)};
  clock += 60000;
  assert.equal((await get({CATALOG_DB: rejectingDelete})).status, 200, 'async cleanup rejection never affects the request');

  const brokenLimit = {prepare: () => ({bind: () => ({first: async () => { throw Error('synthetic D1 outage'); }})})};
  const outage = await get({CATALOG_DB: brokenLimit});
  assert.equal(outage.status, 503); assert.equal((await outage.json()).code, 'ADMIN_LIMIT_UNAVAILABLE');
  db.close();
});
