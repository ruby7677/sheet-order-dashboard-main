import { validDate, type CatalogPayload, type CatalogSnapshot } from './CatalogService';
import { PhoneIdentityError, normalizePhoneIdentity } from './PhoneIdentity';
import {
  ALLOWED_MANUAL_ACTORS,
  CatalogOrderError,
  cleanDisplayPhone,
  constantTimeEqual,
  createOrderSchema,
  ensureStoreIdAddress,
  parseOrThrow,
  taipeiDayParts,
  type CreateOrderResult,
  type LookupOrderResult,
  type SmsContextResult,
  type StatusBatchItem,
} from './CatalogOrderSchemas';
import { lookupOrderInDb, lookupProgressInDb, smsContextInDb, statusBatchInDb } from './CatalogOrderQueries';

interface ExistingOrderRow {
  id: string;
  order_number: string;
  request_fingerprint: string | null;
  revision: number;
  status: string;
  lifecycle_state: 'active' | 'archived';
  total_cents: number | null;
  created_at: string;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export class CatalogOrderService {
  constructor(private db: D1Database) {
    if (!db) throw new CatalogOrderError(503, 'ORDER_DB_UNAVAILABLE', '訂單資料庫服務尚未配置');
  }

  private async findExistingOrder(id: string): Promise<ExistingOrderRow | null> {
    try {
      return await this.db.prepare(
        'SELECT id, order_number, request_fingerprint, revision, status, lifecycle_state, total_cents, created_at FROM orders WHERE id = ?',
      ).bind(id).first<ExistingOrderRow>();
    } catch {
      throw new CatalogOrderError(503, 'ORDER_SERVICE_TEMPORARILY_UNAVAILABLE', '訂單服務暫時無法使用，請稍後再試');
    }
  }

  private async readCatalogSnapshot(): Promise<CatalogSnapshot> {
    let row: { revision: number; payload: string; write_ready: number } | null;
    try {
      row = await this.db.prepare('SELECT revision, payload, write_ready FROM catalog_state WHERE id = 1')
        .first<{ revision: number; payload: string; write_ready: number }>();
    } catch {
      throw new CatalogOrderError(503, 'ORDER_SERVICE_TEMPORARILY_UNAVAILABLE', '目錄資料庫暫時無法讀取');
    }
    if (!row) throw new CatalogOrderError(503, 'SERVICE_NOT_READY', '設定資料尚未匯入');
    return { ...(JSON.parse(row.payload) as CatalogPayload), revision: row.revision, read_only: row.write_ready !== 1 };
  }

  /**
   * Spec §5.1 / §6.1 / N6 / N10:
   * 1. Check orders(id) FIRST for idempotency before checking catalog revision or write_ready.
   * 2. Validate catalog revision, stock, pricing, shipping, and delivery date.
   * 3. Atomically deduct stock, upsert customer, allocate daily order number, insert order/items/mutation/event,
   *    and bump sheet_sync_state.desired_version in one D1 batch.
   * 4. On batch failure: re-query orders(id) first; only explicit business rejections return
   *    409 ORDER_REJECTED_NOT_COMMITTED; transient/write_ready errors always return 503.
   */
  async createOrder(rawInput: unknown, now = new Date()): Promise<CreateOrderResult> {
    const input = parseOrThrow(createOrderSchema, rawInput, 'ORDER_INPUT_INVALID');

    let normalizedPhone: string;
    try {
      normalizedPhone = normalizePhoneIdentity(input.phone);
    } catch (error) {
      const msg = error instanceof PhoneIdentityError ? error.message : '電話格式不正確';
      throw new CatalogOrderError(400, 'INVALID_PHONE_IDENTITY', msg);
    }

    const isManual = input.source === 'manual' || input.manual_actor !== undefined;
    if (isManual) {
      if (!input.manual_actor || !(ALLOWED_MANUAL_ACTORS as readonly string[]).includes(input.manual_actor)) {
        throw new CatalogOrderError(403, 'UNAUTHORIZED_MANUAL_ACTOR', '管理員入單來源不正確');
      }
    }

    // Step 1: Idempotency check BEFORE checking catalog_state.revision or write_ready.
    const existing = await this.findExistingOrder(input.id);
    if (existing) {
      if (existing.request_fingerprint && constantTimeEqual(existing.request_fingerprint, input.fingerprint)) {
        return {
          reused: true,
          order_id: existing.id,
          order_number: existing.order_number,
          revision: existing.revision,
          status: existing.status,
          lifecycle_state: existing.lifecycle_state,
          total_cents: existing.total_cents ?? 0,
          created_at: existing.created_at,
        };
      }
      throw new CatalogOrderError(409, 'ORDER_ID_CONFLICT', '訂單識別碼已存在且內容不符');
    }

    const checkOrReject = async (message: string): Promise<CreateOrderResult> => {
      // P2-9: re-query orders(id) before emitting ORDER_REJECTED_NOT_COMMITTED so a concurrent commit is returned as reused instead of falsely marked restartable.
      const raced = await this.findExistingOrder(input.id);
      if (raced) {
        if (raced.request_fingerprint && constantTimeEqual(raced.request_fingerprint, input.fingerprint)) {
          return {
            reused: true,
            order_id: raced.id,
            order_number: raced.order_number,
            revision: raced.revision,
            status: raced.status,
            lifecycle_state: raced.lifecycle_state,
            total_cents: raced.total_cents ?? 0,
            created_at: raced.created_at,
          };
        }
        throw new CatalogOrderError(409, 'ORDER_ID_CONFLICT', '訂單識別碼已存在且內容不符');
      }
      throw new CatalogOrderError(409, 'ORDER_REJECTED_NOT_COMMITTED', message);
    };

    // Step 2: Read catalog state and enforce write_ready (503, never ORDER_REJECTED_NOT_COMMITTED).
    const snapshot = await this.readCatalogSnapshot();
    if (snapshot.read_only) {
      throw new CatalogOrderError(503, 'SERVICE_NOT_WRITE_READY', '系統目前暫停寫入，請稍後再試');
    }
    if (snapshot.revision !== input.catalog_revision) {
      return checkOrReject('商品或日期已更新，請重新確認訂單');
    }

    const selectedItems: Array<{
      product_id: string;
      product_name: string;
      unit_price_cents: number;
      quantity: number;
      allocated_quantity: number;
      sort_order: number;
    }> = [];
    let subtotalCents = 0;
    let totalCount = 0;

    for (const [productId, qty] of Object.entries(input.products)) {
      if (FORBIDDEN_KEYS.has(productId)) throw new CatalogOrderError(400, 'ORDER_INPUT_INVALID', '無效的商品識別碼');
      if (!qty) continue;
      const product = snapshot.products.find((p) => p.id === productId);
      if (!product || !product.is_active || product.stock_status === 'sold_out' || product.stock_quantity < qty) {
        return checkOrReject('商品已停售或庫存不足');
      }
      const unitPriceCents = Math.round(product.price * 100);
      subtotalCents += unitPriceCents * qty;
      totalCount += qty;
      selectedItems.push({
        product_id: product.id,
        product_name: product.name,
        unit_price_cents: unitPriceCents,
        quantity: qty,
        allocated_quantity: qty,
        sort_order: selectedItems.length,
      });
    }
    if (selectedItems.length < 1 || selectedItems.length > 50 || totalCount < 1 || totalCount > 500) {
      throw new CatalogOrderError(400, 'ORDER_INPUT_INVALID', '請選擇有效商品數量');
    }

    const selfPickup = isManual && (input.delivery_method === '來店自取' || input.delivery_method === '門市取貨');
    const expectedShippingCents = selfPickup || subtotalCents >= 35000 ? 0 : 10000;
    const expectedTotalCents = subtotalCents + expectedShippingCents;
    if (input.shipping_cents !== expectedShippingCents || input.total_cents !== expectedTotalCents) {
      throw new CatalogOrderError(409, 'ORDER_REJECTED_NOT_COMMITTED', '商品價格或運費已更新');
    }

    const { date: taipeiToday, dayKey } = taipeiDayParts(now);
    const period = snapshot.delivery.delivery_period;
    const deliveryRule = selfPickup
      ? { advance_days: 0, exclude_sunday: false }
      : input.delivery_method === '宅配到府'
        ? snapshot.delivery.delivery_rules.home_delivery
        : input.delivery_method === '7-11門市'
          ? snapshot.delivery.delivery_rules.store_pickup
          : null;

    if (
      !deliveryRule
      || !validDate(input.preferred_date)
      || input.preferred_date < taipeiToday
      || input.preferred_date < period.start_date
      || input.preferred_date > period.end_date
      || Date.parse(input.preferred_date) < Date.parse(taipeiToday) + deliveryRule.advance_days * 86400000
      || (deliveryRule.exclude_sunday && new Date(input.preferred_date).getUTCDay() === 0)
    ) {
      throw new CatalogOrderError(409, 'ORDER_REJECTED_NOT_COMMITTED', '到貨日期已更新或不可選');
    }

    const nextProducts = snapshot.products.map((p) => ({
      ...p,
      stock_quantity: p.stock_quantity - Number(input.products[p.id] || 0),
    }));
    const nextCatalogJson = JSON.stringify({ products: nextProducts, delivery: snapshot.delivery });
    if (new TextEncoder().encode(nextCatalogJson).byteLength > 262144) {
      throw new CatalogOrderError(503, 'CATALOG_PAYLOAD_TOO_LARGE', '目錄資料超過上限');
    }

    const nowIso = now.toISOString();
    const actor = input.manual_actor ?? input.source;
    const displayPhone = cleanDisplayPhone(input.phone);
    const trimmedName = input.customer_name.trim();
    const deliveryAddress = ensureStoreIdAddress(input.delivery_method, input.delivery_address, input.store_id);
    const itemsSummary = selectedItems.map((item) => `${item.product_name} x ${item.quantity}`).join(', ');
    const quantitiesObj: Record<string, number> = {};
    for (const item of selectedItems) quantitiesObj[item.product_id] = item.quantity;

    // Step 3: Single atomic D1 batch.
    try {
      const batchRes = await this.db.batch<Record<string, unknown>>([
        this.db.prepare(
          `INSERT INTO catalog_mutations(id, expected_revision, payload, kind, actor, details, created_at, guard)
           SELECT ?, ?, ?, 'order_create_stock', ?, ?, ?,
             CASE WHEN (SELECT revision FROM catalog_state WHERE id=1)=?
                   AND (SELECT write_ready FROM catalog_state WHERE id=1)=1
                  THEN 1 ELSE NULL END`,
        ).bind(crypto.randomUUID(), snapshot.revision, nextCatalogJson, actor, JSON.stringify({ id: input.id, quantities: quantitiesObj }), nowIso, snapshot.revision),
        this.db.prepare('UPDATE catalog_state SET payload = ?, revision = revision + 1, updated_at = ? WHERE id = 1')
          .bind(nextCatalogJson, nowIso),
        this.db.prepare(
          `INSERT INTO customers(
             id, revision, normalized_phone, display_phone, latest_name,
             contact_method, social_account, line_user_id, tags, internal_note, created_at, updated_at
           ) VALUES(?, 1, ?, ?, ?, ?, ?, ?, '[]', '', ?, ?)
           ON CONFLICT(normalized_phone) DO UPDATE SET
             revision = customers.revision + 1,
             display_phone = excluded.display_phone,
             latest_name = excluded.latest_name,
             contact_method = CASE WHEN excluded.contact_method != '' THEN excluded.contact_method ELSE customers.contact_method END,
             social_account = CASE WHEN excluded.social_account != '' THEN excluded.social_account ELSE customers.social_account END,
             line_user_id = CASE WHEN excluded.line_user_id IS NOT NULL THEN excluded.line_user_id ELSE customers.line_user_id END,
             updated_at = excluded.updated_at`,
        ).bind(
          crypto.randomUUID(), normalizedPhone, displayPhone, trimmedName,
          input.contact_method.trim(), input.social_account.trim(), input.line_user_id ?? null,
          nowIso, nowIso,
        ),
        this.db.prepare(
          `INSERT INTO order_number_sequences(day_key, last_seq, updated_at)
           VALUES(?, 1, ?)
           ON CONFLICT(day_key) DO UPDATE SET last_seq = last_seq + 1, updated_at = excluded.updated_at`,
        ).bind(dayKey, nowIso),
        this.db.prepare(
          `INSERT INTO orders(
             id, order_number, legacy_order_number, revision, customer_id, parent_order_id,
             order_type, source, inventory_authority, lifecycle_state, archived_at, archived_by,
             status, payment_method, payment_status, amount_state,
             subtotal_cents, shipping_cents, adjustment_cents, total_cents,
             due_date, legacy_due_date_raw, delivery_method, delivery_address, delivery_time,
             store_id, store_name, store_address,
             customer_name, customer_phone, normalized_phone, contact_method, social_account,
             customer_note, admin_note, items_summary,
             legacy_unparsed, has_shipped, stock_restored,
             request_fingerprint, legacy_import_key, legacy_raw_json,
             created_at_precision, created_at, updated_at
           )
           SELECT
             ?,
             'ORD-' || ? || '-' || printf('%04d', (SELECT last_seq FROM order_number_sequences WHERE day_key = ?)),
             '', 1,
             (SELECT id FROM customers WHERE normalized_phone = ?),
             NULL,
             'normal', ?, 'd1_items', 'active', NULL, NULL,
             '訂單確認中', ?, ?, 'exact',
             ?, ?, 0, ?,
             ?, '', ?, ?, ?,
             ?, ?, ?,
             ?, ?, ?, ?, ?,
             ?, ?, ?,
             0, 0, 0,
             ?, NULL, NULL,
             'ms', ?, ?
           RETURNING order_number`,
        ).bind(
          input.id, dayKey, dayKey, normalizedPhone,
          input.source, input.payment_method.trim(), input.payment_status.trim(),
          subtotalCents, expectedShippingCents, expectedTotalCents,
          input.preferred_date, input.delivery_method, deliveryAddress, input.preferred_time.trim(),
          input.store_id.trim(), input.store_name.trim(), input.store_address.trim(),
          trimmedName, displayPhone, normalizedPhone, input.contact_method.trim(), input.social_account.trim(),
          input.customer_note.trim(), input.admin_note.trim(), itemsSummary,
          input.fingerprint, nowIso, nowIso,
        ),
        this.db.prepare(
          `INSERT INTO order_items(order_id, product_id, product_name, unit_price_cents, quantity, allocated_quantity, sort_order)
           SELECT
             ?,
             json_extract(value, '$.product_id'),
             json_extract(value, '$.product_name'),
             json_extract(value, '$.unit_price_cents'),
             json_extract(value, '$.quantity'),
             json_extract(value, '$.allocated_quantity'),
             json_extract(value, '$.sort_order')
           FROM json_each(?)`,
        ).bind(input.id, JSON.stringify(selectedItems)),
        this.db.prepare(
          `INSERT INTO order_mutations(operation_id, order_id, kind, expected_revision, request_fingerprint, actor, result_json, created_at, guard)
           SELECT ?, id, 'create', NULL, ?, ?,
             json_object('order_id', id, 'order_number', order_number, 'revision', revision, 'total_cents', total_cents),
             ?, 1
           FROM orders WHERE id = ?`,
        ).bind(input.id, input.fingerprint, actor, nowIso, input.id),
        this.db.prepare(
          `INSERT INTO order_events(id, order_id, operation_id, event_type, actor, reason, changes_json, created_at)
           VALUES(?, ?, ?, 'created', ?, '', ?, ?)`,
        ).bind(
          crypto.randomUUID(), input.id, input.id, actor,
          JSON.stringify({
            source: input.source, item_count: selectedItems.length, total_cents: expectedTotalCents,
            due_date: input.preferred_date, delivery_method: input.delivery_method, payment_method: input.payment_method,
          }),
          nowIso,
        ),
        this.db.prepare(
          `INSERT INTO sheet_sync_state(id, desired_version) VALUES(1, 1)
           ON CONFLICT(id) DO UPDATE SET desired_version = desired_version + 1`,
        ),
      ]);

      const returnedOrderNumber = String(batchRes[4]?.results?.[0]?.order_number ?? '');
      const orderNumber = returnedOrderNumber || (await this.findExistingOrder(input.id))?.order_number || '';
      if (!orderNumber) {
        throw new CatalogOrderError(503, 'ORDER_SERVICE_TEMPORARILY_UNAVAILABLE', '訂單已送出但無法讀取訂單編號');
      }

      return {
        reused: false,
        order_id: input.id,
        order_number: orderNumber,
        revision: 1,
        status: '訂單確認中',
        lifecycle_state: 'active',
        total_cents: expectedTotalCents,
        created_at: nowIso,
      };
    } catch (error) {
      if (error instanceof CatalogOrderError) throw error;

      // Step 4 (N10): Always re-query orders(id) first after any batch failure.
      const winner = await this.findExistingOrder(input.id);
      if (winner) {
        if (winner.request_fingerprint && constantTimeEqual(winner.request_fingerprint, input.fingerprint)) {
          return {
            reused: true,
            order_id: winner.id,
            order_number: winner.order_number,
            revision: winner.revision,
            status: winner.status,
            lifecycle_state: winner.lifecycle_state,
            total_cents: winner.total_cents ?? 0,
            created_at: winner.created_at,
          };
        }
        throw new CatalogOrderError(409, 'ORDER_ID_CONFLICT', '訂單識別碼已存在且內容不符');
      }

      if (/NOT NULL constraint failed: catalog_mutations\.guard/.test(String(error))) {
        const latest = await this.readCatalogSnapshot();
        if (latest.read_only) {
          throw new CatalogOrderError(503, 'SERVICE_NOT_WRITE_READY', '系統目前暫停寫入，請稍後再試');
        }
        throw new CatalogOrderError(409, 'ORDER_REJECTED_NOT_COMMITTED', '設定或庫存已更新，請重新確認訂單');
      }

      throw new CatalogOrderError(503, 'ORDER_SERVICE_TEMPORARILY_UNAVAILABLE', '訂單寫入暫時失敗，請稍後確認');
    }
  }

  lookupOrder(rawInput: unknown, now = new Date()): Promise<LookupOrderResult | null> {
    return lookupOrderInDb(this.db, rawInput, now);
  }

  lookupProgress(rawInput: unknown, now = new Date()): Promise<{ counts: Record<string, Record<string, number>> }> {
    return lookupProgressInDb(this.db, rawInput, now);
  }

  statusBatch(rawInput: unknown): Promise<StatusBatchItem[]> {
    return statusBatchInDb(this.db, rawInput);
  }

  smsContext(rawInput: unknown): Promise<SmsContextResult> {
    return smsContextInDb(this.db, rawInput);
  }
}
