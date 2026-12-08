// 邊緣 7-11 門市快速搜尋（手抄單 /api/manual-orders/stores 優先走 Cloudflare R2 + Isolate 快取，免穿過 Tunnel 打家裡 XAMPP 全檔掃描）：
// 僅在 SHARED_CVS_STORES 有最新 CSV 時啟用，無資料或讀取失敗自動回退至既有 checkoutGateway(store_search)。
import { listSharedCvsStores } from "./SharedStores";

export interface EdgeStoreMatch {
  id: string;
  name: string;
  address: string;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedDataset: { version: string; sha256: string; text: string; lower: string; expiresAt: number } | null = null;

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

async function loadLatestSharedCsv(bucket: R2Bucket): Promise<{ version: string; sha256: string; text: string; lower: string } | null> {
  const now = Date.now();
  if (cachedDataset && cachedDataset.expiresAt > now) return cachedDataset;
  const { versions } = await listSharedCvsStores(bucket);
  const latest = versions[0];
  if (!latest?.version) return null;
  if (cachedDataset && cachedDataset.version === latest.version) {
    cachedDataset.expiresAt = now + CACHE_TTL_MS;
    return cachedDataset;
  }
  const obj = await bucket.get(`${latest.version}.csv`);
  if (!obj) return null;
  const text = await obj.text();
  cachedDataset = {
    version: latest.version,
    sha256: latest.sha256 || "",
    text,
    lower: text.toLowerCase(),
    expiresAt: now + CACHE_TTL_MS
  };
  return cachedDataset;
}

/** 供 /api/stores/catalog 回傳最新共享 CSV（帶 ETag 與 5 分鐘私有快取） */
export async function getLatestSharedCatalog(bucket: R2Bucket): Promise<{ version: string; sha256: string; text: string } | null> {
  const ds = await loadLatestSharedCsv(bucket);
  return ds ? { version: ds.version, sha256: ds.sha256, text: ds.text } : null;
}

/**
 * 單次原始緩衝區 indexOf 搜尋（7,422 筆僅 ~0.3ms CPU，與 PHP app_manual_stores 相同最多回傳 30 筆）。
 * 找不到任何共享資料時回傳 null，讓呼叫端無縫降級到 XAMPP checkoutGateway。
 */
export async function searchSharedStoresAtEdge(bucket: R2Bucket, rawQuery: string, limit = 30): Promise<EdgeStoreMatch[] | null> {
  const query = rawQuery.trim();
  if (!query) return [];
  const ds = await loadLatestSharedCsv(bucket);
  if (!ds) return null;

  const needle = query.toLowerCase();
  const { text, lower } = ds;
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
  return results;
}

export function resetEdgeStoreCatalogCache(): void {
  cachedDataset = null;
}
