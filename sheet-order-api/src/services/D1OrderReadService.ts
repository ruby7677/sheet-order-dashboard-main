import { validDate } from './CatalogService';
import { tryNormalizePhoneIdentity } from './PhoneIdentity';
import type { DuplicateCandidate } from './ManualOrderContract';
import {
  ALL_ORDER_STATUSES,
  D1AdminConflict,
  DEFAULT_ORDER_LIST_PAGE_SIZE,
  MAX_ORDER_LIST_PAGE_SIZE,
  ORDER_TYPES,
  UUID_RE,
  decodeCursor,
  encodeCursor,
  formatOrderRecord,
  type OrderDbRow,
  type OrderItemDbRow,
} from './D1OrderSchemas';

type ListMode = 'active' | 'archived' | 'all' | 'missing';

interface OrderListCursor {
  v: 2;
  mode: ListMode;
  due_is_null: 0 | 1;
  due_date: string | null;
  created_at: string;
  id: string;
}

export interface ListOrdersQuery {
  lifecycle?: string;
  due_from?: string;
  due_to?: string;
  due?: string;
  status?: string;
  order_type?: string;
  search?: string;
  page_size?: string;
  cursor?: string;
}

export interface ListOrdersResult {
  orders: Array<Record<string, unknown>>;
  pagination: {
    page_size: number;
    has_more: boolean;
    next_cursor: string | null;
  };
  missing_due_date_count: number;
}

const ORDER_SELECT_COLUMNS = `
  id, order_number, legacy_order_number, revision, customer_id, parent_order_id,
  order_type, source, inventory_authority, lifecycle_state, archived_at, archived_by,
  status, payment_method, payment_status, amount_state, subtotal_cents, shipping_cents,
  adjustment_cents, total_cents, due_date, legacy_due_date_raw, delivery_method,
  delivery_address, delivery_time, store_id, store_name, store_address,
  customer_name, customer_phone, normalized_phone, contact_method, social_account,
  customer_note, admin_note, items_summary, legacy_unparsed, has_shipped,
  stock_restored, created_at_precision, created_at, updated_at
`;

export class D1OrderReadService {
  constructor(private db: D1Database, private writeReady = false) {
    if (!db) throw new D1AdminConflict(503, 'ORDER_STORAGE_MISSING', '訂單資料庫尚未配置');
  }

  async loadItemsByOrderIds(orderIds: string[]): Promise<Map<string, OrderItemDbRow[]>> {
    const map = new Map<string, OrderItemDbRow[]>();
    const unique = [...new Set(orderIds)];
    for (let i = 0; i < unique.length; i += 80) {
      const chunk = unique.slice(i, i + 80);
      const placeholders = chunk.map(() => '?').join(',');
      const res = await this.db
        .prepare(
          `SELECT id, order_id, product_id, product_name, unit_price_cents, quantity, allocated_quantity, sort_order
           FROM order_items
           WHERE order_id IN (${placeholders})
           ORDER BY sort_order ASC, id ASC`,
        )
        .bind(...chunk)
        .all<OrderItemDbRow>();
      for (const item of res.results) {
        const list = map.get(item.order_id);
        if (list) list.push(item);
        else map.set(item.order_id, [item]);
      }
    }
    return map;
  }

  async listOrders(query: ListOrdersQuery): Promise<ListOrdersResult> {
    const lifecycleRaw = (query.lifecycle || 'active').trim();
    if (!['active', 'archived', 'all'].includes(lifecycleRaw)) {
      throw new D1AdminConflict(400, 'INVALID_LIFECYCLE', 'lifecycle 僅接受 active、archived 或 all');
    }
    const lifecycle = lifecycleRaw as 'active' | 'archived' | 'all';

    const dueMissing = query.due === 'missing';
    if (query.due !== undefined && query.due !== '' && !dueMissing) {
      throw new D1AdminConflict(400, 'INVALID_DUE_FILTER', 'due 參數僅支援 missing');
    }
    const dueFrom = query.due_from?.trim() || '';
    const dueTo = query.due_to?.trim() || '';
    if (dueMissing && (dueFrom || dueTo)) {
      throw new D1AdminConflict(400, 'CONFLICTING_DUE_FILTER', 'due=missing 不可與 due_from 或 due_to 同時使用');
    }
    if (dueFrom && !validDate(dueFrom)) throw new D1AdminConflict(400, 'INVALID_DUE_FROM', 'due_from 日期格式錯誤');
    if (dueTo && !validDate(dueTo)) throw new D1AdminConflict(400, 'INVALID_DUE_TO', 'due_to 日期格式錯誤');
    if (dueFrom && dueTo && dueFrom > dueTo) {
      throw new D1AdminConflict(400, 'INVALID_DUE_RANGE', 'due_from 不可晚於 due_to');
    }

    const status = query.status?.trim() || '';
    if (status && !(ALL_ORDER_STATUSES as readonly string[]).includes(status)) {
      throw new D1AdminConflict(400, 'INVALID_STATUS_FILTER', '不支援的訂單狀態篩選');
    }

    const orderType = query.order_type?.trim() || '';
    if (orderType && !(ORDER_TYPES as readonly string[]).includes(orderType)) {
      throw new D1AdminConflict(400, 'INVALID_ORDER_TYPE_FILTER', '不支援的訂單類型篩選');
    }

    const search = query.search?.trim() || '';
    if (search.length > 100) throw new D1AdminConflict(400, 'SEARCH_TOO_LONG', '搜尋關鍵字不可超過 100 字');

    const pageSize = query.page_size === undefined || query.page_size === ''
      ? DEFAULT_ORDER_LIST_PAGE_SIZE
      : (/^\d{1,3}$/.test(query.page_size) ? Number(query.page_size) : NaN);
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_ORDER_LIST_PAGE_SIZE) {
      throw new D1AdminConflict(400, 'INVALID_PAGE_SIZE', `每頁筆數須為 1 至 ${MAX_ORDER_LIST_PAGE_SIZE}`);
    }

    const mode: ListMode = dueMissing ? 'missing' : lifecycle;
    let cursor: OrderListCursor | null = null;
    if (query.cursor) {
      cursor = decodeCursor<OrderListCursor>(query.cursor, 'INVALID_ORDER_CURSOR');
      if (
        !cursor
        || cursor.v !== 2
        || cursor.mode !== mode
        || (cursor.due_is_null !== 0 && cursor.due_is_null !== 1)
        || typeof cursor.created_at !== 'string'
        || typeof cursor.id !== 'string'
        || !UUID_RE.test(cursor.id)
      ) {
        throw new D1AdminConflict(400, 'INVALID_ORDER_CURSOR', '訂單分頁游標與查詢條件不相符');
      }
      if (cursor.due_is_null === 0 && (typeof cursor.due_date !== 'string' || !validDate(cursor.due_date))) {
        throw new D1AdminConflict(400, 'INVALID_ORDER_CURSOR', '訂單分頁游標日期不正確');
      }
    }

    const where: string[] = [];
    const params: unknown[] = [];

    if (lifecycle !== 'all') {
      where.push('lifecycle_state = ?');
      params.push(lifecycle);
    }

    if (dueMissing) {
      where.push('due_date IS NULL');
    } else if (dueFrom && dueTo) {
      // N12: explicit (due_date IS NULL)=0 so SQLite can range-scan idx_orders_active_due / idx_orders_archived_due.
      where.push('(due_date IS NULL) = 0 AND due_date BETWEEN ? AND ?');
      params.push(dueFrom, dueTo);
    } else if (dueFrom) {
      where.push('(due_date IS NULL) = 0 AND due_date >= ?');
      params.push(dueFrom);
    } else if (dueTo) {
      where.push('(due_date IS NULL) = 0 AND due_date <= ?');
      params.push(dueTo);
    }

    if (status) {
      where.push('status = ?');
      params.push(status);
    }
    if (orderType) {
      where.push('order_type = ?');
      params.push(orderType);
    }

    if (search) {
      const normalized = tryNormalizePhoneIdentity(search);
      if (normalized) {
        where.push(`(
          normalized_phone = ?
          OR instr(lower(id), lower(?)) > 0
          OR instr(lower(order_number), lower(?)) > 0
          OR instr(lower(legacy_order_number), lower(?)) > 0
          OR instr(lower(customer_name), lower(?)) > 0
          OR instr(lower(customer_phone), lower(?)) > 0
          OR instr(lower(items_summary), lower(?)) > 0
          OR instr(lower(delivery_address), lower(?)) > 0
          OR instr(lower(store_id), lower(?)) > 0
          OR instr(lower(store_name), lower(?)) > 0
        )`);
        params.push(normalized, search, search, search, search, search, search, search, search, search);
      } else {
        where.push(`(
          instr(lower(id), lower(?)) > 0
          OR instr(lower(order_number), lower(?)) > 0
          OR instr(lower(legacy_order_number), lower(?)) > 0
          OR instr(lower(customer_name), lower(?)) > 0
          OR instr(lower(customer_phone), lower(?)) > 0
          OR instr(lower(items_summary), lower(?)) > 0
          OR instr(lower(delivery_address), lower(?)) > 0
          OR instr(lower(store_id), lower(?)) > 0
          OR instr(lower(store_name), lower(?)) > 0
        )`);
        params.push(search, search, search, search, search, search, search, search, search);
      }
    }

    if (cursor) {
      if (mode === 'missing') {
        where.push('(created_at < ? OR (created_at = ? AND id < ?))');
        params.push(cursor.created_at, cursor.created_at, cursor.id);
      } else if (mode === 'active') {
        if (cursor.due_is_null === 0) {
          where.push(
            '((due_date IS NULL) = 1 OR ((due_date IS NULL) = 0 AND (due_date > ? OR (due_date = ? AND (created_at > ? OR (created_at = ? AND id > ?))))))',
          );
          params.push(cursor.due_date, cursor.due_date, cursor.created_at, cursor.created_at, cursor.id);
        } else {
          where.push('((due_date IS NULL) = 1 AND (created_at > ? OR (created_at = ? AND id > ?)))');
          params.push(cursor.created_at, cursor.created_at, cursor.id);
        }
      } else {
        if (cursor.due_is_null === 0) {
          where.push(
            '((due_date IS NULL) = 1 OR ((due_date IS NULL) = 0 AND (due_date < ? OR (due_date = ? AND (created_at < ? OR (created_at = ? AND id < ?))))))',
          );
          params.push(cursor.due_date, cursor.due_date, cursor.created_at, cursor.created_at, cursor.id);
        } else {
          where.push('((due_date IS NULL) = 1 AND (created_at < ? OR (created_at = ? AND id < ?)))');
          params.push(cursor.created_at, cursor.created_at, cursor.id);
        }
      }
    }

    const orderBy = mode === 'missing'
      ? 'ORDER BY created_at DESC, id DESC'
      : mode === 'active'
        ? 'ORDER BY (due_date IS NULL) ASC, due_date ASC, created_at ASC, id ASC'
        : 'ORDER BY (due_date IS NULL) ASC, due_date DESC, created_at DESC, id DESC';

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const sql = `SELECT ${ORDER_SELECT_COLUMNS} FROM orders ${whereClause} ${orderBy} LIMIT ?`;
    params.push(pageSize + 1);

    const [rowsRes, missingRes] = await Promise.all([
      this.db.prepare(sql).bind(...params).all<OrderDbRow>(),
      this.db
        .prepare("SELECT COUNT(*) AS cnt FROM orders WHERE lifecycle_state = 'active' AND due_date IS NULL")
        .first<{ cnt: number }>(),
    ]);

    const fetched = rowsRes.results;
    const hasMore = fetched.length > pageSize;
    const pageRows = hasMore ? fetched.slice(0, pageSize) : fetched;
    const itemsMap = await this.loadItemsByOrderIds(pageRows.map((r) => r.id));

    const last = pageRows[pageRows.length - 1];
    const nextCursor = hasMore && last
      ? encodeCursor({
          v: 2,
          mode,
          due_is_null: last.due_date === null ? 1 : 0,
          due_date: last.due_date,
          created_at: last.created_at,
          id: last.id,
        })
      : null;

    return {
      orders: pageRows.map((row) => formatOrderRecord(row, itemsMap.get(row.id) ?? [], this.writeReady)),
      pagination: {
        page_size: pageSize,
        has_more: hasMore,
        next_cursor: nextCursor,
      },
      missing_due_date_count: Number(missingRes?.cnt ?? 0),
    };
  }

  async getOrderDetail(orderId: string): Promise<Record<string, unknown>> {
    const id = orderId.trim().toLowerCase();
    if (!UUID_RE.test(id)) throw new D1AdminConflict(400, 'INVALID_ORDER_ID', '訂單識別碼格式不正確');

    const row = await this.db
      .prepare(`SELECT ${ORDER_SELECT_COLUMNS} FROM orders WHERE id = ?`)
      .bind(id)
      .first<OrderDbRow>();
    if (!row) throw new D1AdminConflict(404, 'ORDER_NOT_FOUND', '找不到指定訂單');

    const [itemsRes, reshipsRes, eventsRes] = await Promise.all([
      this.db
        .prepare(
          'SELECT id, order_id, product_id, product_name, unit_price_cents, quantity, allocated_quantity, sort_order FROM order_items WHERE order_id = ? ORDER BY sort_order ASC, id ASC',
        )
        .bind(id)
        .all<OrderItemDbRow>(),
      this.db
        .prepare(
          'SELECT id, order_number, status, lifecycle_state, due_date, items_summary, created_at FROM orders WHERE parent_order_id = ? ORDER BY created_at DESC, id DESC',
        )
        .bind(id)
        .all<{ id: string; order_number: string; status: string; lifecycle_state: string; due_date: string | null; items_summary: string; created_at: string }>(),
      this.db
        .prepare(
          'SELECT id, operation_id, event_type, actor, reason, changes_json, created_at FROM order_events WHERE order_id = ? ORDER BY created_at DESC, id DESC LIMIT 50',
        )
        .bind(id)
        .all<{ id: string; operation_id: string | null; event_type: string; actor: string; reason: string; changes_json: string; created_at: string }>(),
    ]);

    return {
      ...formatOrderRecord(row, itemsRes.results, this.writeReady),
      reship_orders: reshipsRes.results,
      events: eventsRes.results.map((e) => ({
        id: e.id,
        operation_id: e.operation_id,
        event_type: e.event_type,
        actor: e.actor,
        reason: e.reason,
        changes: JSON.parse(e.changes_json || '{}'),
        created_at: e.created_at,
      })),
    };
  }

  async findDuplicateOrders(phone: string, date: string): Promise<DuplicateCandidate[]> {
    const normalized = tryNormalizePhoneIdentity(phone);
    if (!normalized || !validDate(date)) {
      throw new D1AdminConflict(400, 'INVALID_DUPLICATE_QUERY', '電話或日期格式不正確');
    }

    const res = await this.db
      .prepare(
        `SELECT id, order_number, customer_name
         FROM orders
         WHERE normalized_phone = ?
           AND due_date = ?
           AND status != '取消訂單'
           AND order_type = 'normal'
         ORDER BY created_at DESC, id DESC
         LIMIT 50`,
      )
      .bind(normalized, date)
      .all<{ id: string; order_number: string; customer_name: string }>();

    if (!res.results.length) return [];
    const itemsMap = await this.loadItemsByOrderIds(res.results.map((r) => r.id));
    return res.results.map((r) => {
      const items = itemsMap.get(r.id) ?? [];
      return {
        orderNumber: r.order_number,
        customerName: r.customer_name,
        items: items.length
          ? items.map((i) => ({
              ...(i.product_id ? { product_id: i.product_id } : {}),
              product: i.product_name,
              quantity: i.quantity,
            }))
          : null,
      };
    });
  }
}
