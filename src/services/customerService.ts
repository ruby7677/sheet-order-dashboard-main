import { CustomerWithStats, CustomerFilterCriteria, CustomerStats, type D1CustomerStats } from '@/types/customer';
import { adminFetch } from './adminApi';
import { canonicalizePhone } from './orderService';

const getApiEndpoint = (endpoint: string): string => {
  if (!endpoint.startsWith('/api/') || endpoint.includes('://')) throw new Error('無效的管理 API 路徑');
  return endpoint;
};

export interface CustomersMeta {
  isD1: boolean;
  tab: 'linked' | 'invalid_phone';
  linkedCustomerCount: number;
  invalidPhoneCount: number;
  purchaseCountBuckets?: { '1': number; '2-5': number; '5+': number };
  topRegion?: { name: string; count: number } | null;
  exactRevenueSince: string | null;
  hasMore: boolean;
  nextCursor: string | null;
}

const DEFAULT_META: CustomersMeta = {
  isD1: false,
  tab: 'linked',
  linkedCustomerCount: 0,
  invalidPhoneCount: 0,
  exactRevenueSince: null,
  hasMore: false,
  nextCursor: null,
};

// 客戶資料快取（meta 與 data 綁定，避免跨分頁游標污染）
let customerCache: {
  timestamp: number;
  data: CustomerWithStats[];
  meta: CustomersMeta;
} | null = null;
let customerCacheGeneration = 0;
let inFlightCustomerSnapshot: { generation: number; promise: Promise<{ data: CustomerWithStats[]; meta: CustomersMeta }> } | null = null;
let lastCustomersMeta: CustomersMeta = { ...DEFAULT_META };

export const getLastCustomersMeta = (): CustomersMeta => ({ ...lastCustomersMeta });

export interface CustomersPageLoadResult extends CustomersMeta {
  customers: CustomerWithStats[];
}

// 快取有效期（毫秒）
const CACHE_DURATION = 15 * 1000; // 15秒

interface RawCustomer {
  id?: string | number;
  revision?: number;
  name?: string;
  latest_name?: string;
  phone?: string;
  display_phone?: string;
  normalized_phone?: string | null;
  deliveryMethod?: string;
  delivery_method?: string;
  address?: string;
  delivery_address?: string;
  contactMethod?: string;
  contact_method?: string;
  socialId?: string;
  social_account?: string;
  line_user_id?: string | null;
  tags?: string[];
  internal_note?: string;
  stats?: D1CustomerStats;
  orderTime?: string;
  created_at?: string;
  items?: string;
  items_summary?: string;
  order_number?: string;
  status?: string;
  total_cents?: number | null;
  customer_name?: string;
  customer_phone?: string;
}

function mapD1CustomerRows(rows: RawCustomer[], tab: 'linked' | 'invalid_phone'): CustomerWithStats[] {
  if (tab === 'invalid_phone') {
    return rows.map((row, index) => {
      const address = String(row.delivery_address ?? row.address ?? '').trim();
      const items = String(row.items_summary ?? row.items ?? '');
      const products = productsFromRow(items);
      return {
        id: String(row.id ?? `invalid-${index}`),
        isD1: true,
        name: String(row.customer_name ?? row.name ?? '').trim(),
        phone: String(row.customer_phone ?? row.phone ?? '').trim(),
        normalizedPhone: null,
        deliveryMethod: String(row.delivery_method ?? row.deliveryMethod ?? ''),
        address,
        contactMethod: String(row.contact_method ?? row.contactMethod ?? ''),
        socialId: String(row.social_account ?? row.socialId ?? ''),
        orderTime: String(row.created_at ?? row.orderTime ?? ''),
        items,
        purchaseCount: 1,
        purchasedItems: products,
        region: extractRegion(address),
        invalidOrderNumber: String(row.order_number ?? ''),
        invalidOrderStatus: String(row.status ?? ''),
        invalidOrderTotal: typeof row.total_cents === 'number' ? row.total_cents / 100 : null,
      };
    });
  }

  return rows.map((row, index) => {
    const stats = row.stats;
    const verified = Number(stats?.verified_order_count ?? 0);
    const legacy = Number(stats?.legacy_order_count ?? 0);
    const legacyUnknown = Number(stats?.legacy_unknown_count ?? 0);
    const address = String(row.address ?? '').trim();
    return {
      id: String(row.id ?? `d1-${index}`),
      isD1: true,
      revision: typeof row.revision === 'number' ? row.revision : undefined,
      name: String(row.latest_name ?? row.name ?? '').trim(),
      phone: String(row.display_phone ?? row.phone ?? '').trim(),
      normalizedPhone: typeof row.normalized_phone === 'string' ? row.normalized_phone : null,
      deliveryMethod: String(row.deliveryMethod ?? ''),
      address,
      contactMethod: String(row.contact_method ?? row.contactMethod ?? ''),
      socialId: String(row.social_account ?? row.socialId ?? ''),
      line_user_id: row.line_user_id ?? null,
      tags: Array.isArray(row.tags) ? row.tags : [],
      internal_note: typeof row.internal_note === 'string' ? row.internal_note : '',
      orderTime: String(stats?.last_order_at ?? row.created_at ?? ''),
      items: '',
      purchaseCount: verified + legacy + legacyUnknown,
      purchasedItems: [],
      region: extractRegion(address),
      d1Stats: stats,
    };
  });
}

function phoneForRow(row: RawCustomer): string | null {
  const localCanonical = canonicalizePhone(String(row.phone ?? ''));
  if (Object.prototype.hasOwnProperty.call(row, 'normalized_phone')) {
    const apiCanonical = row.normalized_phone;
    return typeof apiCanonical === 'string' && apiCanonical === localCanonical ? apiCanonical : null;
  }
  return localCanonical;
}

function productsFromRow(items: string): string[] {
  if (!items) return [];
  // 同一筆紀錄內重複的品名只算一次，itemCounts 才代表「買過幾次」。
  return Array.from(new Set(items.split(/[,，、\n]/).map((part) => part.trim().split(/x|X|×/)[0].trim()).filter(Boolean)));
}

function addItemCounts(counts: Record<string, number>, items: string[]): void {
  items.forEach((item) => { counts[item] = (counts[item] ?? 0) + 1; });
}

function recordTime(value: string | undefined): number {
  const time = Date.parse(value ?? '');
  return Number.isFinite(time) ? time : -Infinity;
}

/** 新到舊；無法解析的日期排最後（-Infinity 相減得 NaN，視為相等）。 */
function newestFirst(a: { orderTime?: string }, b: { orderTime?: string }): number {
  return recordTime(b.orderTime) - recordTime(a.orderTime) || 0;
}

/** 顯示用日期；無法解析時原樣回傳。 */
export function formatOrderDate(value: string | undefined): string {
  const time = recordTime(value);
  return Number.isFinite(time) ? new Date(time).toLocaleDateString('zh-TW') : (value ?? '');
}

/** 依購買次數由多到少列出品名，次數大於 1 才標示「×N」。 */
export function formatPurchasedItems(customer: CustomerWithStats, separator = '、'): string {
  return customer.purchasedItems
    .map((item) => {
      const count = customer.itemCounts?.[item] ?? 1;
      return count > 1 ? `${item} ×${count}` : item;
    })
    .join(separator);
}

function isLaterRecord(candidate: string, current: string): boolean {
  if (!candidate) return false;
  const candidateTime = Date.parse(candidate);
  const currentTime = Date.parse(current);
  if (!Number.isFinite(candidateTime)) return false;
  return !Number.isFinite(currentTime) || candidateTime > currentTime;
}

function extractD1Meta(result: Record<string, unknown>, tab: 'linked' | 'invalid_phone'): CustomersMeta {
  const pag = (result.pagination ?? {}) as { has_more?: boolean; next_cursor?: string | null };
  const hasMore = Boolean(pag.has_more && pag.next_cursor);
  const buckets = result.purchase_count_buckets as { '1': number; '2-5': number; '5+': number } | undefined;
  const rawTopRegion = result.top_region as { name?: unknown; count?: unknown } | null | undefined;
  const topRegion = rawTopRegion && typeof rawTopRegion.name === 'string' && typeof rawTopRegion.count === 'number'
    ? { name: rawTopRegion.name, count: rawTopRegion.count }
    : null;
  return {
    isD1: true,
    tab,
    linkedCustomerCount: Number(result.linked_customer_count ?? (Array.isArray(result.data) ? result.data.length : 0)),
    invalidPhoneCount: Number(result.invalid_phone_count ?? 0),
    ...(buckets ? { purchaseCountBuckets: buckets } : {}),
    topRegion,
    exactRevenueSince: typeof result.exact_revenue_since === 'string' ? result.exact_revenue_since : null,
    hasMore,
    nextCursor: hasMore ? String(pag.next_cursor) : null,
  };
}

/** Reads customer rows from D1 (with tab/search/keyset pagination) or legacy Sheets. */
export async function fetchCustomersPage(
  filters?: CustomerFilterCriteria,
  cursor?: string | null,
): Promise<CustomersPageLoadResult> {
  const endpoint = getApiEndpoint('/api/get_customers_from_sheet.php');
  const params = new URLSearchParams();
  if (filters?.tab) params.set('tab', filters.tab);
  if (filters?.search?.trim()) params.set('search', filters.search.trim());
  if (filters?.tag?.trim()) params.set('tag', filters.tag.trim());
  if (cursor) params.set('cursor', cursor);
  params.set('page_size', '50');
  params.set('nonce', String(Date.now()));

  const response = await adminFetch(`${endpoint}?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
  });
  if (!response.ok) throw new Error('客戶資料目前無法讀取，請重新載入或稍後再試。');
  const result = await response.json();
  if (!result?.success || !Array.isArray(result.data)) {
    throw new Error('客戶資料回應格式錯誤，請重新載入或稍後再試。');
  }

  if ((result.tab === 'linked' || result.tab === 'invalid_phone') && result.pagination) {
    const tab = result.tab as 'linked' | 'invalid_phone';
    const customers = mapD1CustomerRows(result.data as RawCustomer[], tab);
    const meta = extractD1Meta(result, tab);
    lastCustomersMeta = meta;
    return { customers, ...meta };
  }

  const customers = await fetchCustomers(filters, { forceRefresh: true });
  return { customers, ...DEFAULT_META };
}

/** Reads customer rows from D1 or Sheets; a failed API read is never disguised as a derived list. */
export const fetchCustomers = async (
  filters?: CustomerFilterCriteria,
  options?: { forceRefresh?: boolean },
): Promise<CustomerWithStats[]> => {
  const isD1SearchOrSlice = Boolean(
    filters?.tab === 'invalid_phone'
    || filters?.tag?.trim()
    || (filters?.search?.trim() && (lastCustomersMeta.isD1 || customerCache?.meta.isD1)),
  );
  if (isD1SearchOrSlice) {
    const page = await fetchCustomersPage(filters);
    return page.customers;
  }

  const now = Date.now();
  if (!options?.forceRefresh && customerCache && now - customerCache.timestamp < CACHE_DURATION) {
    lastCustomersMeta = { ...customerCache.meta };
    if (customerCache.meta.isD1 && filters?.search?.trim()) {
      const page = await fetchCustomersPage(filters);
      return page.customers;
    }
    return filters ? filterCustomersInMemory(customerCache.data, filters) : customerCache.data;
  }
  if (options?.forceRefresh) {
    customerCacheGeneration += 1;
    customerCache = null;
    inFlightCustomerSnapshot = null;
  }

  let snapshotPromise: Promise<{ data: CustomerWithStats[]; meta: CustomersMeta }>;
  if (!options?.forceRefresh && inFlightCustomerSnapshot && inFlightCustomerSnapshot.generation === customerCacheGeneration) {
    snapshotPromise = inFlightCustomerSnapshot.promise;
  } else {
    const requestGeneration = customerCacheGeneration;
    const nextPromise = (async (): Promise<{ data: CustomerWithStats[]; meta: CustomersMeta }> => {
      const endpoint = getApiEndpoint('/api/get_customers_from_sheet.php');
      const response = await adminFetch(`${endpoint}?nonce=${Date.now()}`, {
        method: 'GET',
        headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      });
      if (!response.ok) throw new Error('客戶資料目前無法讀取，請重新載入或稍後再試。');

      const result = await response.json();
      if (!result?.success || !Array.isArray(result.data)) {
        throw new Error('客戶資料回應格式錯誤，請重新載入或稍後再試。');
      }

      if ((result.tab === 'linked' || result.tab === 'invalid_phone') && result.pagination) {
        const tab = result.tab as 'linked' | 'invalid_phone';
        const customers = mapD1CustomerRows(result.data as RawCustomer[], tab);
        const meta = extractD1Meta(result, tab);
        lastCustomersMeta = meta;
        if (requestGeneration === customerCacheGeneration) {
          customerCache = { timestamp: Date.now(), data: customers, meta };
        }
        return { data: customers, meta };
      }

      const sheetsMeta: CustomersMeta = { ...DEFAULT_META };
      lastCustomersMeta = sheetsMeta;

      const groups = new Map<string, CustomerWithStats>();
      const purchasedItemSets = new Map<string, Set<string>>();
      (result.data as RawCustomer[]).forEach((row, index) => {
        const phone = String(row.phone ?? '').trim();
        const normalizedPhone = phoneForRow(row);
        const rowId = String(row.id ?? index);
        // The canonical phone key is only a frontend grouping/selection key, not a
        // persistent customer UUID and never an ID for a write operation.
        const id = normalizedPhone ? `phone:${normalizedPhone}` : rowId;
        const key = id;
        const name = String(row.name ?? '').trim();
        const address = String(row.address ?? '').trim();
        const deliveryMethod = String(row.deliveryMethod ?? '').trim();
        const orderTime = String(row.orderTime ?? '');
        const items = String(row.items ?? '');
        const purchasedItems = productsFromRow(items);
        const sourceRecord = { rowId, name, phone, deliveryMethod, address, orderTime, items };
        const existing = groups.get(key);

        if (!existing) {
          const itemCounts: Record<string, number> = {};
          addItemCounts(itemCounts, purchasedItems);
          purchasedItemSets.set(key, new Set(purchasedItems));
          groups.set(key, {
            id,
            name,
            phone,
            normalizedPhone,
            deliveryMethod,
            address,
            contactMethod: String(row.contactMethod ?? ''),
            socialId: String(row.socialId ?? ''),
            orderTime,
            items,
            purchaseCount: 1,
            purchasedItems: [],
            itemCounts,
            region: extractRegion(address),
            sourceRecords: [sourceRecord],
          });
          return;
        }

        existing.sourceRecords!.push(sourceRecord);
        existing.purchaseCount += 1;
        const itemSet = purchasedItemSets.get(key)!;
        for (const item of purchasedItems) itemSet.add(item);
        addItemCounts(existing.itemCounts ??= {}, purchasedItems);
        if (isLaterRecord(orderTime, existing.orderTime)) {
          existing.name = name || existing.name;
          existing.phone = phone || existing.phone;
          existing.deliveryMethod = deliveryMethod || existing.deliveryMethod;
          existing.address = address || existing.address;
          existing.contactMethod = String(row.contactMethod ?? '') || existing.contactMethod;
          existing.socialId = String(row.socialId ?? '') || existing.socialId;
          existing.orderTime = orderTime;
          existing.items = items || existing.items;
          existing.region = extractRegion(existing.address);
        } else {
          if (!existing.name && name) existing.name = name;
          if (!existing.address && address) {
            existing.address = address;
            existing.region = extractRegion(address);
          }
          if (!existing.deliveryMethod && deliveryMethod) existing.deliveryMethod = deliveryMethod;
          if (!existing.items && items) existing.items = items;
        }
      });

      const customers = Array.from(groups.values());
      customers.forEach((customer) => {
        const counts = customer.itemCounts ?? {};
        customer.purchasedItems = Array.from(purchasedItemSets.get(customer.id) ?? []).sort(
          (a, b) => (counts[b] ?? 0) - (counts[a] ?? 0),
        );
        customer.sourceRecords?.sort(newestFirst);
      });
      customers.sort(newestFirst);
      if (requestGeneration === customerCacheGeneration) {
        customerCache = { timestamp: Date.now(), data: customers, meta: sheetsMeta };
      }
      return { data: customers, meta: sheetsMeta };
    })().finally(() => {
      if (inFlightCustomerSnapshot?.promise === nextPromise) {
        inFlightCustomerSnapshot = null;
      }
    });
    inFlightCustomerSnapshot = { generation: requestGeneration, promise: nextPromise };
    snapshotPromise = nextPromise;
  }

  const snapshot = await snapshotPromise;
  lastCustomersMeta = { ...snapshot.meta };
  if (snapshot.meta.isD1 && filters?.search?.trim()) {
    const page = await fetchCustomersPage(filters);
    return page.customers;
  }
  return filters ? filterCustomersInMemory(snapshot.data, filters) : snapshot.data;
};

// 從地址中提取地區資訊
const extractRegion = (address: string): string => {
  if (!address) {return '未知地區';}

  // 嘗試匹配常見的地址格式
  const cityMatch = address.match(/^(.*?[市縣])/);
  if (cityMatch) {return cityMatch[1];}

  // 如果沒有匹配到市或縣，嘗試匹配鄉鎮市區
  const districtMatch = address.match(/^(.*?[鄉鎮市區])/);
  if (districtMatch) {return districtMatch[1];}

  return '未知地區';
};

const filterCustomersInMemory = (customers: CustomerWithStats[], filters: CustomerFilterCriteria): CustomerWithStats[] => {
  let out = [...customers];
  if (filters.region && filters.region !== '所有地區') {
    out = out.filter((c) => c.region === filters.region || c.address.includes(filters.region!));
  }
  if (filters.purchaseCount === '1') out = out.filter((c) => c.purchaseCount === 1);
  else if (filters.purchaseCount === '2-5') out = out.filter((c) => c.purchaseCount >= 2 && c.purchaseCount <= 5);
  else if (filters.purchaseCount === '5+') out = out.filter((c) => c.purchaseCount > 5);
  if (filters.purchasedItem && filters.purchasedItem !== '所有商品') {
    out = out.filter((c) => c.purchasedItems.some((item) => item.includes(filters.purchasedItem!)));
  }
  if (filters.search) {
    const rawSearch = filters.search.trim();
    const searchLower = rawSearch.toLowerCase();
    const phoneSearch = canonicalizePhone(rawSearch);
    out = out.filter((c) =>
      c.name.toLowerCase().includes(searchLower)
      || c.phone.toLowerCase().includes(searchLower)
      || (phoneSearch !== null && c.normalizedPhone === phoneSearch)
      || c.address.toLowerCase().includes(searchLower),
    );
  }
  return out;
};

export const getCustomerStats = (customers: CustomerWithStats[]): CustomerStats => {
  const regions: Record<string, number> = {};
  const purchaseCounts: Record<string, number> = { '1': 0, '2-5': 0, '5+': 0 };
  for (const c of customers) {
    if (c.region) regions[c.region] = (regions[c.region] || 0) + 1;
    if (c.purchaseCount === 1) purchaseCounts['1']++;
    else if (c.purchaseCount >= 2 && c.purchaseCount <= 5) purchaseCounts['2-5']++;
    else if (c.purchaseCount > 5) purchaseCounts['5+']++;
  }
  return { total: customers.length, regions, purchaseCounts };
};

// 清除客戶資料快取
export const clearCustomerCache = () => {
  customerCacheGeneration += 1;
  customerCache = null;
  inFlightCustomerSnapshot = null;
};
