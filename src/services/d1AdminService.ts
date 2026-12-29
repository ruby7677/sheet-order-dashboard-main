import { adminFetch } from './adminApi';
import type { Order } from '@/types/order';
import type { D1CustomerStats, D1FrequentAddress } from '@/types/customer';
import type { SheetRowData } from '@/types/api';

export class D1ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'D1ApiError';
  }
}

export interface D1OrderEvent {
  id: number;
  operation_id: string | null;
  event_type: string;
  actor: string;
  reason: string;
  changes: Record<string, unknown>;
  created_at: string;
}

export interface D1ReshipSummary {
  id: string;
  order_number: string;
  status: string;
  lifecycle_state: string;
  due_date: string | null;
  items_summary: string;
  created_at: string;
}

export interface D1OrderDetailResponse extends SheetRowData {
  reship_orders?: D1ReshipSummary[];
  events?: D1OrderEvent[];
}

export interface D1OrderDetailsPatch {
  due_date?: string | null;
  delivery_method?: '宅配到府' | '7-11門市' | '來店自取' | '門市取貨';
  delivery_address?: string;
  delivery_time?: string;
  store_id?: string;
  store_name?: string;
  store_address?: string;
  customer_name?: string;
  customer_phone?: string;
  contact_method?: string;
  social_account?: string;
  payment_method?: string;
  customer_note?: string;
  admin_note?: string;
}

export interface D1PricingPayload {
  reason: string;
  items?: Array<{
    product_id: string;
    product_name?: string;
    unit_price_cents: number;
    quantity: number;
  }>;
  shipping_cents?: number;
  adjustment_cents?: number;
  allow_total_change?: boolean;
}

export interface D1ReshipPayload {
  due_date: string;
  items: Array<{ product_id: string; quantity: number }>;
  delivery_method?: '宅配到府' | '7-11門市' | '來店自取' | '門市取貨';
  delivery_address?: string;
  delivery_time?: string;
  store_id?: string;
  store_name?: string;
  store_address?: string;
  payment_method?: string;
  payment_status?: '未收費' | '已收費' | '待轉帳' | '未全款' | '特殊';
  reason: string;
  admin_note?: string;
}

export interface D1ArchiveBatchResult {
  success: boolean;
  archived_ids: string[];
  archived_count: number;
  skipped_unshipped_ids: string[];
  missing_due_date_orders: Array<{ id: string; order_number: string; status?: string; created_at?: string }>;
  reused?: boolean;
  message?: string;
}

/** 後端於冪等查詢後才做的業務拒絕（或必然相同的格式拒絕）：代表此 operation_id 沒有寫入。 */
export const DEFINITIVE_D1_PREWRITE_CODES = new Set([
  'INVALID_JSON', 'INVALID_ORDER_ID', 'INVALID_STATUS_MUTATION', 'INVALID_PAYMENT_MUTATION',
  'INVALID_ITEMS_MUTATION', 'INVALID_PRICING_MUTATION', 'INVALID_DETAILS_MUTATION',
  'INVALID_RESHIP_REQUEST', 'INVALID_ARCHIVE_BATCH', 'INVALID_UNARCHIVE_REQUEST',
  'EMPTY_DETAILS_UPDATE', 'EMPTY_PRICING_UPDATE', 'INVALID_PHONE_IDENTITY',
  'STALE_ORDER', 'ORDER_NOT_FOUND', 'LEGACY_ORDER_READ_ONLY', 'LEGACY_IMPORT_CANNOT_UNARCHIVE',
  'ORDER_ARCHIVED', 'ORDER_NOT_ARCHIVED', 'ORDER_NOT_EDITABLE', 'CANCELLED_ORDER_CLOSED',
  'INVALID_RESHIP_PARENT', 'CANNOT_RESHIP_CANCELLED_ORDER', 'RESHIP_COD_FORBIDDEN',
  'RESHIP_PRICING_FORBIDDEN', 'ORDER_ID_CONFLICT', 'PRICE_TOTAL_MISMATCH',
  'PRICING_ALREADY_CONFIRMED', 'PRICING_CONFIRMATION_REQUIRED', 'PRICING_ITEMS_REQUIRED',
  'PRICING_STATE_UNSUPPORTED', 'UNMAPPED_ITEM_PRESENT', 'INVALID_TOTAL_AFTER_ADJUSTMENT',
  'INVALID_TOTAL_AMOUNT', 'DUPLICATE_PRODUCT', 'DUPLICATE_ORDER', 'UNKNOWN_PRODUCT',
  'DELIVERY_RULE_REQUIRED', 'ORDER_STOCK_REJECTED', 'CATALOG_CONFLICT', 'OPERATION_ID_REUSED',
  'ORDER_PHYSICAL_DELETE_DISABLED', 'ARCHIVE_BATCH_CONFLICT',
]);

/** 限速／權限／維護閘門在冪等查詢之前執行：只代表「這次」未寫入，不能證明先前同一操作未寫入。 */
export const D1_GATE_REJECTION_CODES = new Set([
  'ADMIN_RATE_LIMITED', 'ADMIN_LIMIT_UNAVAILABLE', 'OPERATION_FORBIDDEN',
  'ORDER_MIGRATION_PENDING', 'D1_ORDERS_NOT_ENABLED',
]);

/** 明確業務拒絕才可更換 operation_id；閘門碼與結果不明一律沿用原識別碼。 */
export function isDefinitiveD1Rejection(error: unknown): boolean {
  return error instanceof D1ApiError
    && typeof error.code === 'string'
    && !D1_GATE_REJECTION_CODES.has(error.code)
    && DEFINITIVE_D1_PREWRITE_CODES.has(error.code);
}

export interface D1CustomerDetailData {
  customer: {
    id: string;
    revision: number;
    normalized_phone: string;
    display_phone: string;
    latest_name: string;
    contact_method: string;
    social_account: string;
    line_user_id: string | null;
    tags: string[];
    internal_note: string;
    created_at: string;
    updated_at: string;
  };
  stats: D1CustomerStats;
  frequent_addresses: D1FrequentAddress[];
  orders: SheetRowData[];
  orders_pagination: {
    page_size: number;
    has_more: boolean;
    next_cursor: string | null;
  };
}

export interface D1CustomerUpdatePayload {
  expected_revision: number;
  tags?: string[];
  internal_note?: string;
  latest_name?: string;
  contact_method?: string;
  social_account?: string;
}

export interface SheetsMirrorStatusData {
  desired_version: number;
  synced_version: number;
  pending: boolean;
  lease_active: boolean;
  lease_until: string | null;
  last_synced_at: string | null;
  last_forced_full_sync_at?: string | null;
  last_attempt_at?: string | null;
  last_row_count: number;
  last_error: string | null;
  consecutive_failures: number;
  next_retry_at: string | null;
}

export interface SheetsMirrorStatusEnvelope {
  d1Enabled: boolean;
  mirrorEnabled: boolean;
  data: SheetsMirrorStatusData | null;
}

async function d1Json<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!path.startsWith('/api/') || path.includes('://')) {
    throw new D1ApiError('無效的管理 API 路徑', 400, 'INVALID_PATH');
  }
  const res = await adminFetch(path, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    // Non-JSON response falls through to status-based error.
  }
  if (!res.ok || body.success === false) {
    throw new D1ApiError(
      typeof body.message === 'string' && body.message ? body.message : `請求失敗（HTTP ${res.status}）`,
      res.status,
      typeof body.code === 'string' ? body.code : undefined,
      body,
    );
  }
  return body as T;
}

export async function fetchD1OrderDetail(id: string): Promise<D1OrderDetailResponse> {
  const res = await d1Json<{ success: true; data: D1OrderDetailResponse }>(`/api/orders/${encodeURIComponent(id)}`);
  return res.data;
}

export async function updateD1OrderDetails(
  id: string,
  expectedRevision: number,
  patch: D1OrderDetailsPatch,
  operationId?: string,
): Promise<{ success: true; id: string; revision: number; order?: SheetRowData; message?: string }> {
  return d1Json(`/api/orders/${encodeURIComponent(id)}/details`, {
    method: 'PUT',
    body: JSON.stringify({
      expected_revision: expectedRevision,
      operation_id: operationId || crypto.randomUUID(),
      ...patch,
    }),
  });
}

export async function submitD1OrderPricing(
  id: string,
  expectedRevision: number,
  payload: D1PricingPayload,
  operationId?: string,
): Promise<{
  success: true;
  id: string;
  revision: number;
  amount_state?: 'exact' | 'total_only' | 'unknown';
  subtotal_cents?: number;
  shipping_cents?: number;
  adjustment_cents?: number;
  total_cents?: number;
  total?: number;
  message?: string;
}> {
  return d1Json(`/api/orders/${encodeURIComponent(id)}/pricing`, {
    method: 'POST',
    body: JSON.stringify({
      expected_revision: expectedRevision,
      operation_id: operationId || crypto.randomUUID(),
      ...payload,
    }),
  });
}

export async function createD1ReshipOrder(
  parentOrderId: string,
  payload: D1ReshipPayload,
  operationId?: string,
): Promise<{ success: true; id: string; order_number: string; revision: number; reused?: boolean; message?: string }> {
  return d1Json(`/api/orders/${encodeURIComponent(parentOrderId)}/reship`, {
    method: 'POST',
    body: JSON.stringify({
      operation_id: operationId || crypto.randomUUID(),
      ...payload,
    }),
  });
}

export async function archiveD1Orders(
  orders: Array<{ id: string; expected_revision: number }>,
  reason = '週期結案封存',
  operationId?: string,
): Promise<D1ArchiveBatchResult> {
  return d1Json<D1ArchiveBatchResult>('/api/orders/archive', {
    method: 'POST',
    body: JSON.stringify({
      operation_id: operationId || crypto.randomUUID(),
      orders,
      reason,
    }),
  });
}

export async function unarchiveD1Order(
  id: string,
  expectedRevision: number,
  reason = '解除封存',
  operationId?: string,
): Promise<{ success: true; id: string; revision: number; message?: string }> {
  return d1Json(`/api/orders/${encodeURIComponent(id)}/unarchive`, {
    method: 'POST',
    body: JSON.stringify({
      expected_revision: expectedRevision,
      operation_id: operationId || crypto.randomUUID(),
      reason,
    }),
  });
}

export async function fetchD1CustomerDetail(
  id: string,
  query: { page_size?: number; cursor?: string } = {},
): Promise<D1CustomerDetailData> {
  const params = new URLSearchParams();
  if (query.page_size) params.set('page_size', String(query.page_size));
  if (query.cursor) params.set('cursor', query.cursor);
  const qs = params.toString();
  return d1Json<D1CustomerDetailData>(`/api/customers/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`);
}

export async function updateD1Customer(
  id: string,
  payload: D1CustomerUpdatePayload,
): Promise<{ success: true; customer: D1CustomerDetailData['customer']; message?: string }> {
  return d1Json(`/api/customers/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function fetchSheetsMirrorStatus(): Promise<SheetsMirrorStatusEnvelope> {
  const res = await adminFetch('/api/sheets-mirror/status', { method: 'GET' });
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    // Non-JSON response.
  }
  if (res.status === 503 && body.code === 'D1_ORDERS_NOT_ENABLED') {
    return { d1Enabled: false, mirrorEnabled: false, data: null };
  }
  if (!res.ok || body.success === false) {
    throw new D1ApiError(
      typeof body.message === 'string' && body.message ? body.message : `鏡像狀態讀取失敗（HTTP ${res.status}）`,
      res.status,
      typeof body.code === 'string' ? body.code : undefined,
      body,
    );
  }
  return {
    d1Enabled: true,
    mirrorEnabled: Boolean(body.enabled),
    data: (body.data as SheetsMirrorStatusData) ?? null,
  };
}

export async function triggerSheetsMirrorSync(): Promise<{
  success: true;
  message?: string;
  data?: Record<string, unknown>;
}> {
  return d1Json('/api/sheets-mirror/sync', { method: 'POST' });
}

export function isD1Order(order: Order | null | undefined): boolean {
  return Boolean(order && (order.isD1 || typeof order.revision === 'number' || Boolean(order.lifecycle_state)));
}
