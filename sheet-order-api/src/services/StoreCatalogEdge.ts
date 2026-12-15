// 邊緣 7-11 門市快速搜尋（手抄單 /api/manual-orders/stores 優先走 L1 Isolate → L2 PoP Edge Cache → L3 R2，免穿過 Tunnel 打家裡 XAMPP 全檔掃描）：
// 僅在 SHARED_CVS_STORES 有最新 CSV 時啟用，無資料或讀取失敗自動回退至既有 checkoutGateway(store_search)。
import { listSharedCvsStores } from "./SharedStores";

export interface EdgeStoreMatch {
  id: string;
  name: string;
  address: string;
}

export type EdgeStoreCacheSource = "l1" | "l2" | "r2";

export interface EdgeStoreSearchResult {
  data: EdgeStoreMatch[];
  source: EdgeStoreCacheSource;
  version: string;
  loadMs: number;
  searchMs: number;
}

const CACHE_TTL_SECONDS = 300;
const CACHE_TTL_MS = CACHE_TTL_SECONDS * 1000;
const EDGE_CACHE_KEY = "https://lopokao.767780.xyz/__edge-cache/shared-stores-latest.v1";
const VERSION_CSV_PATTERN = /^(\d{14}-[0-9a-f]{6})\.csv$/;

type EdgeCache = {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
  delete(key: string): Promise<boolean>;
};

interface CachedDataset {
  version: string;
  sha256: string;
  text: string;
  lower: string;
  expiresAt: number;
}

let cachedDataset: CachedDataset | null = null;

function edgeCache(): EdgeCache | null {
  return typeof caches === "undefined" ? null : (caches as unknown as { default?: EdgeCache }).default ?? null;
}

function parseSimpleCsvLine(line: string): string[] {
  if (!line.includes('"')) return line.split(",");
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"' && quoted && line[i + 1] === '"') { cell += '"'; i += 1; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) { cells.push(cell); cell = ""; }
    else cell += ch;
  }
  cells.push(cell);
  return cells;
}

export async function findLatestSharedVersion(bucket: R2Bucket): Promise<{ version: string; sha256: string } | null> {
  // 僅列出頂層 `20*.csv`（約 2 筆），避免掃描整個 bucket 的 blobs/ 與 pkg/ 共享包物件
  const listing = await bucket.list({ prefix: "2", delimiter: "/", include: ["customMetadata"] });
  let latest: { version: string; sha256: string } | null = null;
  for (const obj of listing.objects) {
    const match = obj.key.match(VERSION_CSV_PATTERN);
    if (!match?.[1]) continue;
    const version = match[1];
    if (!latest || version > latest.version) {
      latest = { version, sha256: obj.customMetadata?.sha256 || "" };
    }
  }
  if (latest) return latest;
  const fallback = await listSharedCvsStores(bucket);
  const first = fallback.versions[0];
  return first?.version ? { version: first.version, sha256: first.sha256 || "" } : null;
}

async function loadLatestSharedCsv(
  bucket: R2Bucket,
  waitUntil?: (promise: Promise<unknown>) => void
): Promise<{ dataset: CachedDataset; source: EdgeStoreCacheSource } | null> {
  const now = Date.now();
  if (cachedDataset && cachedDataset.expiresAt > now) {
    return { dataset: cachedDataset, source: "l1" };
  }

  // L2：Cloudflare PoP Edge Cache（同機房跨 Isolate 共用，避免每次冷 Isolate 重打 R2）
  const cache = edgeCache();
  if (cache) {
    try {
      const hit = await cache.match(EDGE_CACHE_KEY);
      if (hit) {
        const version = hit.headers.get("X-Store-Version") || "";
        const sha256 = hit.headers.get("X-Store-Sha256") || "";
        const text = await hit.text();
        if (version && text) {
          cachedDataset = { version, sha256, text, lower: text.toLowerCase(), expiresAt: now + CACHE_TTL_MS };
          return { dataset: cachedDataset, source: "l2" };
        }
      }
    } catch { /* Edge Cache 異常時直接降級至 R2 */ }
  }

  // L3：R2 SHARED_CVS_STORES
  const latest = await findLatestSharedVersion(bucket);
  if (!latest?.version) return null;
  if (cachedDataset && cachedDataset.version === latest.version) {
    cachedDataset.expiresAt = now + CACHE_TTL_MS;
    return { dataset: cachedDataset, source: "l1" };
  }
  const obj = await bucket.get(`${latest.version}.csv`);
  if (!obj) return null;
  const text = await obj.text();
  cachedDataset = {
    version: latest.version,
    sha256: latest.sha256,
    text,
    lower: text.toLowerCase(),
    expiresAt: now + CACHE_TTL_MS
  };

  if (cache) {
    const putPromise = cache.put(
      EDGE_CACHE_KEY,
      new Response(text, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}`,
          "X-Store-Version": latest.version,
          "X-Store-Sha256": latest.sha256
        }
      })
    ).catch(() => {});
    if (waitUntil) waitUntil(putPromise);
    else await putPromise;
  }

  return { dataset: cachedDataset, source: "r2" };
}

/** 供 /api/stores/catalog 回傳最新共享 CSV（帶 ETag 與 5 分鐘私有快取） */
export async function getLatestSharedCatalog(
  bucket: R2Bucket,
  waitUntil?: (promise: Promise<unknown>) => void
): Promise<{ version: string; sha256: string; text: string } | null> {
  const loaded = await loadLatestSharedCsv(bucket, waitUntil);
  return loaded ? { version: loaded.dataset.version, sha256: loaded.dataset.sha256, text: loaded.dataset.text } : null;
}

/**
 * 單次原始緩衝區 indexOf 搜尋（7,424 筆僅 ~0.3ms CPU，與 PHP app_manual_stores 相同最多回傳 30 筆）。
 * 回傳命中快取層與各段耗時供 Server-Timing 觀測；找不到共享資料時回傳 null 讓呼叫端降級至 XAMPP。
 */
export async function searchSharedStoresAtEdgeDetailed(
  bucket: R2Bucket,
  rawQuery: string,
  { limit = 30, waitUntil }: { limit?: number; waitUntil?: (promise: Promise<unknown>) => void } = {}
): Promise<EdgeStoreSearchResult | null> {
  const query = rawQuery.trim();
  if (!query) return { data: [], source: "l1", version: "", loadMs: 0, searchMs: 0 };
  const t0 = Date.now();
  const loaded = await loadLatestSharedCsv(bucket, waitUntil);
  const t1 = Date.now();
  if (!loaded) return null;

  const needle = query.toLowerCase();
  const { text, lower, version } = loaded.dataset;
  const results: EdgeStoreMatch[] = [];
  let offset = 0;
  const len = lower.length;

  while (offset < len) {
    const hit = lower.indexOf(needle, offset);
    if (hit === -1) break;
    const ls = text.lastIndexOf("\n", hit);
    const start = ls === -1 ? 0 : ls + 1;
    const le = text.indexOf("\n", hit);
    const end = le === -1 ? len : le;
    offset = end + 1;

    const line = text.slice(start, end > start && text.charCodeAt(end - 1) === 13 ? end - 1 : end);
    if (!line) continue;
    const row = parseSimpleCsvLine(line);
    if (row.length !== 6) continue;
    const code = row[2]?.trim() || "";
    const name = row[4]?.trim() || "";
    const address = row[5]?.trim() || "";
    if (!/^\d{6}$/.test(code)) continue;
    if (!code.toLowerCase().includes(needle) && !name.toLowerCase().includes(needle) && !address.toLowerCase().includes(needle)) {
      continue;
    }
    results.push({ id: code, name, address });
    if (results.length >= limit) break;
  }
  const t2 = Date.now();
  return {
    data: results,
    source: loaded.source,
    version,
    loadMs: t1 - t0,
    searchMs: t2 - t1
  };
}

export async function searchSharedStoresAtEdge(bucket: R2Bucket, rawQuery: string, limit = 30): Promise<EdgeStoreMatch[] | null> {
  const result = await searchSharedStoresAtEdgeDetailed(bucket, rawQuery, { limit });
  return result ? result.data : null;
}

export function resetEdgeStoreCatalogCache(waitUntil?: (promise: Promise<unknown>) => void): void {
  cachedDataset = null;
  const cache = edgeCache();
  if (!cache) return;
  const delPromise = cache.delete(EDGE_CACHE_KEY).catch(() => false);
  if (waitUntil) waitUntil(delPromise);
}
