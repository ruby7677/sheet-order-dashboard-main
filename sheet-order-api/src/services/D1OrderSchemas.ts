import { z } from 'zod';
import { OrderConflict, payments, statuses } from './OrderContract';
import { validDate } from './CatalogService';
import { formatTaipeiTimestamp, formatTwdFromCents } from './CatalogOrderSchemas';

export const MAX_ORDER_LIST_PAGE_SIZE = 500;
export const DEFAULT_ORDER_LIST_PAGE_SIZE = 100;
export const MAX_ARCHIVE_BATCH_SIZE = 100;
export const MAX_CUSTOMER_PAGE_SIZE = 200;
export const DEFAULT_CUSTOMER_PAGE_SIZE = 50;

const CONTROL_CHARS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
export const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const DELIVERY_METHODS = ['宅配到府', '7-11門市', '來店自取', '門市取貨'] as const;
export const ORDER_TYPES = ['normal', 'reship', 'legacy_import'] as const;
export const LIFECYCLE_STATES = ['active', 'archived'] as const;
export const ALL_ORDER_STATUSES = [...statuses, 'legacy_status_unknown'] as const;

export class D1AdminConflict extends OrderConflict {
  constructor(
    status: number,
    code: string,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(status, code, message);
    this.name = 'D1AdminConflict';
  }
}

export const safeText = (max: number, required = false) =>
  z.string()
    .max(max)
    .refine((v) => !CONTROL_CHARS.test(v), '不可包含控制字元')
    .refine((v) => !required || v.trim().length > 0, '欄位不可為空');

export const uuidField = z.string().trim().toLowerCase().regex(UUID_RE, '識別碼須為有效 UUID');
export const positiveRevision = z.number().int().min(1);
export const calendarDateField = z.string().refine((v) => validDate(v), '日期須為有效 YYYY-MM-DD');

export const d1StatusMutationSchema = z.object({
  id: uuidField,
  expected_revision: positiveRevision,
  operation_id: uuidField,
  status: z.enum(statuses),
}).strict();

export const d1PaymentMutationSchema = z.object({
  id: uuidField,
  expected_revision: positiveRevision,
  operation_id: uuidField,
  status: z.enum(payments),
}).strict();

export const d1ItemsMutationSchema = z.object({
  id: uuidField,
  expected_revision: positiveRevision,
  operation_id: uuidField,
  items: z.array(z.object({
    product_id: z.string().min(1).max(64),
    quantity: z.number().int().min(1).max(100),
  }).strict()).min(1).max(50),
}).strict();

export const d1DetailsMutationSchema = z.object({
  expected_revision: positiveRevision,
  operation_id: uuidField,
  due_date: calendarDateField.nullable().optional(),
  delivery_method: z.enum(DELIVERY_METHODS).optional(),
  delivery_address: safeText(400).optional(),
  delivery_time: safeText(30).optional(),
  store_id: safeText(30).optional(),
  store_name: safeText(100).optional(),
  store_address: safeText(250).optional(),
  customer_name: safeText(100, true).optional(),
  customer_phone: safeText(30, true).optional(),
  contact_method: safeText(50).optional(),
  social_account: safeText(100).optional(),
  payment_method: safeText(50, true).optional(),
  customer_note: safeText(2000).optional(),
  admin_note: safeText(4000).optional(),
}).strict();

export const d1PricingMutationSchema = z.object({
  expected_revision: positiveRevision,
  operation_id: uuidField,
  reason: safeText(300, true).refine((v) => v.trim().length >= 3, '請填寫至少 3 字的調價或核價原因'),
  items: z.array(z.object({
    product_id: z.string().min(1).max(64),
    product_name: safeText(150, true).optional(),
    unit_price_cents: z.number().int().min(0).max(10_000_000),
    quantity: z.number().int().min(1).max(100),
  }).strict()).min(1).max(50).optional(),
  shipping_cents: z.number().int().min(0).max(1_000_000).optional(),
  adjustment_cents: z.number().int().min(-10_000_000).max(10_000_000).optional(),
  allow_total_change: z.boolean().default(false),
}).strict();

export const d1ReshipSchema = z.object({
  operation_id: uuidField,
  reship_order_id: uuidField.optional(),
  due_date: calendarDateField,
  items: z.array(z.object({
    product_id: z.string().min(1).max(64),
    quantity: z.number().int().min(1).max(100),
  }).strict()).min(1).max(50),
  delivery_method: z.enum(DELIVERY_METHODS).optional(),
  delivery_address: safeText(400).optional(),
  delivery_time: safeText(30).optional(),
  store_id: safeText(30).optional(),
  store_name: safeText(100).optional(),
  store_address: safeText(250).optional(),
  payment_method: safeText(50, true).optional(),
  payment_status: z.enum(payments).optional(),
  reason: safeText(300, true).refine((v) => v.trim().length >= 3, '請填寫至少 3 字的補寄原因'),
  admin_note: safeText(4000).optional(),
}).strict();

export const d1ArchiveBatchSchema = z.object({
  operation_id: uuidField,
  orders: z.array(z.object({
    id: uuidField,
    expected_revision: positiveRevision,
  }).strict()).min(1).max(MAX_ARCHIVE_BATCH_SIZE),
  reason: safeText(300).default('週期結案封存'),
}).strict();

export const d1UnarchiveSchema = z.object({
  expected_revision: positiveRevision,
  operation_id: uuidField,
  reason: safeText(300).default('解除封存'),
}).strict();

export const d1UpdateCustomerSchema = z.object({
  expected_revision: positiveRevision,
  tags: z.array(safeText(30, true)).max(20).optional(),
  internal_note: safeText(2000).optional(),
  latest_name: safeText(100, true).optional(),
  contact_method: safeText(50).optional(),
  social_account: safeText(100).optional(),
}).strict();

export interface OrderDbRow {
  id: string;
  order_number: string;
  legacy_order_number: string;
  revision: number;
  customer_id: string | null;
  parent_order_id: string | null;
  order_type: 'normal' | 'reship' | 'legacy_import';
  source: string;
  inventory_authority: 'd1_items' | 'legacy_proof' | 'none';
  lifecycle_state: 'active' | 'archived';
  archived_at: string | null;
  archived_by: string | null;
  status: string;
  payment_method: string;
  payment_status: string;
  amount_state: 'exact' | 'total_only' | 'unknown';
  subtotal_cents: number | null;
  shipping_cents: number | null;
  adjustment_cents: number;
  total_cents: number | null;
  due_date: string | null;
  legacy_due_date_raw: string;
  delivery_method: string;
  delivery_address: string;
  delivery_time: string;
  store_id: string;
  store_name: string;
  store_address: string;
  customer_name: string;
  customer_phone: string;
  normalized_phone: string | null;
  contact_method: string;
  social_account: string;
  customer_note: string;
  admin_note: string;
  items_summary: string;
  legacy_unparsed: number;
  has_shipped: number;
  stock_restored: number;
  created_at_precision: string;
  created_at: string;
  updated_at: string;
}

export interface OrderItemDbRow {
  id: number;
  order_id: string;
  product_id: string | null;
  product_name: string;
  unit_price_cents: number | null;
  quantity: number;
  allocated_quantity: number;
  sort_order: number;
}

export interface OrderMutationRow {
  operation_id: string;
  order_id: string | null;
  kind: string;
  actor: string;
  request_fingerprint: string;
  result_json: string;
}

export function parseAdminInput<S extends z.ZodTypeAny>(schema: S, raw: unknown, code = 'INVALID_REQUEST'): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new D1AdminConflict(400, code, first?.message || '請求欄位格式錯誤');
  }
  return parsed.data;
}

export async function sha256Hex(value: unknown): Promise<string> {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function encodeCursor(payload: Record<string, unknown>): string {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeCursor<T>(cursor: string, code = 'INVALID_CURSOR'): T {
  if (!cursor || cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    throw new D1AdminConflict(400, code, '分頁游標格式不正確');
  }
  try {
    const padded = cursor.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (cursor.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    throw new D1AdminConflict(400, code, '分頁游標格式不正確');
  }
}

export function formatOrderRecord(row: OrderDbRow, items: OrderItemDbRow[], writeReady: boolean): Record<string, unknown> {
  const pricedItems = row.amount_state === 'exact'
    ? items.filter((i) => i.product_id && i.unit_price_cents !== null).map((i) => ({
        product_id: i.product_id!,
        product: i.product_name,
        quantity: i.quantity,
        unit_price: i.unit_price_cents! / 100,
        price: i.unit_price_cents! / 100,
        subtotal: (i.unit_price_cents! * i.quantity) / 100,
      }))
    : null;
  const noteParts = [row.customer_note, row.admin_note].filter((v) => v.trim().length > 0);
  const canEditItems = writeReady
    && row.lifecycle_state === 'active'
    && row.order_type !== 'legacy_import'
    && row.amount_state === 'exact'
    && row.has_shipped === 0
    && row.stock_restored === 0
    && !['已出貨', '取消訂單'].includes(row.status);
  return {
    id: row.id,
    order_number: row.order_number,
    orderNumber: row.order_number,
    legacy_order_number: row.legacy_order_number,
    revision: row.revision,
    customer_id: row.customer_id,
    parent_order_id: row.parent_order_id,
    order_type: row.order_type,
    source: row.source,
    inventory_authority: row.inventory_authority,
    lifecycle_state: row.lifecycle_state,
    archived_at: row.archived_at,
    archived_by: row.archived_by,
    status: row.status,
    payment_method: row.payment_method,
    paymentMethod: row.payment_method,
    payment_status: row.payment_status,
    paymentStatus: row.payment_status,
    amount_state: row.amount_state,
    subtotal_cents: row.subtotal_cents,
    shipping_cents: row.shipping_cents,
    adjustment_cents: row.adjustment_cents,
    total_cents: row.total_cents,
    amount: row.total_cents !== null ? formatTwdFromCents(row.total_cents) : '',
    due_date: row.due_date,
    dueDate: row.due_date ?? '',
    legacy_due_date_raw: row.legacy_due_date_raw,
    delivery_method: row.delivery_method,
    deliveryMethod: row.delivery_method,
    delivery_address: row.delivery_address,
    deliveryAddress: row.delivery_address,
    delivery_time: row.delivery_time,
    deliveryTime: row.delivery_time,
    store_id: row.store_id,
    store_name: row.store_name,
    store_address: row.store_address,
    customer_name: row.customer_name,
    customerName: row.customer_name,
    customer_phone: row.customer_phone,
    customerPhone: row.customer_phone,
    normalized_phone: row.normalized_phone,
    contact_method: row.contact_method,
    social_account: row.social_account,
    customer_note: row.customer_note,
    admin_note: row.admin_note,
    note: noteParts.join('\n'),
    items_summary: row.items_summary,
    items: row.items_summary,
    order_items: items.map((i) => ({
      id: i.id,
      product_id: i.product_id,
      product_name: i.product_name,
      unit_price_cents: i.unit_price_cents,
      quantity: i.quantity,
      allocated_quantity: i.allocated_quantity,
      sort_order: i.sort_order,
    })),
    priced_items: pricedItems,
    can_edit_items: canEditItems,
    can_manage: writeReady && row.order_type !== 'legacy_import',
    historical: row.order_type === 'legacy_import' || row.inventory_authority === 'none',
    operation_pending: false,
    legacy_unparsed: row.legacy_unparsed === 1,
    has_shipped: row.has_shipped === 1,
    stock_restored: row.stock_restored === 1,
    created_at_precision: row.created_at_precision,
    created_at: row.created_at,
    createdAt: row.created_at_precision === 'unknown' ? '' : formatTaipeiTimestamp(row.created_at),
    updated_at: row.updated_at,
  };
}

export function buildItemsSummary(items: ReadonlyArray<{ product_name: string; quantity: number }>): string {
  return items.map((i) => `${i.product_name} x ${i.quantity}`).join(', ');
}

export function replaceStoreIdAddress(deliveryMethod: string, address: string, storeId: string): string {
  const trimmedAddr = address.trim();
  const trimmedStoreId = storeId.trim();
  if (deliveryMethod === '7-11門市' && /^\d{6}$/.test(trimmedStoreId)) {
    const base = trimmedAddr.replace(/\s*\d{6}$/, '').trim();
    return (base ? `${base} ${trimmedStoreId}` : trimmedStoreId).slice(0, 400);
  }
  return trimmedAddr;
}

export function bumpSheetSyncStatement(db: D1Database): D1PreparedStatement {
  return db.prepare(
    'INSERT INTO sheet_sync_state(id, desired_version) VALUES(1, 1) ON CONFLICT(id) DO UPDATE SET desired_version = desired_version + 1',
  );
}

export async function findExistingMutation(
  db: D1Database,
  operationId: string,
  expected: { order_id: string | null; kind: string; actor: string; fingerprint: string },
): Promise<Record<string, unknown> | null> {
  const row = await db
    .prepare('SELECT operation_id, order_id, kind, actor, request_fingerprint, result_json FROM order_mutations WHERE operation_id = ?')
    .bind(operationId)
    .first<OrderMutationRow>();
  if (!row) return null;
  if (
    row.order_id !== expected.order_id
    || row.kind !== expected.kind
    || row.actor !== expected.actor
    || row.request_fingerprint !== expected.fingerprint
  ) {
    throw new D1AdminConflict(409, 'OPERATION_ID_REUSED', '操作識別碼已被其他請求使用');
  }
  const parsed = JSON.parse(row.result_json || '{}') as Record<string, unknown>;
  return { ...parsed, reused: true };
}
