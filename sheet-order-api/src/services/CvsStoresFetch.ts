// 後台「抓取最新門市」：由 Worker 代管理員向 7-11 官方電子地圖（emap.pcsc.com.tw）查詢門市，
// 流程與 scripts/fetch_711_stores.py 相同（GetTown → 批內並發 SearchStore）。瀏覽器無法直接呼叫官方 API（跨網域、需要 Origin／Referer）。
// 效能優化：GetTown 結果以 Edge Cache 快取 24 小時（全台省下 107 次重複查詢）；批內改用 Promise.all 並發＋零正則 indexOf XML 解析，維持在 Workers Free 10ms CPU 額度內。

const EMAP_URL = "https://emap.pcsc.com.tw/EMapSDK.aspx";
const EMAP_HEADERS = {
  "Content-Type": "application/x-www-form-urlencoded",
  "Origin": "https://emap.pcsc.com.tw",
  "Referer": "https://emap.pcsc.com.tw/default.aspx",
  "X-Requested-With": "XMLHttpRequest",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36"
};
/** 官方 cityid；24 是連江（馬祖）、25 才是金門（與 Python 腳本相同）。縣市必須與 CVS_CITY_SLUGS 一致（測試比對）。 */
export const EMAP_CITY_IDS: Record<string, string> = {
  "台北市": "01", "基隆市": "02", "新北市": "03", "桃園市": "04", "新竹市": "05", "新竹縣": "06", "苗栗縣": "07", "台中市": "08",
  "彰化縣": "10", "南投縣": "11", "雲林縣": "12", "嘉義市": "13", "嘉義縣": "14", "台南市": "15", "高雄市": "17", "屏東縣": "19",
  "宜蘭縣": "20", "花蓮縣": "21", "台東縣": "22", "澎湖縣": "23", "連江縣": "24", "金門縣": "25"
};
export const EMAP_TOWNS_PER_REQUEST = 3;
export const EMAP_MAX_TOWNS_PER_REQUEST = 8;
const EMAP_ATTEMPTS = 3;
const EMAP_TIMEOUT_MS = 15_000;
const EMAP_RETRY_BASE_MS = 250;
const MAX_OFFSET = 200;
const TOWN_CACHE_TTL_SECONDS = 86_400;
const TOWN_CACHE_PREFIX = "/__edge-cache/cvs-emap-towns/v1/";

export type EmapStoreRow = [town: string, code: string, name: string, address: string];

type EdgeCache = { match(key: string): Promise<Response | undefined>; put(key: string, response: Response): Promise<void> };
function edgeCache(): EdgeCache | null {
  return typeof caches === "undefined" ? null : (caches as unknown as { default?: EdgeCache }).default ?? null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };
function decodeXml(text: string) {
  if (!text.includes("&")) return text.trim();
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] !== "#") return ENTITIES[entity.toLowerCase()] ?? whole;
    const code = entity.charAt(1).toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  }).trim();
}

function extractTag(xml: string, start: number, end: number, openTag: string, closeTag: string): string {
  const openIdx = xml.indexOf(openTag, start);
  if (openIdx === -1 || openIdx >= end) return "";
  const valStart = openIdx + openTag.length;
  const closeIdx = xml.indexOf(closeTag, valStart);
  if (closeIdx === -1 || closeIdx > end) return "";
  return decodeXml(xml.slice(valStart, closeIdx));
}

/** GetTown 回應 → 鄉鎮名稱（依官方順序） */
export function parseTownNames(xml: string): string[] {
  const towns: string[] = [];
  let pos = 0;
  while ((pos = xml.indexOf("<GeoPosition>", pos)) !== -1) {
    const blockStart = pos + 13;
    const blockEnd = xml.indexOf("</GeoPosition>", blockStart);
    if (blockEnd === -1) break;
    const town = extractTag(xml, blockStart, blockEnd, "<TownName>", "</TownName>");
    if (town) towns.push(town);
    pos = blockEnd + 14;
  }
  return towns;
}

/** SearchStore 回應 → [店號, 店名, 地址]；缺店號的項目略過（店號格式由瀏覽器端與 Python 相同規則檢查） */
export function parseStores(xml: string): [string, string, string][] {
  const stores: [string, string, string][] = [];
  let pos = 0;
  while ((pos = xml.indexOf("<GeoPosition>", pos)) !== -1) {
    const blockStart = pos + 13;
    const blockEnd = xml.indexOf("</GeoPosition>", blockStart);
    if (blockEnd === -1) break;
    const code = extractTag(xml, blockStart, blockEnd, "<POIID>", "</POIID>");
    if (code) {
      const name = extractTag(xml, blockStart, blockEnd, "<POIName>", "</POIName>");
      const address = extractTag(xml, blockStart, blockEnd, "<Address>", "</Address>");
      stores.push([code, name, address]);
    }
    pos = blockEnd + 14;
  }
  return stores;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 送出一次查詢，失敗（網路、非 200、不是官方 XML）時重試；全部失敗回 null */
async function postEmap(params: Record<string, string>): Promise<string | null> {
  for (let attempt = 1; attempt <= EMAP_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(EMAP_URL, {
        method: "POST",
        headers: EMAP_HEADERS,
        body: new URLSearchParams(params),
        signal: AbortSignal.timeout(EMAP_TIMEOUT_MS),
      });
      const text = await response.text();
      if (response.ok && text.includes("<iMapSDKOutput>")) return text;
    } catch { /* 下面重試 */ }
    if (attempt < EMAP_ATTEMPTS) await wait(EMAP_RETRY_BASE_MS * attempt);
  }
  return null;
}

async function getTownListCached(cityId: string, cityName: string, origin: string): Promise<string[]> {
  const cache = origin ? edgeCache() : null;
  const cacheKey = cache ? `${origin}${TOWN_CACHE_PREFIX}${cityId}.json` : "";
  if (cache && cacheKey) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const parsed = await hit.json<unknown>();
        if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((item) => typeof item === "string")) {
          return parsed;
        }
      }
    } catch { /* 忽略快取失敗 */ }
  }
  const townXml = await postEmap({ commandid: "GetTown", cityid: cityId, cityname: cityName });
  const towns = townXml ? parseTownNames(townXml) : [];
  if (towns.length && cache && cacheKey) {
    try {
      await cache.put(cacheKey, new Response(JSON.stringify(towns), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${TOWN_CACHE_TTL_SECONDS}` }
      }));
    } catch { /* 寫入失敗僅少一次快取 */ }
  }
  return towns;
}

export type FetchCvsStoresResult =
  | {
      status: 200;
      body: {
        city: string;
        towns_total: number;
        next_offset: number | null;
        rows: EmapStoreRow[];
        failed: string[];
      };
    }
  | { status: 400 | 502; body: { error: string } };

/**
 * 查詢指定縣市的一批鄉鎮門市：{ city, towns_total, next_offset, rows, failed }
 * rows：這批鄉鎮的門市；failed：重試後仍查不到的鄉鎮；next_offset 為 null 表示這個縣市已查完。
 */
export async function fetchCvsStoresFromEmap(
  city: unknown,
  offset: unknown,
  limit?: unknown,
  origin = "",
): Promise<FetchCvsStoresResult> {
  const cityName = typeof city === "string" ? city : "";
  const cityId = Object.hasOwn(EMAP_CITY_IDS, cityName) ? EMAP_CITY_IDS[cityName] : "";
  if (!cityId) return { status: 400, body: { error: "縣市不正確" } };
  const parsedOffset = offset ?? 0;
  if (!Number.isInteger(parsedOffset) || (parsedOffset as number) < 0 || (parsedOffset as number) > MAX_OFFSET) {
    return { status: 400, body: { error: "offset 不正確" } };
  }
  if (limit !== undefined && (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > EMAP_MAX_TOWNS_PER_REQUEST)) {
    return { status: 400, body: { error: "limit 不正確" } };
  }
  const batchSize = (limit as number | undefined) ?? EMAP_TOWNS_PER_REQUEST;

  const towns = await getTownListCached(cityId, cityName, origin);
  if (!towns.length) {
    return { status: 502, body: { error: `無法從 7-11 官方網站取得${cityName}的鄉鎮清單，請稍後再試` } };
  }

  const start = parsedOffset as number;
  const batch = towns.slice(start, start + batchSize);
  const results = await Promise.all(batch.map(async (town) => {
    const xml = await postEmap({ commandid: "SearchStore", city: cityName, town, roadname: "", ID: "", StoreName: "" });
    return { town, xml };
  }));
  const rows: EmapStoreRow[] = [];
  const failed: string[] = [];
  for (const { town, xml } of results) {
    if (xml === null) failed.push(town);
    else for (const [code, name, address] of parseStores(xml)) rows.push([town, code, name, address]);
  }
  const next = start + batchSize;
  return {
    status: 200,
    body: { city: cityName, towns_total: towns.length, next_offset: next < towns.length ? next : null, rows, failed },
  };
}
