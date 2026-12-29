import { tryNormalizePhoneIdentity } from './PhoneIdentity';
import {
  D1AdminConflict,
  DEFAULT_CUSTOMER_PAGE_SIZE,
  MAX_CUSTOMER_PAGE_SIZE,
  UUID_RE,
  decodeCursor,
  encodeCursor,
} from './D1OrderSchemas';
import {
  D1CustomerDetailService,
  buildCustomerStats,
  loadCustomerGlobalMeta,
  loadStatsByCustomerIds,
  parseCustomerTags,
  type CustomerDbRow,
} from './D1CustomerDetailService';

interface CustomerListCursor {
  v: 1;
  tab: 'linked' | 'invalid_phone';
  ts: string;
  id: string;
}

export interface ListCustomersQuery {
  tab?: string;
  search?: string;
  tag?: string;
  page_size?: string;
  cursor?: string;
}

export class D1CustomerService {
  private detailService: D1CustomerDetailService;

  constructor(private db: D1Database, writeReady = false) {
    if (!db) throw new D1AdminConflict(503, 'ORDER_STORAGE_MISSING', '訂單資料庫尚未配置');
    this.detailService = new D1CustomerDetailService(db, writeReady);
  }

  getCustomerDetail(customerId: string, query: { page_size?: string; cursor?: string } = {}): Promise<Record<string, unknown>> {
    return this.detailService.getCustomerDetail(customerId, query);
  }

  updateCustomer(customerId: string, raw: unknown): Promise<Record<string, unknown>> {
    return this.detailService.updateCustomer(customerId, raw);
  }

  listOrdersByPhone(rawPhone: string): Promise<Array<Record<string, unknown>>> {
    return this.detailService.listOrdersByPhone(rawPhone);
  }

  async listCustomers(query: ListCustomersQuery): Promise<Record<string, unknown>> {
    const tabRaw = (query.tab || 'linked').trim();
    if (tabRaw !== 'linked' && tabRaw !== 'invalid_phone') {
      throw new D1AdminConflict(400, 'INVALID_CUSTOMER_TAB', 'tab 僅支援 linked 或 invalid_phone');
    }
    const tab = tabRaw as 'linked' | 'invalid_phone';

    const search = query.search?.trim() || '';
    if (search.length > 100) throw new D1AdminConflict(400, 'SEARCH_TOO_LONG', '搜尋關鍵字不可超過 100 字');
    const tag = query.tag?.trim() || '';
    if (tag.length > 30) throw new D1AdminConflict(400, 'TAG_TOO_LONG', '標籤條件不可超過 30 字');

    const pageSize = query.page_size === undefined || query.page_size === ''
      ? DEFAULT_CUSTOMER_PAGE_SIZE
      : (/^\d{1,3}$/.test(query.page_size) ? Number(query.page_size) : NaN);
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_CUSTOMER_PAGE_SIZE) {
      throw new D1AdminConflict(400, 'INVALID_PAGE_SIZE', `每頁筆數須為 1 至 ${MAX_CUSTOMER_PAGE_SIZE}`);
    }

    let cursor: CustomerListCursor | null = null;
    if (query.cursor) {
      cursor = decodeCursor<CustomerListCursor>(query.cursor, 'INVALID_CUSTOMER_CURSOR');
      if (
        !cursor
        || cursor.v !== 1
        || cursor.tab !== tab
        || typeof cursor.ts !== 'string'
        || typeof cursor.id !== 'string'
        || !UUID_RE.test(cursor.id)
      ) {
        throw new D1AdminConflict(400, 'INVALID_CUSTOMER_CURSOR', '客戶分頁游標與條件不相符');
      }
    }

    const meta = await loadCustomerGlobalMeta(this.db);

    if (tab === 'invalid_phone') {
      const where: string[] = ['customer_id IS NULL'];
      const params: unknown[] = [];
      if (search) {
        where.push('(instr(lower(customer_name), lower(?)) > 0 OR instr(lower(customer_phone), lower(?)) > 0 OR instr(lower(order_number), lower(?)) > 0 OR instr(lower(items_summary), lower(?)) > 0)');
        params.push(search, search, search, search);
      }
      if (cursor) {
        where.push('(created_at < ? OR (created_at = ? AND id < ?))');
        params.push(cursor.ts, cursor.ts, cursor.id);
      }
      params.push(pageSize + 1);
      const res = await this.db
        .prepare(
          `SELECT id, order_number, legacy_order_number, order_type, lifecycle_state, status,
                  customer_name, customer_phone, delivery_method, delivery_address,
                  contact_method, social_account, items_summary, total_cents, created_at_precision, created_at
           FROM orders
           WHERE ${where.join(' AND ')}
           ORDER BY created_at DESC, id DESC
           LIMIT ?`,
        )
        .bind(...params)
        .all<Record<string, unknown>>();

      const fetched = res.results;
      const hasMore = fetched.length > pageSize;
      const pageRows = hasMore ? fetched.slice(0, pageSize) : fetched;
      const last = pageRows[pageRows.length - 1];
      return {
        tab,
        data: pageRows,
        pagination: {
          page_size: pageSize,
          has_more: hasMore,
          next_cursor: hasMore && last
            ? encodeCursor({ v: 1, tab: 'invalid_phone', ts: String(last.created_at), id: String(last.id) })
            : null,
        },
        ...meta,
      };
    }

    const where: string[] = [];
    const params: unknown[] = [];
    if (search) {
      const normalized = tryNormalizePhoneIdentity(search);
      if (normalized) {
        where.push('(c.normalized_phone = ? OR instr(lower(c.latest_name), lower(?)) > 0 OR instr(lower(c.display_phone), lower(?)) > 0 OR instr(lower(c.social_account), lower(?)) > 0)');
        params.push(normalized, search, search, search);
      } else {
        where.push('(instr(lower(c.latest_name), lower(?)) > 0 OR instr(lower(c.display_phone), lower(?)) > 0 OR instr(lower(c.social_account), lower(?)) > 0)');
        params.push(search, search, search);
      }
    }
    if (tag) {
      where.push('EXISTS (SELECT 1 FROM json_each(c.tags) WHERE value = ?)');
      params.push(tag);
    }
    if (cursor) {
      where.push("(COALESCE(lo.last_order_at, '') < ? OR (COALESCE(lo.last_order_at, '') = ? AND c.id < ?))");
      params.push(cursor.ts, cursor.ts, cursor.id);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    params.push(pageSize + 1);

    const res = await this.db
      .prepare(
        `SELECT c.id, c.revision, c.normalized_phone, c.display_phone, c.latest_name,
                c.contact_method, c.social_account, c.line_user_id, c.tags, c.internal_note,
                c.created_at, c.updated_at,
                COALESCE(lo.last_order_at, '') AS sort_ts
         FROM customers c
         LEFT JOIN (
           SELECT customer_id,
                  MAX(CASE WHEN created_at_precision != 'unknown' THEN created_at ELSE NULL END) AS last_order_at
           FROM orders
           WHERE customer_id IS NOT NULL
           GROUP BY customer_id
         ) lo ON lo.customer_id = c.id
         ${whereSql}
         ORDER BY sort_ts DESC, c.id DESC
         LIMIT ?`,
      )
      .bind(...params)
      .all<CustomerDbRow & { sort_ts: string }>();

    const fetched = res.results;
    const hasMore = fetched.length > pageSize;
    const pageRows = hasMore ? fetched.slice(0, pageSize) : fetched;
    const statsMap = await loadStatsByCustomerIds(this.db, pageRows.map((c) => c.id));
    const last = pageRows[pageRows.length - 1];

    return {
      tab,
      data: pageRows.map((c) => {
        const st = statsMap.get(c.id);
        return {
          id: c.id,
          revision: c.revision,
          normalized_phone: c.normalized_phone,
          display_phone: c.display_phone,
          phone: c.display_phone,
          latest_name: c.latest_name,
          name: c.latest_name,
          address: st?.latest_address ?? '',
          deliveryMethod: st?.latest_delivery_method ?? '',
          contact_method: c.contact_method,
          social_account: c.social_account,
          line_user_id: c.line_user_id,
          tags: parseCustomerTags(c.tags),
          internal_note: c.internal_note,
          created_at: c.created_at,
          updated_at: c.updated_at,
          stats: buildCustomerStats(st),
        };
      }),
      pagination: {
        page_size: pageSize,
        has_more: hasMore,
        next_cursor: hasMore && last
          ? encodeCursor({ v: 1, tab: 'linked', ts: last.sort_ts, id: last.id })
          : null,
      },
      ...meta,
    };
  }
}
