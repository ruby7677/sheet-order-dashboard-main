import { z } from 'zod';
import { formatTaipeiTimestamp, formatTwdFromCents } from './EmergencySheetExport';

export type CatalogOrderErrorStatus = 400 | 403 | 404 | 409 | 503;

export class CatalogOrderError extends Error {
  constructor(
    public status: CatalogOrderErrorStatus,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'CatalogOrderError';
  }
}

export const ALLOWED_MANUAL_ACTORS = ['ruby7677@gmail.com', 'wade7616@gmail.com'] as const;
export const DEFAULT_ARCHIVE_WINDOW_DAYS = 90;

const CONTROL_CHARS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const UUID_V4_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const LINE_USER_ID_RE = /^U[0-9a-f]{32}$/;

const safeText = (max: number, required = false) =>
  z.string()
    .max(max)
    .refine((v) => !CONTROL_CHARS.test(v), '不可包含控制字元')
    .refine((v) => !required || v.trim().length > 0, '欄位不可為空');

export const createOrderSchema = z.object({
  id: z.string().regex(UUID_V4_RE, '訂單識別碼須為小寫 UUID v4'),
  fingerprint: z.string().regex(SHA256_HEX_RE, '請求指紋須為 64 碼小寫十六進位'),
  source: z.enum(['web', 'liff', 'manual']),
  catalog_revision: z.number().int().min(1),
  products: z.record(z.string().min(1).max(64), z.number().int().min(0).max(100))
    .refine((obj) => Object.keys(obj).length <= 50, '商品項目數不可超過 50 項'),
  preferred_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '到貨日期格式須為 YYYY-MM-DD'),
  preferred_time: safeText(30).default(''),
  delivery_method: z.enum(['宅配到府', '7-11門市', '來店自取', '門市取貨']),
  delivery_address: safeText(400).default(''),
  store_id: safeText(30).default(''),
  store_name: safeText(100).default(''),
  store_address: safeText(250).default(''),
  customer_name: safeText(100, true),
  phone: safeText(30, true),
  contact_method: safeText(50).default(''),
  social_account: safeText(100).default(''),
  line_user_id: z.string().regex(LINE_USER_ID_RE).nullable().optional(),
  payment_method: safeText(50, true),
  payment_status: safeText(32).default(''),
  customer_note: safeText(2000).default(''),
  admin_note: safeText(4000).default(''),
  shipping_cents: z.number().int().min(0).max(1_000_000),
  total_cents: z.number().int().min(0).max(100_000_000),
  manual_actor: safeText(120).optional(),
}).strict();

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const lookupOrderSchema = z.object({
  order_id: z.string().trim().toLowerCase().regex(UUID_V4_RE, '訂單識別碼格式錯誤'),
  phone: safeText(30, true),
  archive_window_days: z.number().int().min(1).max(365).default(DEFAULT_ARCHIVE_WINDOW_DAYS),
}).strict();

export type LookupOrderInput = z.infer<typeof lookupOrderSchema>;

export const progressLookupSchema = z.object({
  name: safeText(100, true),
  phone: safeText(30, true),
  archive_window_days: z.number().int().min(1).max(365).default(DEFAULT_ARCHIVE_WINDOW_DAYS),
}).strict();

export type ProgressLookupInput = z.infer<typeof progressLookupSchema>;

export const statusBatchSchema = z.object({
  ids: z.array(z.string().trim().toLowerCase().regex(UUID_V4_RE)).min(1).max(100),
}).strict();

export type StatusBatchInput = z.infer<typeof statusBatchSchema>;

export const smsContextSchema = z.object({
  id: z.string().trim().toLowerCase().regex(UUID_V4_RE),
}).strict();

export type SmsContextInput = z.infer<typeof smsContextSchema>;

export interface CreateOrderResult {
  reused: boolean;
  order_id: string;
  order_number: string;
  revision: number;
  status: string;
  lifecycle_state: 'active' | 'archived';
  total_cents: number;
  created_at: string;
}

export interface LookupOrderResult {
  order_id: string;
  order_number: string;
  order_type: string;
  lifecycle_state: 'active' | 'archived';
  訂單時間: string;
  訂購商品: string;
  總金額: string;
  配送方式: string;
  到貨日期: string;
  配送時段: string;
  付款方式: string;
  訂單狀態: string;
  款項狀態: string;
}

export interface StatusBatchItem {
  id: string;
  exists: boolean;
  order_number: string | null;
  status: string | null;
  lifecycle_state: 'active' | 'archived' | null;
  updated_at: string | null;
}

export interface SmsContextResult {
  id: string;
  order_number: string;
  order_type: string;
  lifecycle_state: 'active' | 'archived';
  status: string;
  payment_status: string;
  timestamp: string;
  customer_name: string;
  phone: string;
  delivery_method: string;
  address: string;
  preferred_date: string;
  preferred_time: string;
  notes: string;
  order_items: string;
  total_amount: string;
  total_cents: number | null;
  contact_method: string;
  social_account: string;
  payment_method: string;
  archived_at: string;
}

export function taipeiDayParts(now = new Date()): { date: string; dayKey: string } {
  const taipei = new Date(now.getTime() + 8 * 3600 * 1000);
  const yyyy = String(taipei.getUTCFullYear()).padStart(4, '0');
  const mm = String(taipei.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(taipei.getUTCDate()).padStart(2, '0');
  return { date: `${yyyy}-${mm}-${dd}`, dayKey: `${yyyy.slice(-2)}${mm}${dd}` };
}

export function cleanDisplayPhone(raw: string): string {
  return raw.trim().replace(/^'+/, '').slice(0, 30);
}

export function ensureStoreIdAddress(deliveryMethod: string, address: string, storeId: string): string {
  const trimmedAddr = address.trim();
  const trimmedStoreId = storeId.trim();
  if (deliveryMethod === '7-11門市' && /^\d{6}$/.test(trimmedStoreId) && !trimmedAddr.endsWith(trimmedStoreId)) {
    const joined = trimmedAddr ? `${trimmedAddr} ${trimmedStoreId}` : trimmedStoreId;
    return joined.slice(0, 400);
  }
  return trimmedAddr;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i]! ^ bb[i]!;
  return diff === 0;
}

export function parseOrThrow<S extends z.ZodTypeAny>(schema: S, raw: unknown, code = 'ORDER_INPUT_INVALID'): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new CatalogOrderError(400, code, first?.message || '請求欄位格式錯誤');
  }
  return parsed.data;
}

export { formatTaipeiTimestamp, formatTwdFromCents };
