import { CatalogError, CatalogService } from './CatalogService';
import { taipeiDayParts } from './CatalogOrderSchemas';
import {
  D1AdminConflict,
  UUID_RE,
  buildItemsSummary,
  bumpSheetSyncStatement,
  d1ReshipSchema,
  findExistingMutation,
  parseAdminInput,
  replaceStoreIdAddress,
  sha256Hex,
  type OrderDbRow,
} from './D1OrderSchemas';

export class D1OrderReshipService {
  private catalog: CatalogService;

  constructor(private db: D1Database) {
    if (!db) throw new D1AdminConflict(503, 'ORDER_STORAGE_MISSING', '訂單資料庫尚未配置');
    this.catalog = new CatalogService(db);
  }

  async createReshipOrder(parentOrderId: string, raw: unknown, actor: string): Promise<Record<string, unknown>> {
    const parentId = parentOrderId.trim().toLowerCase();
    if (!UUID_RE.test(parentId)) throw new D1AdminConflict(400, 'INVALID_ORDER_ID', '原訂單識別碼格式不正確');

    const input = parseAdminInput(d1ReshipSchema, raw, 'INVALID_RESHIP_REQUEST');
    const reshipId = input.reship_order_id ?? input.operation_id;
    const fingerprint = await sha256Hex({ kind: 'reship', parent_order_id: parentId, reship_order_id: reshipId, ...input });

    const replayed = await findExistingMutation(this.db, input.operation_id, {
      order_id: reshipId,
      kind: 'reship_create',
      actor,
      fingerprint,
    });
    if (replayed) return replayed;

    const existingReship = await this.db
      .prepare('SELECT id FROM orders WHERE id = ?')
      .bind(reshipId)
      .first<{ id: string }>();
    if (existingReship) {
      throw new D1AdminConflict(409, 'ORDER_ID_CONFLICT', '補寄單識別碼已被其他訂單使用');
    }

    const parent = await this.db
      .prepare(
        `SELECT id, order_number, customer_id, order_type, status, delivery_method, delivery_address,
                delivery_time, store_id, store_name, store_address, customer_name, customer_phone,
                normalized_phone, contact_method, social_account, payment_method
         FROM orders WHERE id = ?`,
      )
      .bind(parentId)
      .first<Pick<
        OrderDbRow,
        'id' | 'order_number' | 'customer_id' | 'order_type' | 'status' | 'delivery_method' | 'delivery_address'
        | 'delivery_time' | 'store_id' | 'store_name' | 'store_address' | 'customer_name' | 'customer_phone'
        | 'normalized_phone' | 'contact_method' | 'social_account' | 'payment_method'
      >>();
    if (!parent) throw new D1AdminConflict(404, 'ORDER_NOT_FOUND', '找不到原訂單');
    if (parent.order_type !== 'normal') {
      throw new D1AdminConflict(409, 'INVALID_RESHIP_PARENT', '僅能由一般訂單建立漏寄補寄單');
    }
    if (parent.status === '取消訂單') {
      throw new D1AdminConflict(409, 'CANNOT_RESHIP_CANCELLED_ORDER', '已取消訂單不可建立補寄單');
    }

    const parentPayment = parent.payment_method.trim();
    const defaultPaymentMethod = parentPayment === '貨到付款' || !parentPayment
      ? '補寄免收費'
      : parentPayment;
    const paymentMethod = (input.payment_method ?? defaultPaymentMethod).trim();
    if (paymentMethod === '貨到付款') {
      throw new D1AdminConflict(400, 'RESHIP_COD_FORBIDDEN', '零元補寄單禁止使用貨到付款');
    }

    const deliveryMethod = input.delivery_method ?? parent.delivery_method;
    const storeId = (input.store_id ?? parent.store_id).trim();
    const storeName = input.store_name ?? parent.store_name;
    const storeAddress = input.store_address ?? parent.store_address;
    const deliveryAddress = replaceStoreIdAddress(
      deliveryMethod,
      input.delivery_address ?? parent.delivery_address,
      storeId,
    );
    const deliveryTime = input.delivery_time ?? parent.delivery_time;
    const paymentStatus = input.payment_status ?? '';
    const adminNote = (input.admin_note ?? `補寄原單 ${parent.order_number}：${input.reason.trim()}`).slice(0, 4000);

    const snapshot = await this.catalog.snapshot();
    const catalogById = new Map(snapshot.products.map((p) => [p.id, p]));
    const seen = new Set<string>();
    const delta: Record<string, number> = {};
    const itemsPayload = input.items.map((item, idx) => {
      if (seen.has(item.product_id)) throw new D1AdminConflict(400, 'DUPLICATE_PRODUCT', '商品項目不可重複');
      seen.add(item.product_id);
      const cat = catalogById.get(item.product_id);
      if (!cat) throw new D1AdminConflict(400, 'UNKNOWN_PRODUCT', `找不到商品識別：${item.product_id}`);
      delta[item.product_id] = -item.quantity;
      return {
        product_id: item.product_id,
        product_name: cat.name,
        unit_price_cents: 0,
        quantity: item.quantity,
        allocated_quantity: item.quantity,
        sort_order: idx,
      };
    });

    const itemsSummary = buildItemsSummary(itemsPayload);
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const { dayKey } = taipeiDayParts(nowDate);
    const baseResult: Record<string, unknown> = {
      success: true,
      id: reshipId,
      parent_order_id: parent.id,
      parent_order_number: parent.order_number,
      order_type: 'reship',
      revision: 1,
      due_date: input.due_date,
      subtotal_cents: 0,
      shipping_cents: 0,
      adjustment_cents: 0,
      total_cents: 0,
      payment_method: paymentMethod,
      items_summary: itemsSummary,
      message: '已建立零元漏寄補寄單',
    };

    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO order_number_sequences(day_key, last_seq, updated_at)
           VALUES(?, 1, ?)
           ON CONFLICT(day_key) DO UPDATE SET last_seq = last_seq + 1, updated_at = excluded.updated_at`,
        )
        .bind(dayKey, now),
      this.db
        .prepare(
          `INSERT INTO orders(
             id, order_number, legacy_order_number, revision, customer_id, parent_order_id,
             order_type, source, inventory_authority, lifecycle_state, status,
             payment_method, payment_status, amount_state, subtotal_cents, shipping_cents,
             adjustment_cents, total_cents, due_date, legacy_due_date_raw,
             delivery_method, delivery_address, delivery_time, store_id, store_name, store_address,
             customer_name, customer_phone, normalized_phone, contact_method, social_account,
             customer_note, admin_note, items_summary, legacy_unparsed, has_shipped,
             stock_restored, request_fingerprint, created_at_precision, created_at, updated_at
           )
           SELECT ?,
             'ORD-' || ? || '-' || printf('%04d', (SELECT last_seq FROM order_number_sequences WHERE day_key = ?)),
             '', 1, ?, ?, 'reship', 'admin_reship', 'd1_items', 'active', '訂單確認中',
             ?, ?, 'exact', 0, 0, 0, 0, ?, '',
             ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?,
             '', ?, ?, 0, 0, 0, ?, 'ms', ?, ?`,
        )
        .bind(
          reshipId,
          dayKey,
          dayKey,
          parent.customer_id,
          parent.id,
          paymentMethod,
          paymentStatus,
          input.due_date,
          deliveryMethod,
          deliveryAddress,
          deliveryTime,
          storeId,
          storeName,
          storeAddress,
          parent.customer_name,
          parent.customer_phone,
          parent.normalized_phone,
          parent.contact_method,
          parent.social_account,
          adminNote,
          itemsSummary,
          fingerprint,
          now,
          now,
        ),
      this.db
        .prepare(
          `INSERT INTO order_items(order_id, product_id, product_name, unit_price_cents, quantity, allocated_quantity, sort_order)
           SELECT ?,
             json_extract(value, '$.product_id'),
             json_extract(value, '$.product_name'),
             json_extract(value, '$.unit_price_cents'),
             json_extract(value, '$.quantity'),
             json_extract(value, '$.allocated_quantity'),
             json_extract(value, '$.sort_order')
           FROM json_each(?)`,
        )
        .bind(reshipId, JSON.stringify(itemsPayload)),
      this.db
        .prepare(
          `INSERT INTO order_mutations(operation_id, order_id, kind, expected_revision, request_fingerprint, actor, result_json, created_at, guard)
           VALUES(?, ?, 'reship_create', NULL, ?, ?, ?, ?, 1)`,
        )
        .bind(input.operation_id, reshipId, fingerprint, actor, JSON.stringify(baseResult), now),
      this.db
        .prepare(
          `UPDATE order_mutations
           SET result_json = json_set(result_json, '$.order_number', (SELECT order_number FROM orders WHERE id = ?))
           WHERE operation_id = ?`,
        )
        .bind(reshipId, input.operation_id),
      this.db
        .prepare(
          'INSERT INTO order_events(id, order_id, operation_id, event_type, actor, reason, changes_json, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          crypto.randomUUID(),
          reshipId,
          input.operation_id,
          'reship_created',
          actor,
          input.reason.trim(),
          JSON.stringify({ parent_order_id: parent.id, due_date: input.due_date, item_count: itemsPayload.length }),
          now,
        ),
      this.db
        .prepare(
          'INSERT INTO order_events(id, order_id, operation_id, event_type, actor, reason, changes_json, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          crypto.randomUUID(),
          parent.id,
          input.operation_id,
          'reship_linked',
          actor,
          input.reason.trim(),
          JSON.stringify({ reship_order_id: reshipId, due_date: input.due_date }),
          now,
        ),
      bumpSheetSyncStatement(this.db),
    ];

    try {
      await this.catalog.orderCommit(delta, actor, input.operation_id, statements);
    } catch (error) {
      let existing: Record<string, unknown> | null = null;
      try {
        existing = await findExistingMutation(this.db, input.operation_id, {
          order_id: reshipId,
          kind: 'reship_create',
          actor,
          fingerprint,
        });
      } catch (recheckErr) {
        if (recheckErr instanceof D1AdminConflict) throw recheckErr;
        throw new D1AdminConflict(503, 'ORDER_OPERATION_RESULT_UNKNOWN', '補寄單建立結果尚待確認，請以相同操作識別重試');
      }
      if (existing) return existing;
      if (error instanceof CatalogError) {
        throw new D1AdminConflict(error.status, error.status === 503 ? 'CATALOG_UNAVAILABLE' : 'ORDER_STOCK_REJECTED', error.message);
      }
      throw new D1AdminConflict(503, 'ORDER_OPERATION_RESULT_UNKNOWN', '補寄單建立失敗，請稍後重試');
    }

    const created = await this.db
      .prepare('SELECT order_number FROM orders WHERE id = ?')
      .bind(reshipId)
      .first<{ order_number: string }>();
    return { ...baseResult, order_number: created?.order_number ?? '' };
  }
}
