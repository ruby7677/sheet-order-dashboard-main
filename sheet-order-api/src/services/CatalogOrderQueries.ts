import { normalizePhoneIdentity } from './PhoneIdentity';
import {
  CatalogOrderError,
  constantTimeEqual,
  ensureStoreIdAddress,
  formatTaipeiTimestamp,
  formatTwdFromCents,
  lookupOrderSchema,
  parseOrThrow,
  progressLookupSchema,
  smsContextSchema,
  statusBatchSchema,
  type LookupOrderResult,
  type SmsContextResult,
  type StatusBatchItem,
} from './CatalogOrderSchemas';

interface LookupOrderRow {
  id: string;
  order_number: string;
  order_type: string;
  lifecycle_state: 'active' | 'archived';
  status: string;
  payment_method: string;
  payment_status: string;
  total_cents: number | null;
  due_date: string | null;
  legacy_due_date_raw: string;
  delivery_method: string;
  delivery_time: string;
  normalized_phone: string | null;
  items_summary: string;
  created_at_precision: 'ms' | 'second' | 'date_only' | 'unknown';
  created_at: string;
}

interface SmsContextRow extends LookupOrderRow {
  customer_name: string;
  customer_phone: string;
  delivery_address: string;
  store_id: string;
  contact_method: string;
  social_account: string;
  customer_note: string;
  admin_note: string;
  archived_at: string | null;
}

const PROGRESS_STATUS_LABELS: Record<string, string> = {
  訂單確認中: '訂單確認中',
  待處理: '待處理',
  已抄單: '已抄單',
  已出貨: '已出貨',
  取消訂單: '訂單已取消',
  已取消: '訂單已取消',
};

async function fetchItemsSummaryMap(db: D1Database, orderIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < orderIds.length; i += 50) {
    const chunk = orderIds.slice(i, i + 50);
    const placeholders = chunk.map(() => '?').join(',');
    const res = await db.prepare(
      `SELECT order_id, product_name, quantity FROM order_items
       WHERE order_id IN (${placeholders})
       ORDER BY order_id, sort_order, id`,
    ).bind(...chunk).all<{ order_id: string; product_name: string; quantity: number }>();
    const grouped = new Map<string, string[]>();
    for (const row of res.results ?? []) {
      const list = grouped.get(row.order_id) ?? [];
      list.push(`${row.product_name} x ${row.quantity}`);
      grouped.set(row.order_id, list);
    }
    for (const [oid, list] of grouped) out.set(oid, list.join(', '));
  }
  return out;
}

/** Spec §6.1: UUID + full phone (mobile or Taiwan landline E.164), excludes legacy_import, 90-day archive window. */
export async function lookupOrderInDb(db: D1Database, rawInput: unknown, now = new Date()): Promise<LookupOrderResult | null> {
  const input = parseOrThrow(lookupOrderSchema, rawInput, 'LOOKUP_INPUT_INVALID');
  let normalizedPhone: string;
  try {
    normalizedPhone = normalizePhoneIdentity(input.phone);
  } catch {
    throw new CatalogOrderError(400, 'INVALID_PHONE_IDENTITY', '請核對完整電話號碼');
  }

  const cutoffIso = new Date(now.getTime() - input.archive_window_days * 86400 * 1000).toISOString();
  const row = await db.prepare(
    `SELECT id, order_number, order_type, lifecycle_state, status, payment_method, payment_status,
            total_cents, due_date, legacy_due_date_raw, delivery_method, delivery_time,
            normalized_phone, items_summary, created_at_precision, created_at
     FROM orders
     WHERE id = ?
       AND order_type != 'legacy_import'
       AND (lifecycle_state = 'active' OR (lifecycle_state = 'archived' AND archived_at >= ?))`,
  ).bind(input.order_id, cutoffIso).first<LookupOrderRow>();

  if (!row || !row.normalized_phone || !constantTimeEqual(row.normalized_phone, normalizedPhone)) {
    return null;
  }

  const itemsMap = await fetchItemsSummaryMap(db, [row.id]);
  return {
    order_id: row.id,
    order_number: row.order_number,
    order_type: row.order_type,
    lifecycle_state: row.lifecycle_state,
    訂單時間: formatTaipeiTimestamp(row.created_at, row.created_at_precision),
    訂購商品: itemsMap.get(row.id) || row.items_summary,
    總金額: formatTwdFromCents(row.total_cents),
    配送方式: row.delivery_method,
    到貨日期: row.due_date ?? row.legacy_due_date_raw,
    配送時段: row.delivery_time,
    付款方式: row.payment_method,
    訂單狀態: row.status || '待處理',
    款項狀態: row.payment_status || '尚未標記',
  };
}

/** Spec §6.1: Name + phone allowlisted progress counts only (no PII or order IDs), excludes legacy_import & expired archives. */
export async function lookupProgressInDb(
  db: D1Database,
  rawInput: unknown,
  now = new Date(),
): Promise<{ counts: Record<string, Record<string, number>> }> {
  const input = parseOrThrow(progressLookupSchema, rawInput, 'PROGRESS_INPUT_INVALID');
  let normalizedPhone: string;
  try {
    normalizedPhone = normalizePhoneIdentity(input.phone);
  } catch {
    throw new CatalogOrderError(400, 'INVALID_PHONE_IDENTITY', '請核對完整電話號碼');
  }

  const cutoffIso = new Date(now.getTime() - input.archive_window_days * 86400 * 1000).toISOString();
  const res = await db.prepare(
    `SELECT due_date, status
     FROM orders
     WHERE normalized_phone = ?
       AND trim(customer_name) = ?
       AND order_type != 'legacy_import'
       AND (lifecycle_state = 'active' OR (lifecycle_state = 'archived' AND archived_at >= ?))`,
  ).bind(normalizedPhone, input.name.trim(), cutoffIso).all<{ due_date: string | null; status: string }>();

  const rawCounts = new Map<string, Record<string, number>>();
  for (const row of res.results ?? []) {
    const dateKey = row.due_date ?? '';
    const label = PROGRESS_STATUS_LABELS[row.status.trim()] ?? '待客服確認';
    const bucket = rawCounts.get(dateKey) ?? {};
    bucket[label] = (bucket[label] ?? 0) + 1;
    rawCounts.set(dateKey, bucket);
  }

  const counts: Record<string, Record<string, number>> = {};
  for (const key of Array.from(rawCounts.keys()).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))) {
    counts[key] = rawCounts.get(key)!;
  }
  return { counts };
}

/** Spec §5.1 / §6.1: Batch status lookup for local PHP reconciliation (up to 100 UUIDs). */
export async function statusBatchInDb(db: D1Database, rawInput: unknown): Promise<StatusBatchItem[]> {
  const input = parseOrThrow(statusBatchSchema, rawInput, 'STATUS_BATCH_INPUT_INVALID');
  const uniqueIds = Array.from(new Set(input.ids));
  const found = new Map<string, { order_number: string; status: string; lifecycle_state: 'active' | 'archived'; updated_at: string }>();

  for (let i = 0; i < uniqueIds.length; i += 50) {
    const chunk = uniqueIds.slice(i, i + 50);
    const placeholders = chunk.map(() => '?').join(',');
    const res = await db.prepare(
      `SELECT id, order_number, status, lifecycle_state, updated_at FROM orders WHERE id IN (${placeholders})`,
    ).bind(...chunk).all<{ id: string; order_number: string; status: string; lifecycle_state: 'active' | 'archived'; updated_at: string }>();
    for (const row of res.results ?? []) found.set(row.id, row);
  }

  return input.ids.map((id) => {
    const row = found.get(id);
    if (!row) {
      return { id, exists: false, order_number: null, status: null, lifecycle_state: null, updated_at: null };
    }
    return {
      id,
      exists: true,
      order_number: row.order_number,
      status: row.status,
      lifecycle_state: row.lifecycle_state,
      updated_at: row.updated_at,
    };
  });
}

/** Spec §5.1 / §6.1 / N9: Latest authoritative D1 order context for local PHP SMS retry. */
export async function smsContextInDb(db: D1Database, rawInput: unknown): Promise<SmsContextResult> {
  const input = parseOrThrow(smsContextSchema, rawInput, 'SMS_CONTEXT_INPUT_INVALID');
  const row = await db.prepare(
    `SELECT id, order_number, order_type, lifecycle_state, status, payment_method, payment_status,
            total_cents, due_date, legacy_due_date_raw, delivery_method, delivery_address, delivery_time,
            store_id, customer_name, customer_phone, normalized_phone, contact_method, social_account,
            customer_note, admin_note, items_summary, archived_at, created_at_precision, created_at
     FROM orders WHERE id = ?`,
  ).bind(input.id).first<SmsContextRow>();

  if (!row) throw new CatalogOrderError(404, 'ORDER_NOT_FOUND', '找不到指定訂單');

  const itemsMap = await fetchItemsSummaryMap(db, [row.id]);
  const noteParts = [row.customer_note.trim(), row.admin_note.trim()].filter(Boolean);
  return {
    id: row.id,
    order_number: row.order_number,
    order_type: row.order_type,
    lifecycle_state: row.lifecycle_state,
    status: row.status,
    payment_status: row.payment_status,
    timestamp: formatTaipeiTimestamp(row.created_at, row.created_at_precision),
    customer_name: row.customer_name,
    phone: row.customer_phone,
    delivery_method: row.delivery_method,
    address: ensureStoreIdAddress(row.delivery_method, row.delivery_address, row.store_id),
    preferred_date: row.due_date ?? row.legacy_due_date_raw,
    preferred_time: row.delivery_time,
    notes: noteParts.join(' | '),
    order_items: itemsMap.get(row.id) || row.items_summary,
    total_amount: formatTwdFromCents(row.total_cents),
    total_cents: row.total_cents,
    contact_method: row.contact_method,
    social_account: row.social_account,
    payment_method: row.payment_method,
    archived_at: row.archived_at ? formatTaipeiTimestamp(row.archived_at, 'ms') : '',
  };
}
