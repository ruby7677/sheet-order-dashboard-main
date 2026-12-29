import type { OrderRow } from './OrderContract';

export interface ExportD1Statement {
  bind(...values: unknown[]): ExportD1Statement;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

export interface ExportD1Database {
  prepare(query: string): ExportD1Statement;
}

export const SHEET1_HEADERS: OrderRow = [
  '訂單時間',
  '客戶姓名',
  '客戶電話',
  '配送方式',
  '地址',
  '到貨日期',
  '到貨時段',
  '備註',
  '訂購商品',
  '總金額',
  '透過什麼聯繫賣家',
  '社交軟體名字',
  '付款方式',
  '訂單編號',
  '訂單狀態',
  '款項狀態',
  'UUID',
  '歸檔時間',
];

export interface EmergencyExportOptions {
  scope?: 'active' | 'since' | 'all';
  since?: string;
  includeLegacyImport?: boolean;
  includeHeader?: boolean;
  quotePhoneForSheet?: boolean;
  includeUtf8Bom?: boolean;
}

export interface EmergencyExportSummary {
  scope: 'active' | 'since' | 'all';
  since: string | null;
  total_orders: number;
  active_orders: number;
  archived_orders: number;
  reship_orders: number;
  missing_due_date_orders: number;
  total_amount_cents: number;
  pii_redacted: true;
}

export interface EmergencyExportResult {
  headers: OrderRow;
  rows: OrderRow[];
  sheet_values: OrderRow[];
  csv: string;
  summary: EmergencyExportSummary;
}

interface ExportOrderRecord {
  id: string;
  order_number: string;
  legacy_order_number: string;
  parent_order_id: string | null;
  parent_order_number: string | null;
  order_type: 'normal' | 'reship' | 'legacy_import';
  lifecycle_state: 'active' | 'archived';
  archived_at: string | null;
  status: string;
  payment_method: string;
  payment_status: string;
  total_cents: number | null;
  due_date: string | null;
  legacy_due_date_raw: string;
  delivery_method: string;
  delivery_address: string;
  delivery_time: string;
  store_id: string;
  customer_name: string;
  customer_phone: string;
  contact_method: string;
  social_account: string;
  customer_note: string;
  admin_note: string;
  items_summary: string;
  created_at_precision: 'ms' | 'second' | 'date_only' | 'unknown';
  created_at: string;
}

interface ExportItemRecord {
  order_id: string;
  product_name: string;
  quantity: number;
}

const FORMULA_PREFIX = /^[=+\-@\t\r]/;
const BLANK_TIME_SENTINEL = '1970-01-01T00:00:00.000Z';

/** Prevents spreadsheet formula injection (CWE-1236) for untrusted text fields. */
export function sanitizeSheetText(value: string): string {
  const s = String(value ?? '');
  if (!s) return '';
  return FORMULA_PREFIX.test(s) ? `'${s}` : s;
}

/** Preserves leading zero on Taiwan phone numbers in Sheets without duplicating apostrophes. */
export function formatSheetPhone(rawPhone: string, quoteLeadingZero = true): string {
  const trimmed = String(rawPhone ?? '').trim();
  if (!trimmed) return '';
  const stripped = trimmed.replace(/^'+/, '');
  if (!stripped) return '';
  if (FORMULA_PREFIX.test(stripped)) return `'${stripped}`;
  if (quoteLeadingZero && /^0\d/.test(stripped)) return `'${stripped}`;
  return stripped;
}

/** Formats a UTC ISO timestamp as Asia/Taipei (UTC+8) `YYYY-MM-DD HH:mm:ss` (no DST). */
export function formatTaipeiTimestamp(
  iso: string | null | undefined,
  precision: 'ms' | 'second' | 'date_only' | 'unknown' = 'ms',
): string {
  if (!iso) return '';
  if (precision === 'unknown' && iso === BLANK_TIME_SENTINEL) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return String(iso);
  const taipei = new Date(ms + 8 * 60 * 60 * 1000);
  const yyyy = String(taipei.getUTCFullYear()).padStart(4, '0');
  const mm = String(taipei.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(taipei.getUTCDate()).padStart(2, '0');
  if (precision === 'date_only') return `${yyyy}-${mm}-${dd}`;
  const hh = String(taipei.getUTCHours()).padStart(2, '0');
  const mi = String(taipei.getUTCMinutes()).padStart(2, '0');
  const ss = String(taipei.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

export function formatTwdFromCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  if (cents % 100 === 0) return String(cents / 100);
  return (cents / 100).toFixed(2).replace(/\.?0+$/, '');
}

function buildDeliveryAddress(order: ExportOrderRecord): string {
  const addr = String(order.delivery_address ?? '').trim();
  const storeId = String(order.store_id ?? '').trim();
  if (order.delivery_method === '7-11門市' && /^\d{6}$/.test(storeId) && !addr.endsWith(storeId)) {
    return addr ? `${addr} ${storeId}` : storeId;
  }
  return addr;
}

function buildCombinedNote(order: ExportOrderRecord): string {
  const parts: string[] = [];
  if (order.order_type === 'reship') {
    const ref = order.parent_order_number || order.parent_order_id || '';
    const tag = ref ? `[補寄原單:${ref}]` : '[補寄單]';
    if (!order.admin_note.includes(tag) && !order.customer_note.includes(tag)) parts.push(tag);
  }
  if (order.customer_note.trim()) parts.push(order.customer_note.trim());
  if (order.admin_note.trim()) {
    parts.push(order.customer_note.trim() ? `[管理] ${order.admin_note.trim()}` : order.admin_note.trim());
  }
  return sanitizeSheetText(parts.join(' | '));
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function rowsToCsv(rows: ReadonlyArray<OrderRow>, includeUtf8Bom = true): string {
  const body = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')).join('\r\n');
  return `${includeUtf8Bom ? '\uFEFF' : ''}${body}${body ? '\r\n' : ''}`;
}

/**
 * Exports D1 orders back into the exact legacy Sheet1 A:R 18-column contract (Spec §8.4 C4)
 * for zero-loss emergency rollback or spreadsheet audit snapshots.
 */
export async function exportD1ToSheet1(
  db: ExportD1Database,
  options: EmergencyExportOptions = {},
): Promise<EmergencyExportResult> {
  const scope = options.scope ?? 'active';
  if (scope === 'since' && (!options.since || !Number.isFinite(Date.parse(options.since)))) {
    throw new Error('INVALID_SINCE_TIMESTAMP: scope="since" requires a valid ISO 8601 since timestamp');
  }

  const where: string[] = [];
  const params: unknown[] = [];

  if (scope === 'active') {
    where.push("o.lifecycle_state = 'active'");
  } else if (scope === 'since') {
    where.push('(o.created_at >= ? OR o.updated_at >= ?)');
    params.push(options.since!, options.since!);
    if (!options.includeLegacyImport) where.push("o.order_type != 'legacy_import'");
  } else if (!options.includeLegacyImport) {
    where.push("o.order_type != 'legacy_import'");
  }

  const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const ordersRes = await db.prepare(
    `SELECT
      o.id, o.order_number, o.legacy_order_number, o.parent_order_id,
      p.order_number AS parent_order_number,
      o.order_type, o.lifecycle_state, o.archived_at, o.status,
      o.payment_method, o.payment_status, o.total_cents,
      o.due_date, o.legacy_due_date_raw, o.delivery_method, o.delivery_address,
      o.delivery_time, o.store_id, o.customer_name, o.customer_phone,
      o.contact_method, o.social_account, o.customer_note, o.admin_note,
      o.items_summary, o.created_at_precision, o.created_at
     FROM orders o
     LEFT JOIN orders p ON p.id = o.parent_order_id
     ${whereClause}
     ORDER BY (o.due_date IS NULL), o.due_date, o.created_at, o.id`,
  ).bind(...params).all<ExportOrderRecord>();

  const orders = ordersRes.results ?? [];
  const itemsByOrder = new Map<string, string[]>();

  // Fetch normalized order_items in safe parameter chunks (<= 50 per IN clause for D1 100-param limit).
  for (let i = 0; i < orders.length; i += 50) {
    const ids = orders.slice(i, i + 50).map((o) => o.id);
    const placeholders = ids.map(() => '?').join(',');
    const itemsRes = await db.prepare(
      `SELECT order_id, product_name, quantity FROM order_items
       WHERE order_id IN (${placeholders})
       ORDER BY order_id, sort_order, id`,
    ).bind(...ids).all<ExportItemRecord>();
    for (const item of itemsRes.results ?? []) {
      const list = itemsByOrder.get(item.order_id) ?? [];
      list.push(`${item.product_name} x ${item.quantity}`);
      itemsByOrder.set(item.order_id, list);
    }
  }

  const quotePhone = options.quotePhoneForSheet ?? true;
  const rows: OrderRow[] = [];
  let activeOrders = 0;
  let archivedOrders = 0;
  let reshipOrders = 0;
  let missingDueDateOrders = 0;
  let totalAmountCents = 0;

  for (const order of orders) {
    if (order.lifecycle_state === 'active') activeOrders++;
    else archivedOrders++;
    if (order.order_type === 'reship') reshipOrders++;
    if (!order.due_date) missingDueDateOrders++;
    if (typeof order.total_cents === 'number' && order.status !== '取消訂單') totalAmountCents += order.total_cents;

    const normalizedItems = itemsByOrder.get(order.id);
    const itemsText = normalizedItems?.length ? normalizedItems.join(', ') : (order.items_summary ?? '');
    const statusText = order.status === 'legacy_status_unknown' ? '' : order.status;
    const archivedText = order.lifecycle_state === 'archived' && order.archived_at
      ? formatTaipeiTimestamp(order.archived_at, 'ms')
      : '';

    rows.push([
      formatTaipeiTimestamp(order.created_at, order.created_at_precision),
      sanitizeSheetText(order.customer_name),
      formatSheetPhone(order.customer_phone, quotePhone),
      sanitizeSheetText(order.delivery_method),
      sanitizeSheetText(buildDeliveryAddress(order)),
      order.due_date ?? sanitizeSheetText(order.legacy_due_date_raw),
      sanitizeSheetText(order.delivery_time),
      buildCombinedNote(order),
      sanitizeSheetText(itemsText),
      formatTwdFromCents(order.total_cents),
      sanitizeSheetText(order.contact_method),
      sanitizeSheetText(order.social_account),
      sanitizeSheetText(order.payment_method),
      order.legacy_order_number || order.order_number,
      statusText,
      order.payment_status,
      order.id,
      archivedText,
    ]);
  }

  const includeHeader = options.includeHeader ?? true;
  const sheetValues: OrderRow[] = includeHeader ? [SHEET1_HEADERS, ...rows] : [...rows];
  const csv = rowsToCsv(sheetValues, options.includeUtf8Bom ?? true);

  return {
    headers: SHEET1_HEADERS,
    rows,
    sheet_values: sheetValues,
    csv,
    summary: {
      scope,
      since: options.since ?? null,
      total_orders: orders.length,
      active_orders: activeOrders,
      archived_orders: archivedOrders,
      reship_orders: reshipOrders,
      missing_due_date_orders: missingDueDateOrders,
      total_amount_cents: totalAmountCents,
      pii_redacted: true,
    },
  };
}
