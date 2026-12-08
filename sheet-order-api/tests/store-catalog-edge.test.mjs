import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let instanceSeq = 0;
async function loadEdgeModule() {
  const built = await esbuild.build({
    entryPoints: [path.join(root, 'src/services/StoreCatalogEdge.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    write: false
  });
  const code = `${built.outputFiles[0].text}\n// isolate=${++instanceSeq}`;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('StoreCatalogEdge uses L1 isolate cache, L2 PoP caches.default, prefix list, and clears both on reset', async () => {
  const mod = await loadEdgeModule();
  const csv = [
    '新北市,新店區,294647,安成街,安成,新北市新店區安成街35號29號',
    '台北市,中山區,238681,民生東路,林北,台北市中山區民生東路一段46號',
    '桃園市,平鎮區,290922,大興街,赫利,桃園市平鎮區大興街28號'
  ].join('\n');

  const cacheStore = new Map();
  let cachePuts = 0;
  let cacheDeletes = 0;
  const origCaches = globalThis.caches;
  globalThis.caches = {
    default: {
      async match(key) {
        const res = cacheStore.get(key);
        return res ? res.clone() : undefined;
      },
      async put(key, response) {
        cachePuts += 1;
        cacheStore.set(key, response.clone());
      },
      async delete(key) {
        cacheDeletes += 1;
        return cacheStore.delete(key);
      }
    }
  };

  let listCalls = 0;
  let lastListOpts = null;
  let getCalls = 0;
  const bucket = {
    async list(opts) {
      listCalls += 1;
      lastListOpts = opts;
      return {
        objects: [
          { key: '20261208093518-c9452e.csv', customMetadata: { sha256: 'a'.repeat(64) } },
          { key: '20261207070723-f6a310.csv', customMetadata: { sha256: 'b'.repeat(64) } }
        ]
      };
    },
    async get(key) {
      getCalls += 1;
      if (key !== '20261208093518-c9452e.csv') return null;
      return { text: async () => csv };
    }
  };

  try {
    // 1. Cold miss -> L3 R2 (with prefix: "2", delimiter: "/")
    const r1 = await mod.searchSharedStoresAtEdgeDetailed(bucket, '294647');
    assert.equal(r1.source, 'r2');
    assert.equal(r1.data.length, 1);
    assert.equal(r1.data[0].name, '安成');
    assert.equal(listCalls, 1);
    assert.equal(lastListOpts.prefix, '2');
    assert.equal(lastListOpts.delimiter, '/');
    assert.equal(getCalls, 1);
    assert.equal(cachePuts, 1);

    // 2. Warm same isolate -> L1 (zero R2 calls)
    const r2 = await mod.searchSharedStoresAtEdgeDetailed(bucket, '民生');
    assert.equal(r2.source, 'l1');
    assert.equal(r2.data.length, 1);
    assert.equal(r2.data[0].id, '238681');
    assert.equal(listCalls, 1);
    assert.equal(getCalls, 1);

    // 3. Simulated cold new isolate (re-imported module) -> L2 caches.default hit (zero R2 calls!)
    const mod2 = await loadEdgeModule();
    const r3 = await mod2.searchSharedStoresAtEdgeDetailed(bucket, '赫利');
    assert.equal(r3.source, 'l2');
    assert.equal(r3.data.length, 1);
    assert.equal(r3.data[0].id, '290922');
    assert.equal(listCalls, 1);
    assert.equal(getCalls, 1);

    // 4. Reset clears both L1 and L2 -> next query reloads from R2
    const pending = [];
    mod2.resetEdgeStoreCatalogCache((p) => pending.push(p));
    await Promise.all(pending);
    assert.equal(cacheDeletes, 1);
    const r4 = await mod2.searchSharedStoresAtEdgeDetailed(bucket, '268589');
    assert.equal(r4.source, 'r2');
    assert.equal(r4.data.length, 0);
    assert.equal(listCalls, 2);
    assert.equal(getCalls, 2);
  } finally {
    globalThis.caches = origCaches;
  }
});
