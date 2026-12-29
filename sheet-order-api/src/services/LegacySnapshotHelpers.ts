import { cents, pricedItems, type InventoryProof } from './OrderContract';

export const BLANK_NAME_FALLBACK = '（未填姓名）';
export const BLANK_PHONE_FALLBACK = '（未填電話）';
export const BLANK_TIME_SENTINEL = '1970-01-01T00:00:00.000Z';
export const MAX_SAMPLE_ROWS = 50;

export const STATUS_MAP: Record<string, '訂單確認中' | '已抄單' | '已出貨' | '取消訂單'> = {
  訂單確認中: '訂單確認中',
  已抄單: '已抄單',
  已出貨: '已出貨',
  取消訂單: '取消訂單',
  已取消: '取消訂單',
  待處理: '訂單確認中',
  '': '訂單確認中',
};

export interface LegacyJournalEntry {
  id: string;
  phase?: string;
  reconciliation_resolution?: string;
  created_at?: string;
  data?: {
    totalAmount?: number | string;
    shipping?: number | string;
    products?: Record<string, number>;
    preferredDate?: string;
    deliveryMethod?: string;
    deliveryTime?: string;
    paymentMethod?: string;
    notes?: string;
  };
  formatted?: {
    timestamp?: string;
    total_amount?: number | string;
    order_items?: string;
    status?: string;
    payment_status?: string;
    delivery_method?: string;
    address?: string;
    preferred_date?: string;
    preferred_time?: string;
    notes?: string;
  };
  products_snapshot?: Array<{ id: string; name: string; price: number }>;
}

export interface LegacySnapshotInput {
  snapshot_id: string;
  orders_rows: ReadonlyArray<ReadonlyArray<unknown>>;
  customers_rows: ReadonlyArray<ReadonlyArray<unknown>>;
  journals_by_uuid?: Record<string, LegacyJournalEntry>;
}

export interface LegacyImportOptions {
  dryRun?: boolean;
  importedAt?: string;
  actor?: string;
}

export interface LegacyImportReport {
  snapshot_id: string;
  dry_run: boolean;
  blocked: boolean;
  pii_redacted: true;
  orders_sheet: {
    imported: number;
    skipped_already_imported: number;
    skipped_blank_or_deleted: number;
    exact_amount: number;
    total_only_amount: number;
    legacy_unparsed_items: number;
  };
  customers_sheet: {
    imported_legacy_orders: number;
    skipped_overlaps_orders: number;
    skipped_already_imported: number;
    skipped_blank: number;
    contact_only_customers: number;
    journal_restored: number;
    status_unknown: number;
    blank_time_sentinel: number;
    blank_items_no_lines: number;
  };
  customers_upserted: number;
  unlinked_invalid_phone_orders: number;
  quarantined_orders: Array<{ sheet: 'orders' | 'customers'; row: number; reason: string }>;
  suspected_duplicates: Array<{ customer_row: number; order_rows: number[] }>;
  active_item_quantities_by_product: Record<string, number>;
}

export interface ParsedItem {
  product_id: string | null;
  product_name: string;
  unit_price_cents: number | null;
  quantity: number;
  allocated_quantity: number;
}

export interface PreparedOrder {
  id: string;
  order_number: string;
  legacy_order_number: string;
  order_type: 'normal' | 'legacy_import';
  source: string;
  inventory_authority: 'd1_items' | 'none';
  lifecycle_state: 'active' | 'archived';
  archived_at: string | null;
  archived_by: string | null;
  status: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單' | 'legacy_status_unknown';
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
  legacy_unparsed: 0 | 1;
  has_shipped: 0 | 1;
  stock_restored: 0 | 1;
  legacy_import_key: string;
  legacy_raw_json: string | null;
  created_at_precision: 'ms' | 'second' | 'date_only' | 'unknown';
  created_at: string;
  items: ParsedItem[];
}

export interface CustomerUpsert {
  normalized_phone: string;
  display_phone: string;
  latest_name: string;
  contact_method: string;
  social_account: string;
  observed_at: string | null;
}

export function truncate(value: string, max: number): { value: string; truncated: boolean } {
  const chars = Array.from(value);
  return chars.length <= max ? { value, truncated: false } : { value: chars.slice(0, max).join(''), truncated: true };
}

export function parseIsoDate(raw: string): string | null {
  const m = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:\b|T|\s|$)/);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseTimestamp(raw: string): { iso: string; precision: 'ms' | 'second' | 'date_only' | 'unknown'; valid: boolean } {
  const text = raw.trim();
  if (!text) return { iso: BLANK_TIME_SENTINEL, precision: 'unknown', valid: false };
  const isoMs = text.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,3}))?(?:Z|[+-]\d{2}:?\d{2})$/);
  if (isoMs) {
    const ms = Date.parse(text);
    if (Number.isFinite(ms)) return { iso: new Date(ms).toISOString(), precision: isoMs[1] ? 'ms' : 'second', valid: true };
  }
  const taipei = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (taipei) {
    const datePart = parseIsoDate(`${taipei[1]}-${taipei[2]}-${taipei[3]}`);
    if (datePart) {
      const hh = String(Number(taipei[4])).padStart(2, '0'), mm = taipei[5], ss = taipei[6] ?? '00';
      const ms = Date.parse(`${datePart}T${hh}:${mm}:${ss}+08:00`);
      if (Number.isFinite(ms)) return { iso: new Date(ms).toISOString(), precision: 'second', valid: true };
    }
  }
  const dateOnly = parseIsoDate(text);
  if (dateOnly) return { iso: `${dateOnly}T00:00:00.000Z`, precision: 'date_only', valid: true };
  return { iso: BLANK_TIME_SENTINEL, precision: 'unknown', valid: false };
}

export function parseAmountCents(raw: string): number | null {
  const clean = raw.trim().replace(/[,$元\s]|NT\$|nt\$/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(clean)) return null;
  const [dollars, frac = ''] = clean.split('.');
  return Number(dollars) * 100 + Number(frac.padEnd(2, '0'));
}

export function parseLooseItems(raw: string): { items: Array<{ product: string; quantity: number }>; ok: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) return { items: [], ok: true };
  const parts = trimmed.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  const parsed: Array<{ product: string; quantity: number }> = [];
  for (const part of parts) {
    const m = part.match(/^(.+?)\s*[xX×]\s*([1-9][0-9]{0,5})$/);
    if (!m) return { items: [], ok: false };
    parsed.push({ product: m[1]!.trim(), quantity: Number(m[2]) });
  }
  return { items: parsed, ok: parsed.length > 0 };
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function deterministicUuid(seed: string): Promise<string> {
  const h = await sha256Hex(seed);
  const variant = ((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(18, 20)}-${h.slice(20, 32)}`;
}

export async function canonicalItemsHash(items: Array<{ product: string; quantity: number }>): Promise<string | null> {
  if (!items.length) return null;
  const sorted = [...items].sort((a, b) => a.product.localeCompare(b.product) || a.quantity - b.quantity);
  return sha256Hex(JSON.stringify(sorted.map((x) => [x.product, x.quantity])));
}

export function buildCustomerHeaderMap(header: ReadonlyArray<unknown>): Record<string, number> {
  const map: Record<string, number> = {};
  header.forEach((raw, idx) => {
    const title = String(raw ?? '').trim();
    if (title === '姓名') map.name = idx;
    else if (title === '電話') map.phone = idx;
    else if (title === '取貨方式') map.deliveryMethod = idx;
    else if (title === '地址') map.address = idx;
    else if (title === '透過什麼聯繫賣家') map.contactMethod = idx;
    else if (title === '社交軟體名字') map.socialAccount = idx;
    else if (title === '訂單時間') map.orderTime = idx;
    else if (title === '購買項目') map.items = idx;
    else if (['訂單UUID', 'UUID', 'order_id'].includes(title)) map.orderUuid = idx;
  });
  return map;
}

export function extractStoreCode(deliveryMethod: string, address: string): string {
  if (deliveryMethod !== '7-11門市') return '';
  const m = address.trim().match(/(\d{6})$/);
  return m ? m[1]! : '';
}

export function itemsFromProof(proof: InventoryProof, useAllocated: boolean): ParsedItem[] {
  return pricedItems(proof).map((item) => ({
    product_id: item.product_id,
    product_name: item.product,
    unit_price_cents: cents(item.unit_price),
    quantity: item.quantity,
    allocated_quantity: useAllocated ? Math.min(item.quantity, Math.max(0, Number(proof.allocations[item.product_id] ?? 0))) : 0,
  }));
}

export function proofFromReservation(row: { quantities: string; snapshot: string }): InventoryProof | null {
  try {
    const snapshot = JSON.parse(row.snapshot) as { products?: Array<{ id: string; name: string; price: number }> };
    const quantities = JSON.parse(row.quantities) as Record<string, number>;
    const prices: InventoryProof['prices'] = {};
    for (const p of snapshot.products ?? []) prices[p.id] = { name: p.name, price: p.price };
    return { prices, quantities, allocations: { ...quantities }, historical: false, restored: false, shipping: 0 };
  } catch {
    return null;
  }
}

export async function persistLegacyImport(
  db: D1Database,
  customers: CustomerUpsert[],
  orders: PreparedOrder[],
  snapshotId: string,
  actor: string,
  importedAt: string,
): Promise<void> {
  for (let i = 0; i < customers.length; i += 25) {
    const chunk = customers.slice(i, i + 25);
    const stmts: D1PreparedStatement[] = [];
    for (const c of chunk) {
      const custId = await deterministicUuid(`customer:${c.normalized_phone}`);
      const tsVal = c.observed_at ?? importedAt;
      stmts.push(
        db.prepare(
          `INSERT INTO customers(id,normalized_phone,display_phone,latest_name,contact_method,social_account,created_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?)
           ON CONFLICT(normalized_phone) DO UPDATE SET
             display_phone=CASE WHEN excluded.updated_at>=customers.updated_at AND excluded.display_phone!=? THEN excluded.display_phone ELSE customers.display_phone END,
             latest_name=CASE WHEN excluded.updated_at>=customers.updated_at AND excluded.latest_name!=? THEN excluded.latest_name ELSE customers.latest_name END,
             contact_method=CASE WHEN excluded.contact_method!='' AND excluded.updated_at>=customers.updated_at THEN excluded.contact_method ELSE customers.contact_method END,
             social_account=CASE WHEN excluded.social_account!='' AND excluded.updated_at>=customers.updated_at THEN excluded.social_account ELSE customers.social_account END,
             updated_at=CASE WHEN excluded.updated_at>customers.updated_at THEN excluded.updated_at ELSE customers.updated_at END`,
        ).bind(custId, c.normalized_phone, c.display_phone, c.latest_name, c.contact_method, c.social_account, tsVal, tsVal, BLANK_PHONE_FALLBACK, BLANK_NAME_FALLBACK),
      );
    }
    if (stmts.length) await db.batch(stmts);
  }

  for (let i = 0; i < orders.length; i += 10) {
    const chunk = orders.slice(i, i + 10);
    const stmts: D1PreparedStatement[] = [];
    for (const o of chunk) {
      const evId = await deterministicUuid(`event:legacy_imported:${o.legacy_import_key}`);
      stmts.push(
        db.prepare(
          `INSERT INTO orders(
             id,order_number,legacy_order_number,customer_id,order_type,source,inventory_authority,
             lifecycle_state,archived_at,archived_by,status,payment_method,payment_status,
             amount_state,subtotal_cents,shipping_cents,adjustment_cents,total_cents,
             due_date,legacy_due_date_raw,delivery_method,delivery_address,delivery_time,
             store_id,store_name,store_address,customer_name,customer_phone,normalized_phone,
             contact_method,social_account,customer_note,admin_note,items_summary,
             legacy_unparsed,has_shipped,stock_restored,legacy_import_key,legacy_raw_json,
             created_at_precision,created_at,updated_at
           ) VALUES(
             ?,?,?,(SELECT id FROM customers WHERE normalized_phone=?),?,?,?,
             ?,?,?,?,?,?,
             ?,?,?,?,?,
             ?,?,?,?,?,
             ?,?,?,?,?,?,
             ?,?,?,?,?,
             ?,?,?,?,?,
             ?,?,?
           )`,
        ).bind(
          o.id, o.order_number, o.legacy_order_number, o.normalized_phone, o.order_type, o.source, o.inventory_authority,
          o.lifecycle_state, o.archived_at, o.archived_by, o.status, o.payment_method, o.payment_status,
          o.amount_state, o.subtotal_cents, o.shipping_cents, o.adjustment_cents, o.total_cents,
          o.due_date, o.legacy_due_date_raw, o.delivery_method, o.delivery_address, o.delivery_time,
          o.store_id, o.store_name, o.store_address, o.customer_name, o.customer_phone, o.normalized_phone,
          o.contact_method, o.social_account, o.customer_note, o.admin_note, o.items_summary,
          o.legacy_unparsed, o.has_shipped, o.stock_restored, o.legacy_import_key, o.legacy_raw_json,
          o.created_at_precision, o.created_at, importedAt,
        ),
      );
      if (o.items.length > 0) {
        const itemsJson = JSON.stringify(o.items.map((it, sortOrder) => ({ ...it, sort_order: sortOrder })));
        stmts.push(
          db.prepare(
            `INSERT INTO order_items(order_id,product_id,product_name,unit_price_cents,quantity,allocated_quantity,sort_order)
             SELECT ?1,json_extract(j.value,'$.product_id'),json_extract(j.value,'$.product_name'),
                    json_extract(j.value,'$.unit_price_cents'),json_extract(j.value,'$.quantity'),
                    json_extract(j.value,'$.allocated_quantity'),json_extract(j.value,'$.sort_order')
             FROM json_each(?2) j`,
          ).bind(o.id, itemsJson),
        );
      }
      stmts.push(
        db.prepare(
          `INSERT INTO order_events(id,order_id,operation_id,event_type,actor,reason,changes_json,created_at)
           VALUES(?,?,NULL,'legacy_imported',?,?,?,?)`,
        ).bind(evId, o.id, actor, snapshotId, JSON.stringify({ order_type: o.order_type, amount_state: o.amount_state }), importedAt),
      );
    }
    if (stmts.length) await db.batch(stmts);
  }
}
