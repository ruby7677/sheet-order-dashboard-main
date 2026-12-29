import { normalizePhoneIdentity, PhoneIdentityError } from './PhoneIdentity';
import { formatTaipeiTimestamp } from './CatalogOrderSchemas';
import {
  D1AdminConflict,
  DEFAULT_CUSTOMER_PAGE_SIZE,
  MAX_CUSTOMER_PAGE_SIZE,
  UUID_RE,
  d1UpdateCustomerSchema,
  decodeCursor,
  encodeCursor,
  formatOrderRecord,
  parseAdminInput,
  type OrderDbRow,
} from './D1OrderSchemas';
import { D1OrderReadService } from './D1OrderReadService';

export interface CustomerDbRow {
  id: string;
  revision: number;
  normalized_phone: string;
  display_phone: string;
  latest_name: string;
  contact_method: string;
  social_account: string;
  line_user_id: string | null;
  tags: string;
  internal_note: string;
  created_at: string;
  updated_at: string;
}

export interface CustomerStatsRow {
  customer_id: string;
  verified_order_count: number;
  legacy_order_count: number;
  legacy_unknown_count: number;
  reship_order_count: number;
  exact_revenue_cents: number;
  last_order_at: string | null;
  latest_address?: string;
  latest_delivery_method?: string;
}

export function extractCustomerRegion(address: string): string | null {
  const cleaned = address.trim().replace(/^\d{3,6}\s*/, '');
  if (!cleaned) return null;
  const cityMatch = cleaned.match(/^(.{1,6}?[市縣])/);
  if (cityMatch?.[1]) return cityMatch[1].replace(/^台/, '臺');
  const districtMatch = cleaned.match(/^(.{1,6}?[鄉鎮市區])/);
  return districtMatch?.[1] ?? null;
}

interface CustomerOrdersCursor {
  v: 1;
  created_at: string;
  id: string;
}

const CUSTOMER_ORDER_COLUMNS = `
  id, order_number, legacy_order_number, revision, customer_id, parent_order_id,
  order_type, source, inventory_authority, lifecycle_state, archived_at, archived_by,
  status, payment_method, payment_status, amount_state, subtotal_cents, shipping_cents,
  adjustment_cents, total_cents, due_date, legacy_due_date_raw, delivery_method,
  delivery_address, delivery_time, store_id, store_name, store_address,
  customer_name, customer_phone, normalized_phone, contact_method, social_account,
  customer_note, admin_note, items_summary, legacy_unparsed, has_shipped,
  stock_restored, created_at_precision, created_at, updated_at
`;

export function parseCustomerTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function buildCustomerStats(row?: CustomerStatsRow | null): Record<string, unknown> {
  const verified = Number(row?.verified_order_count ?? 0);
  const exactRevenue = Number(row?.exact_revenue_cents ?? 0);
  return {
    verified_order_count: verified,
    legacy_order_count: Number(row?.legacy_order_count ?? 0),
    legacy_unknown_count: Number(row?.legacy_unknown_count ?? 0),
    reship_order_count: Number(row?.reship_order_count ?? 0),
    exact_revenue_cents: exactRevenue,
    aov_cents: verified > 0 ? Math.round(exactRevenue / verified) : null,
    last_order_at: row?.last_order_at ?? null,
  };
}

export async function loadStatsByCustomerIds(db: D1Database, customerIds: string[]): Promise<Map<string, CustomerStatsRow>> {
  const map = new Map<string, CustomerStatsRow>();
  const unique = [...new Set(customerIds)];
  for (let i = 0; i < unique.length; i += 80) {
    const chunk = unique.slice(i, i + 80);
    const slots = chunk.map(() => '?').join(',');
    const res = await db
      .prepare(
        `SELECT customer_id,
                SUM(CASE WHEN order_type = 'normal' AND status != '取消訂單' THEN 1 ELSE 0 END) AS verified_order_count,
                SUM(CASE WHEN order_type = 'legacy_import' AND status = '已出貨' THEN 1 ELSE 0 END) AS legacy_order_count,
                SUM(CASE WHEN order_type = 'legacy_import' AND status = 'legacy_status_unknown' THEN 1 ELSE 0 END) AS legacy_unknown_count,
                SUM(CASE WHEN order_type = 'reship' AND status != '取消訂單' THEN 1 ELSE 0 END) AS reship_order_count,
                SUM(CASE WHEN order_type = 'normal' AND status != '取消訂單' AND amount_state IN ('exact', 'total_only') THEN COALESCE(total_cents, 0) ELSE 0 END) AS exact_revenue_cents,
                MAX(CASE WHEN created_at_precision != 'unknown' THEN created_at ELSE NULL END) AS last_order_at
         FROM orders
         WHERE customer_id IN (${slots})
         GROUP BY customer_id`,
      )
      .bind(...chunk)
      .all<CustomerStatsRow>();
    for (const row of res.results) map.set(row.customer_id, row);
    const addrRes = await db
      .prepare(
        `SELECT o.customer_id, o.delivery_address, o.delivery_method
         FROM orders o
         INNER JOIN (
           SELECT customer_id, MAX(created_at || '|' || id) AS latest_key
           FROM orders
           WHERE customer_id IN (${slots}) AND trim(delivery_address) != ''
           GROUP BY customer_id
         ) l ON l.customer_id = o.customer_id AND (o.created_at || '|' || o.id) = l.latest_key`,
      )
      .bind(...chunk)
      .all<{ customer_id: string; delivery_address: string; delivery_method: string }>();
    for (const a of addrRes.results) {
      const existing = map.get(a.customer_id);
      if (existing) {
        existing.latest_address = a.delivery_address;
        existing.latest_delivery_method = a.delivery_method;
      }
    }
  }
  return map;
}

export interface CustomerGlobalMeta {
  linked_customer_count: number;
  invalid_phone_count: number;
  exact_revenue_since: string | null;
  purchase_count_buckets: { '1': number; '2-5': number; '5+': number };
  top_region: { name: string; count: number } | null;
}

export async function loadCustomerGlobalMeta(db: D1Database): Promise<CustomerGlobalMeta> {
  const [linkedRes, invalidRes, sinceRes, bucketRes, addrRes] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS cnt FROM customers').first<{ cnt: number }>(),
    db.prepare('SELECT COUNT(*) AS cnt FROM orders WHERE customer_id IS NULL').first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT MIN(created_at) AS since
         FROM orders
         WHERE order_type = 'normal' AND status != '取消訂單' AND created_at_precision != 'unknown'`,
      )
      .first<{ since: string | null }>(),
    db
      .prepare(
        `SELECT
           SUM(CASE WHEN order_cnt = 1 THEN 1 ELSE 0 END) AS b1,
           SUM(CASE WHEN order_cnt BETWEEN 2 AND 5 THEN 1 ELSE 0 END) AS b2_5,
           SUM(CASE WHEN order_cnt > 5 THEN 1 ELSE 0 END) AS b5_plus
         FROM (
           SELECT c.id,
             SUM(CASE
               WHEN (o.order_type = 'normal' AND o.status != '取消訂單')
                 OR (o.order_type = 'legacy_import' AND o.status IN ('已出貨', 'legacy_status_unknown'))
               THEN 1 ELSE 0 END) AS order_cnt
           FROM customers c
           LEFT JOIN orders o ON o.customer_id = c.id
           GROUP BY c.id
         )`,
      )
      .first<{ b1: number | null; b2_5: number | null; b5_plus: number | null }>(),
    db
      .prepare(
        `SELECT o.delivery_address AS addr
         FROM orders o
         INNER JOIN (
           SELECT customer_id, MAX(created_at || '|' || id) AS latest_key
           FROM orders
           WHERE customer_id IS NOT NULL AND trim(delivery_address) != ''
           GROUP BY customer_id
         ) l ON l.customer_id = o.customer_id AND (o.created_at || '|' || o.id) = l.latest_key`,
      )
      .all<{ addr: string }>(),
  ]);
  const regionCounts = new Map<string, number>();
  for (const row of addrRes.results) {
    const region = extractCustomerRegion(row.addr || '');
    if (region) regionCounts.set(region, (regionCounts.get(region) ?? 0) + 1);
  }
  let topRegion: { name: string; count: number } | null = null;
  for (const [name, count] of regionCounts.entries()) {
    if (!topRegion || count > topRegion.count) topRegion = { name, count };
  }
  return {
    linked_customer_count: Number(linkedRes?.cnt ?? 0),
    invalid_phone_count: Number(invalidRes?.cnt ?? 0),
    exact_revenue_since: sinceRes?.since ?? null,
    purchase_count_buckets: {
      '1': Number(bucketRes?.b1 ?? 0),
      '2-5': Number(bucketRes?.b2_5 ?? 0),
      '5+': Number(bucketRes?.b5_plus ?? 0),
    },
    top_region: topRegion,
  };
}

export class D1CustomerDetailService {
  private orderReader: D1OrderReadService;

  constructor(private db: D1Database, writeReady = false) {
    if (!db) throw new D1AdminConflict(503, 'ORDER_STORAGE_MISSING', '訂單資料庫尚未配置');
    this.orderReader = new D1OrderReadService(db, writeReady);
  }

  async getCustomerDetail(
    customerId: string,
    query: { page_size?: string; cursor?: string } = {},
  ): Promise<Record<string, unknown>> {
    const id = customerId.trim().toLowerCase();
    if (!UUID_RE.test(id)) throw new D1AdminConflict(400, 'INVALID_CUSTOMER_ID', '客戶識別碼格式不正確');

    const customer = await this.db
      .prepare(
        `SELECT id, revision, normalized_phone, display_phone, latest_name,
                contact_method, social_account, line_user_id, tags, internal_note,
                created_at, updated_at
         FROM customers WHERE id = ?`,
      )
      .bind(id)
      .first<CustomerDbRow>();
    if (!customer) throw new D1AdminConflict(404, 'CUSTOMER_NOT_FOUND', '找不到指定客戶');

    const pageSize = query.page_size === undefined || query.page_size === ''
      ? DEFAULT_CUSTOMER_PAGE_SIZE
      : (/^\d{1,3}$/.test(query.page_size) ? Number(query.page_size) : NaN);
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_CUSTOMER_PAGE_SIZE) {
      throw new D1AdminConflict(400, 'INVALID_PAGE_SIZE', `每頁筆數須為 1 至 ${MAX_CUSTOMER_PAGE_SIZE}`);
    }

    let cursor: CustomerOrdersCursor | null = null;
    if (query.cursor) {
      cursor = decodeCursor<CustomerOrdersCursor>(query.cursor, 'INVALID_ORDER_CURSOR');
      if (
        !cursor
        || cursor.v !== 1
        || typeof cursor.created_at !== 'string'
        || typeof cursor.id !== 'string'
        || !UUID_RE.test(cursor.id)
      ) {
        throw new D1AdminConflict(400, 'INVALID_ORDER_CURSOR', '訂單分頁游標格式不正確');
      }
    }

    const orderWhere = ['customer_id = ?'];
    const orderParams: unknown[] = [id];
    if (cursor) {
      orderWhere.push('(created_at < ? OR (created_at = ? AND id < ?))');
      orderParams.push(cursor.created_at, cursor.created_at, cursor.id);
    }
    orderParams.push(pageSize + 1);

    const [statsMap, meta, addrRowsRes, ordersRes] = await Promise.all([
      loadStatsByCustomerIds(this.db, [id]),
      loadCustomerGlobalMeta(this.db),
      this.db
        .prepare(
          `SELECT delivery_method, delivery_address, store_id, store_name, store_address, created_at
           FROM orders
           WHERE customer_id = ? AND status != '取消訂單' AND order_type != 'reship'
           ORDER BY created_at DESC, id DESC
           LIMIT 20`,
        )
        .bind(id)
        .all<{
          delivery_method: string;
          delivery_address: string;
          store_id: string;
          store_name: string;
          store_address: string;
          created_at: string;
        }>(),
      this.db
        .prepare(
          `SELECT ${CUSTOMER_ORDER_COLUMNS}
           FROM orders
           WHERE ${orderWhere.join(' AND ')}
           ORDER BY created_at DESC, id DESC
           LIMIT ?`,
        )
        .bind(...orderParams)
        .all<OrderDbRow>(),
    ]);

    const addrCounts = new Map<string, {
      delivery_method: string;
      delivery_address: string;
      store_id: string;
      store_name: string;
      store_address: string;
      use_count: number;
      last_used_at: string;
    }>();
    for (const row of addrRowsRes.results) {
      const addr = row.delivery_address.trim();
      const sid = row.store_id.trim();
      if (!addr && !sid) continue;
      const key = `${row.delivery_method}|${sid}|${addr}`;
      const existing = addrCounts.get(key);
      if (existing) {
        existing.use_count += 1;
      } else {
        addrCounts.set(key, {
          delivery_method: row.delivery_method,
          delivery_address: addr,
          store_id: sid,
          store_name: row.store_name,
          store_address: row.store_address,
          use_count: 1,
          last_used_at: row.created_at,
        });
      }
    }
    const frequentAddresses = [...addrCounts.values()]
      .sort((a, b) => b.use_count - a.use_count || b.last_used_at.localeCompare(a.last_used_at))
      .slice(0, 5);

    const fetched = ordersRes.results;
    const hasMore = fetched.length > pageSize;
    const pageRows = hasMore ? fetched.slice(0, pageSize) : fetched;
    const itemsMap = await this.orderReader.loadItemsByOrderIds(pageRows.map((o) => o.id));
    const last = pageRows[pageRows.length - 1];

    return {
      customer: {
        id: customer.id,
        revision: customer.revision,
        normalized_phone: customer.normalized_phone,
        display_phone: customer.display_phone,
        latest_name: customer.latest_name,
        contact_method: customer.contact_method,
        social_account: customer.social_account,
        line_user_id: customer.line_user_id,
        tags: parseCustomerTags(customer.tags),
        internal_note: customer.internal_note,
        created_at: customer.created_at,
        updated_at: customer.updated_at,
      },
      stats: {
        ...buildCustomerStats(statsMap.get(id)),
        exact_revenue_since: meta.exact_revenue_since,
      },
      frequent_addresses: frequentAddresses,
      orders: pageRows.map((o) => formatOrderRecord(o, itemsMap.get(o.id) ?? [], false)),
      orders_pagination: {
        page_size: pageSize,
        has_more: hasMore,
        next_cursor: hasMore && last
          ? encodeCursor({ v: 1, created_at: last.created_at, id: last.id })
          : null,
      },
    };
  }

  async updateCustomer(customerId: string, raw: unknown): Promise<Record<string, unknown>> {
    const id = customerId.trim().toLowerCase();
    if (!UUID_RE.test(id)) throw new D1AdminConflict(400, 'INVALID_CUSTOMER_ID', '客戶識別碼格式不正確');

    const input = parseAdminInput(d1UpdateCustomerSchema, raw, 'INVALID_CUSTOMER_UPDATE');
    const hasChanges = input.tags !== undefined
      || input.internal_note !== undefined
      || input.latest_name !== undefined
      || input.contact_method !== undefined
      || input.social_account !== undefined;
    if (!hasChanges) {
      throw new D1AdminConflict(400, 'EMPTY_CUSTOMER_UPDATE', '請至少指定一個欲更新的客戶欄位');
    }

    const current = await this.db
      .prepare(
        `SELECT id, revision, normalized_phone, display_phone, latest_name,
                contact_method, social_account, line_user_id, tags, internal_note,
                created_at, updated_at
         FROM customers WHERE id = ?`,
      )
      .bind(id)
      .first<CustomerDbRow>();
    if (!current) throw new D1AdminConflict(404, 'CUSTOMER_NOT_FOUND', '找不到指定客戶');
    if (current.revision !== input.expected_revision) {
      throw new D1AdminConflict(409, 'STALE_CUSTOMER', '客戶資料已被其他人更新，請重新載入後再儲存', {
        current_revision: current.revision,
      });
    }

    const nextTags = input.tags !== undefined
      ? [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))]
      : parseCustomerTags(current.tags);
    const nextNote = input.internal_note !== undefined ? input.internal_note : current.internal_note;
    const nextName = input.latest_name !== undefined ? input.latest_name.trim() : current.latest_name;
    const nextContact = input.contact_method !== undefined ? input.contact_method : current.contact_method;
    const nextSocial = input.social_account !== undefined ? input.social_account : current.social_account;
    const now = new Date().toISOString();

    // N8: optimistic concurrency lock on customers.revision with meta.changes === 1 check.
    const updateRes = await this.db
      .prepare(
        `UPDATE customers
         SET tags = ?, internal_note = ?, latest_name = ?, contact_method = ?, social_account = ?,
             revision = revision + 1, updated_at = ?
         WHERE id = ? AND revision = ?`,
      )
      .bind(JSON.stringify(nextTags), nextNote, nextName, nextContact, nextSocial, now, id, input.expected_revision)
      .run();

    const changes = Number((updateRes.meta as { changes?: number } | undefined)?.changes ?? 0);
    if (changes !== 1) {
      const latest = await this.db
        .prepare('SELECT revision FROM customers WHERE id = ?')
        .bind(id)
        .first<{ revision: number }>();
      if (!latest) throw new D1AdminConflict(404, 'CUSTOMER_NOT_FOUND', '找不到指定客戶');
      throw new D1AdminConflict(409, 'STALE_CUSTOMER', '客戶資料已被其他人更新，請重新載入後再儲存', {
        current_revision: latest.revision,
      });
    }

    return {
      success: true,
      customer: {
        id: current.id,
        revision: current.revision + 1,
        normalized_phone: current.normalized_phone,
        display_phone: current.display_phone,
        latest_name: nextName,
        contact_method: nextContact,
        social_account: nextSocial,
        line_user_id: current.line_user_id,
        tags: nextTags,
        internal_note: nextNote,
        created_at: current.created_at,
        updated_at: now,
      },
      message: '客戶資料已更新',
    };
  }

  async listOrdersByPhone(rawPhone: string): Promise<Array<Record<string, unknown>>> {
    let normalized: string;
    try {
      normalized = normalizePhoneIdentity(rawPhone);
    } catch (err) {
      if (err instanceof PhoneIdentityError) {
        throw new D1AdminConflict(400, err.code, err.message);
      }
      throw err;
    }

    const res = await this.db
      .prepare(
        `SELECT id, order_number, order_type, lifecycle_state, status, customer_name,
                items_summary, total_cents, due_date, created_at_precision, created_at
         FROM orders
         WHERE normalized_phone = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 200`,
      )
      .bind(normalized)
      .all<{
        id: string;
        order_number: string;
        order_type: string;
        lifecycle_state: string;
        status: string;
        customer_name: string;
        items_summary: string;
        total_cents: number | null;
        due_date: string | null;
        created_at_precision: string;
        created_at: string;
      }>();

    return res.results.map((r) => ({
      id: r.id,
      orderNumber: r.order_number,
      order_number: r.order_number,
      order_type: r.order_type,
      lifecycle_state: r.lifecycle_state,
      status: r.status,
      orderTime: r.created_at_precision === 'unknown' ? '' : formatTaipeiTimestamp(r.created_at),
      items: r.items_summary,
      name: r.customer_name,
      dueDate: r.due_date ?? '',
      total_cents: r.total_cents,
    }));
  }
}
