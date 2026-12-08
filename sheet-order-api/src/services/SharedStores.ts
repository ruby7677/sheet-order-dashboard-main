// 兩站後台共享的 7-11 門市抓取 CSV（私有 R2 bucket：SHARED_CVS_STORES，不掛公開網域）：
// 一版一個 <version>.csv（6 欄無標題列），customMetadata 記來源站、抓取時間、筆數、sha256（不含管理員身分）。
// 寫入時維持在 Workers Free 10ms CPU 額度內：只驗大小（2 MB）、首列 6 欄與第 3 欄 6 碼店號、單迴圈數換行得出筆數（5,000–20,000）及 WebCrypto sha256，並只保留最新 2 版。
export const SHARED_CVS_MAX_BYTES = 2 * 1024 * 1024;
export const SHARED_CVS_MIN_ROWS = 5000;
export const SHARED_CVS_MAX_ROWS = 20_000;
export const SHARED_CVS_KEEP_VERSIONS = 2;
export const SHARED_CVS_SOURCE = "lopokao";
export const SHARED_CVS_VERSION_PATTERN = /^\d{14}-[0-9a-f]{6}$/;

const OBJECT_PATTERN = /^(\d{14}-[0-9a-f]{6})\.csv$/;
const MAX_FIRST_LINE_BYTES = 4096;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const utf8Decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });

export function newSharedVersionId(now = new Date(), random = crypto.getRandomValues(new Uint8Array(3))): string {
  const stamp = now.toISOString().replace(/\D/g, "").slice(0, 14);
  return `${stamp}-${[...random].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function parseSingleCsvLine(line: string): string[] | null {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"' && quoted && line[i + 1] === '"') {
      cell += '"';
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      cells.push(cell);
      cell = "";
    } else {
      cell += char;
    }
  }
  if (quoted) return null;
  cells.push(cell);
  return cells;
}

/** 輕量驗證：確認非 BOM、首列為合法 6 欄門市（第 3 欄 6 碼數字）、無空行與 NUL，並計算總筆數。 */
export function validateSharedCsvBytes(bytes: Uint8Array, { minRows = SHARED_CVS_MIN_ROWS, maxRows = SHARED_CVS_MAX_ROWS } = {}): { ok: true; rows: number } | { ok: false; error: string } {
  const len = bytes.byteLength;
  if (len === 0) return { ok: false, error: "CSV 內容為空" };
  if (len > SHARED_CVS_MAX_BYTES) return { ok: false, error: "門市 CSV 超過 2 MB 上限" };
  if (len >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { ok: false, error: "共享 CSV 不可包含 UTF-8 BOM" };
  }

  let firstNl = bytes.indexOf(0x0a);
  if (firstNl === -1) firstNl = len;
  if (firstNl > MAX_FIRST_LINE_BYTES) return { ok: false, error: "首列過長，請確認為門市 CSV" };
  const firstEnd = firstNl > 0 && bytes[firstNl - 1] === 0x0d ? firstNl - 1 : firstNl;
  let firstLine: string;
  try {
    firstLine = utf8Decoder.decode(bytes.subarray(0, firstEnd));
  } catch {
    return { ok: false, error: "CSV 不是有效的 UTF-8 編碼" };
  }
  const firstCells = parseSingleCsvLine(firstLine);
  if (!firstCells || firstCells.length !== 6) {
    return { ok: false, error: "首列必須剛好為 6 欄（縣市,鄉鎮區,店號,路名,店名,地址）" };
  }
  for (const field of firstCells) {
    if (CONTROL_CHARS.test(field)) return { ok: false, error: "首列包含不允許的控制字元" };
  }
  const [city, district, code, , name, address] = firstCells.map((cell) => cell.trim());
  if (!city || !district || !/^\d{6}$/.test(code ?? "") || !name || !address) {
    return { ok: false, error: "首列格式不正確（請先移除標題列並確認第 3 欄為 6 碼店號、地址非空）" };
  }

  // 使用原生 Uint8Array.includes / indexOf（V8 C++ memchr），將 8,000 列（~900 KB）掃描壓在 1ms 內
  if (bytes.includes(0x00)) return { ok: false, error: "CSV 包含不允許的空字元" };
  let rows = 0;
  let pos = 0;
  while (pos < len) {
    const nl = bytes.indexOf(0x0a, pos);
    const lineEnd = nl === -1 ? len : nl;
    let hasContent = false;
    const endTrim = lineEnd > pos && bytes[lineEnd - 1] === 0x0d ? lineEnd - 1 : lineEnd;
    if (endTrim > pos) {
      // 大多數資料列首字元即非空白，可 O(1) 跳過逐字檢查；只有首字為空白／Tab 時才往後找
      const firstByte = bytes[pos];
      if (firstByte !== 0x20 && firstByte !== 0x09) {
        hasContent = true;
      } else {
        for (let k = pos + 1; k < endTrim; k += 1) {
          if (bytes[k] !== 0x20 && bytes[k] !== 0x09) {
            hasContent = true;
            break;
          }
        }
      }
    }
    if (!hasContent) return { ok: false, error: "共享 CSV 不可包含空行" };
    rows += 1;
    if (nl === -1) break;
    pos = nl + 1;
  }

  if (rows < minRows || rows > maxRows) {
    return { ok: false, error: `門市筆數異常（共 ${rows} 筆，需介於 ${minRows.toLocaleString()} 至 ${maxRows.toLocaleString()} 筆）` };
  }
  return { ok: true, rows };
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export interface SharedStoreVersion {
  version: string;
  source: string;
  fetched_at: string;
  count: number;
  sha256: string;
  size: number;
  has_package?: boolean;
}

export type SaveSharedStoresResult =
  | { ok: true; version: string; source: string; fetched_at: string; count: number; sha256: string }
  | { ok: false; status: 400; error: string };

async function listSortedSharedObjects(bucket: R2Bucket, includeMetadata: boolean): Promise<{
  items: Array<{ key: string; version: string; object: R2Object }>;
  packageVersions: Set<string>;
}> {
  const listing = await bucket.list(includeMetadata ? { include: ["customMetadata"] } : {});
  const items: Array<{ key: string; version: string; object: R2Object }> = [];
  const packageVersions = new Set<string>();
  for (const object of listing.objects) {
    const match = object.key.match(OBJECT_PATTERN);
    if (match?.[1]) {
      items.push({ key: object.key, version: match[1], object });
      continue;
    }
    const pkgMatch = object.key.match(/^pkg\/(\d{14}-[0-9a-f]{6})\/meta\.json$/);
    if (pkgMatch?.[1]) packageVersions.add(pkgMatch[1]);
  }
  items.sort((a, b) => (a.version < b.version ? 1 : a.version > b.version ? -1 : 0));
  return { items, packageVersions };
}

async function protectedVersions(bucket: R2Bucket): Promise<Set<string>> {
  const keep = new Set<string>();
  try {
    const refObj = await bucket.get("refs/chaoji.json");
    if (refObj) {
      const ref = await refObj.json<{ current?: unknown; keep?: unknown }>();
      if (typeof ref.current === "string") keep.add(ref.current);
      if (Array.isArray(ref.keep)) {
        for (const v of ref.keep) if (typeof v === "string") keep.add(v);
      }
    }
  } catch { /* 無法讀取引用檔時照既有規則只留最新 2 版 */ }
  return keep;
}

export async function listSharedCvsStores(bucket: R2Bucket): Promise<{ versions: SharedStoreVersion[] }> {
  const { items: sorted, packageVersions } = await listSortedSharedObjects(bucket, true);
  const items = sorted.slice(0, SHARED_CVS_KEEP_VERSIONS);
  const versions = items.map(({ version, object }) => {
    const meta = object.customMetadata || {};
    const parsedCount = Number(meta.count);
    return {
      version,
      source: meta.source || "",
      fetched_at: meta.fetchedAt || (object.uploaded instanceof Date ? object.uploaded.toISOString() : ""),
      count: Number.isInteger(parsedCount) && parsedCount > 0 ? parsedCount : 0,
      sha256: meta.sha256 || "",
      size: object.size,
      has_package: packageVersions.has(version)
    };
  });
  return { versions };
}

export async function saveSharedCvsStores(
  bucket: R2Bucket,
  bytes: Uint8Array,
  rawFetchedAt?: string | null,
): Promise<SaveSharedStoresResult> {
  const checked = validateSharedCsvBytes(bytes);
  if (!checked.ok) return { ok: false, status: 400, error: checked.error };

  const sha256 = await sha256Hex(bytes);
  const trimmed = (rawFetchedAt || "").trim();
  const parsedTime = trimmed ? Date.parse(trimmed) : NaN;
  const fetchedAt = Number.isFinite(parsedTime) ? new Date(parsedTime).toISOString() : new Date().toISOString();
  const version = newSharedVersionId();

  await bucket.put(`${version}.csv`, bytes, {
    httpMetadata: { contentType: "text/csv; charset=utf-8" },
    customMetadata: {
      source: SHARED_CVS_SOURCE,
      fetchedAt,
      count: String(checked.rows),
      sha256
    }
  });

  const [{ items: all, packageVersions }, pinned] = await Promise.all([
    listSortedSharedObjects(bucket, false),
    protectedVersions(bucket)
  ]);
  const staleKeys: string[] = [];
  for (const item of all.slice(SHARED_CVS_KEEP_VERSIONS)) {
    if (pinned.has(item.version)) continue;
    staleKeys.push(item.key);
    if (packageVersions.has(item.version)) staleKeys.push(`pkg/${item.version}/meta.json`);
  }
  if (staleKeys.length) await bucket.delete(staleKeys);

  return { ok: true, version, source: SHARED_CVS_SOURCE, fetched_at: fetchedAt, count: checked.rows, sha256 };
}

export async function getSharedCvsStoreObject(bucket: R2Bucket, version: string): Promise<R2ObjectBody | null> {
  if (!SHARED_CVS_VERSION_PATTERN.test(version)) return null;
  return bucket.get(`${version}.csv`);
}
