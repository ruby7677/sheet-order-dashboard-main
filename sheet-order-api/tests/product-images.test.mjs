import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const project = fileURLToPath(new URL('../', import.meta.url));
const esbuild = createRequire(new URL('../node_modules/wrangler/package.json', import.meta.url))('esbuild');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lopokao-product-image-test-'));
try {
  const entry = path.join(temp, 'entry.ts');
  fs.writeFileSync(entry, `export {default as app} from ${JSON.stringify(path.join(project, 'src/index.ts'))};export {isWebp,productImageFileName,productImageKeyFromUrl,pruneOrphanProductImages,ORPHAN_IMAGE_GRACE_MS} from ${JSON.stringify(path.join(project, 'src/services/ProductImageService.ts'))};`);
  const out = path.join(temp, 'bundle.mjs');
  await esbuild.build({ entryPoints: [entry], outfile: out, bundle: true, platform: 'browser', format: 'esm', nodePaths: [path.join(project, 'node_modules')] });
  const { app, isWebp, productImageFileName, productImageKeyFromUrl, pruneOrphanProductImages, ORPHAN_IMAGE_GRACE_MS } = await import(pathToFileURL(out).href);

  const webp = (fourcc = 'VP8 ', size = 64) => { const b = new Uint8Array(size); b.set([...'RIFF'].map(c => c.charCodeAt(0)), 0); b.set([...'WEBP'].map(c => c.charCodeAt(0)), 8); b.set([...fourcc].map(c => c.charCodeAt(0)), 12); return b; };
  for (const f of ['VP8 ', 'VP8L', 'VP8X']) assert.equal(isWebp(webp(f)), true, f);
  assert.equal(isWebp(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, ...new Array(40).fill(0)])), false, 'PNG');
  assert.equal(isWebp(new TextEncoder().encode('<!doctype html><html><body>hello world</body></html>')), false, 'HTML');
  assert.equal(isWebp(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')), false, 'SVG');
  assert.equal(isWebp(webp('VP8 ', 2 * 1024 * 1024 + 1)), false, 'over 2MB');
  assert.equal(isWebp(webp('VP8 ', 2 * 1024 * 1024)), true, 'exactly 2MB');
  assert.equal(isWebp(webp('VP8 ', 16)), false, 'too short');
  assert.equal(isWebp(webp('XXXX')), false, 'bad fourcc');
  assert.match(productImageFileName('abc_1', 1700000000000), /^abc_1-\d{13}\.webp$/);

  // Route tests with a real signed Access token, as in security.test.mjs.
  const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey); jwk.kid = 'img-key';
  const puts = [];
  const env = { APP_ENV: 'production', ACCESS_TEAM_DOMAIN: 'img-test.cloudflareaccess.com', ACCESS_AUDIENCE: 'img-audience', ADMIN_EMAILS: 'admin@example.invalid', ADMIN_WRITE_EMAILS: 'admin@example.invalid', ALLOWED_ORIGINS: 'https://dashboard.example.invalid',
    PRODUCT_IMAGE_BASE: 'https://img.example.invalid', PRODUCT_IMAGES: { put: async (key, body, opts) => { puts.push({ key, size: body.byteLength, opts }); } },
    CATALOG_DB: { prepare: () => ({ bind: () => ({ first: async () => ({ count: 1 }) }) }) } };
  globalThis.fetch = async url => { if (String(url) === 'https://img-test.cloudflareaccess.com/cdn-cgi/access/certs') return Response.json({ keys: [jwk] }); throw new Error('Unexpected external request'); };
  const now = Math.floor(Date.now() / 1000), enc = x => Buffer.from(JSON.stringify(x)).toString('base64url');
  const input = `${enc({ alg: 'RS256', kid: 'img-key' })}.${enc({ sub: 'a', email: 'admin@example.invalid', iss: 'https://img-test.cloudflareaccess.com', aud: ['img-audience'], iat: now, exp: now + 600 })}`;
  const token = `${input}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, new TextEncoder().encode(input))).toString('base64url')}`;
  const post = (id, body, type = 'image/webp', e = env) => app.request('https://admin-api.internal/api/product-images/' + id, { method: 'POST', headers: { Origin: 'https://dashboard.example.invalid', 'Cf-Access-Jwt-Assertion': token, 'Content-Type': type }, body }, e);

  assert.equal((await app.request('https://admin-api.internal/api/product-images/p1', { method: 'POST', headers: { Origin: 'https://dashboard.example.invalid', 'Content-Type': 'image/webp' }, body: webp() }, env)).status, 401, 'requires admin');
  assert.equal((await post('p1', webp(), 'image/png')).status, 415);
  assert.equal((await post('p1', webp(), 'image/webp; charset=binary')).status, 200, 'content-type parameters allowed');
  puts.length = 0;
  for (const id of ['..', 'a..b', 'a%2Fb', 'a.b', 'x'.repeat(65)]) assert.ok([400, 404].includes((await post(id, webp())).status), id);
  assert.ok([400, 404].includes((await post('a/b', webp())).status));
  assert.equal((await post('p1', new TextEncoder().encode('<html>not an image at all</html>'))).status, 400);
  assert.equal((await post('p1', webp('VP8 ', 2 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await post('p1', webp(), 'image/webp', { ...env, PRODUCT_IMAGES: undefined })).status, 503);
  assert.equal((await post('p1', webp(), 'image/webp', { ...env, PRODUCT_IMAGE_BASE: undefined })).status, 503);
  const failing = await post('p1', webp(), 'image/webp', { ...env, PRODUCT_IMAGES: { put: async () => { throw new Error('r2 secret detail'); } } });
  assert.equal(failing.status, 503); assert.ok(!(await failing.text()).includes('secret'));
  assert.equal(puts.length, 0, 'rejected requests must not write R2');
  const ok = await post('prod_01-A', webp('VP8L', 128));
  assert.equal(ok.status, 200);
  const result = await ok.json();
  assert.equal(puts.length, 1);
  assert.match(puts[0].key, /^products\/prod_01-A-\d{13}\.webp$/);
  assert.equal(puts[0].opts.httpMetadata.contentType, 'image/webp');
  assert.equal(result.url, 'https://img.example.invalid/media/' + puts[0].key);

  // Orphan image key parsing & grace-period pruning.
  assert.equal(productImageKeyFromUrl('https://img.example.invalid/media/products/p1-1700000000000.webp', 'https://img.example.invalid/'), 'products/p1-1700000000000.webp');
  assert.equal(productImageKeyFromUrl('/media/products/p1-1700000000000.webp', 'https://img.example.invalid'), 'products/p1-1700000000000.webp');
  assert.equal(productImageKeyFromUrl('https://evil.invalid/media/products/p1-1700000000000.webp', 'https://img.example.invalid'), null);
  assert.equal(productImageKeyFromUrl('https://img.example.invalid/media/products/manual.png', 'https://img.example.invalid'), null);
  assert.equal(productImageKeyFromUrl('https://img.example.invalid/media/products/p1-1700000000000.webp', 'http://img.example.invalid'), null);

  const nowMs = 1_700_000_000_000;
  const oldDate = new Date(nowMs - ORPHAN_IMAGE_GRACE_MS - 1);
  const freshDate = new Date(nowMs - 10_000);
  const deletedBatches = [];
  const mockBucket = {
    list: async ({ cursor } = {}) => cursor === 'p2'
      ? { objects: [{ key: 'products/old2-1700000000002.webp', uploaded: oldDate }, { key: 'products/manual.png', uploaded: oldDate }], truncated: false }
      : { objects: [{ key: 'products/keep-1700000000000.webp', uploaded: oldDate }, { key: 'products/fresh-1700000000001.webp', uploaded: freshDate }, { key: 'products/old1-1700000000003.webp', uploaded: oldDate }], truncated: true, cursor: 'p2' },
    delete: async (keys) => { deletedBatches.push(keys); },
  };
  const pruned = await pruneOrphanProductImages(mockBucket, [{ image: 'https://img.example.invalid/media/products/keep-1700000000000.webp' }], 'https://img.example.invalid', nowMs);
  assert.deepEqual(pruned, ['products/old1-1700000000003.webp', 'products/old2-1700000000002.webp']);
  assert.deepEqual(deletedBatches, [['products/old1-1700000000003.webp', 'products/old2-1700000000002.webp']]);
  assert.deepEqual(await pruneOrphanProductImages(mockBucket, [], 'http://img.example.invalid', nowMs), []);

  // Route best-effort: PUT /api/settings/products/:id still returns 200 if R2 list fails.
  const savePayload = JSON.stringify({ products: [{ id: 'p1', name: 'Item', price: 100, stock_quantity: 5, stock_status: 'available', is_active: true }], delivery: {} });
  const saveEnv = {
    ...env,
    PRODUCT_IMAGES: { put: async () => {}, list: async () => { throw new Error('r2 list failed'); }, delete: async () => {} },
    CATALOG_DB: {
      prepare: (sql) => {
        const first = async () => sql.includes('admin_request_limits') ? { count: 1 } : { revision: 1, payload: savePayload, write_ready: 1 };
        return { first, bind: () => ({ first }) };
      },
      batch: async () => [],
    },
  };
  const saveRes = await app.request('https://admin-api.internal/api/settings/products/p1', {
    method: 'PUT',
    headers: { Origin: 'https://dashboard.example.invalid', 'Cf-Access-Jwt-Assertion': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ product: { name: 'Item', price: 100, stock_quantity: 5, stock_status: 'available', is_active: true }, expected_revision: 1 }),
  }, saveEnv);
  assert.equal(saveRes.status, 200, await saveRes.text());

  // Process images GET/POST tests.
  const processUnauth = await app.request('https://admin-api.internal/api/process-images', { headers: { Origin: 'https://dashboard.example.invalid' } }, env);
  assert.equal(processUnauth.status, 401);
  assert.equal((await app.request('https://admin-api.internal/api/process-images', { headers: { Origin: 'https://dashboard.example.invalid', 'Cf-Access-Jwt-Assertion': token } }, { ...env, PRODUCT_IMAGES: undefined })).status, 503);

  const headMap = new Map([['process/2.webp', { uploaded: new Date('2026-12-04T03:00:00.000Z') }]]);
  const procEnv = { ...env, PRODUCT_IMAGES: { ...env.PRODUCT_IMAGES, head: async (k) => headMap.get(k) ?? null } };
  const listRes = await app.request('https://admin-api.internal/api/process-images', { headers: { Origin: 'https://dashboard.example.invalid', 'Cf-Access-Jwt-Assertion': token } }, procEnv);
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.data.length, 4);
  assert.equal(listJson.data[0].updated_at, null);
  assert.equal(listJson.data[1].updated_at, '2026-12-04T03:00:00.000Z');
  assert.equal(listJson.data[1].url, 'https://img.example.invalid/media/process/2.webp');

  const postProc = (slot, body, type = 'image/webp', e = procEnv) => app.request('https://admin-api.internal/api/process-images/' + slot, { method: 'POST', headers: { Origin: 'https://dashboard.example.invalid', 'Cf-Access-Jwt-Assertion': token, 'Content-Type': type }, body }, e);
  assert.equal((await app.request('https://admin-api.internal/api/process-images/1', { method: 'POST', headers: { Origin: 'https://dashboard.example.invalid', 'Content-Type': 'image/webp' }, body: webp() }, procEnv)).status, 401);
  for (const s of ['0', '5', 'abc']) assert.equal((await postProc(s, webp())).status, 400);
  assert.equal((await postProc('1', webp(), 'image/png')).status, 415);
  assert.equal((await postProc('1', new TextEncoder().encode('not-webp'))).status, 400);
  assert.equal((await postProc('1', webp('VP8 ', 2 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await postProc('1', webp(), 'image/webp', { ...procEnv, PRODUCT_IMAGES: undefined })).status, 503);
  assert.equal((await postProc('1', webp(), 'image/webp', { ...procEnv, PRODUCT_IMAGES: { put: async () => { throw new Error('r2 down'); } } })).status, 503);

  puts.length = 0;
  const procOk = await postProc('2', webp('VP8X', 96));
  assert.equal(procOk.status, 200);
  const procJson = await procOk.json();
  assert.equal(puts.length, 1);
  assert.equal(puts[0].key, 'process/2.webp');
  assert.equal(procJson.slot, 2);
  assert.equal(procJson.url, 'https://img.example.invalid/media/process/2.webp');
  assert.ok(typeof procJson.updated_at === 'string' && procJson.updated_at.length > 0);
  console.log('PASS: product image WebP validation, auth, size/type/id guards, R2 key, URL and orphan pruning.');
} finally {
  if (path.resolve(temp).startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(temp).startsWith('lopokao-product-image-test-')) fs.rmSync(temp, { recursive: true, force: true });
}
