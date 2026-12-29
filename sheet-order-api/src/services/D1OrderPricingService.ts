import { CatalogService } from './CatalogService';
import {
  D1AdminConflict,
  UUID_RE,
  buildItemsSummary,
  bumpSheetSyncStatement,
  d1PricingMutationSchema,
  findExistingMutation,
  parseAdminInput,
  sha256Hex,
  type OrderDbRow,
} from './D1OrderSchemas';

const nowIso = () => new Date().toISOString();

const ORDER_READ_SQL = `
  SELECT id, order_number, legacy_order_number, revision, customer_id, parent_order_id,
         order_type, source, inventory_authority, lifecycle_state, archived_at, archived_by,
         status, payment_method, payment_status, amount_state, subtotal_cents, shipping_cents,
         adjustment_cents, total_cents, due_date, legacy_due_date_raw, delivery_method,
         delivery_address, delivery_time, store_id, store_name, store_address,
         customer_name, customer_phone, normalized_phone, contact_method, social_account,
         customer_note, admin_note, items_summary, legacy_unparsed, has_shipped,
         stock_restored, created_at_precision, created_at, updated_at
  FROM orders WHERE id = ?
`;

export class D1OrderPricingService {
  private catalog: CatalogService;

  constructor(private db: D1Database) {
    if (!db) throw new D1AdminConflict(503, 'ORDER_STORAGE_MISSING', '訂單資料庫尚未配置');
    this.catalog = new CatalogService(db);
  }

  private guardStmt(params: {
    operation_id: string;
    order_id: string;
    expected_revision: number;
    fingerprint: string;
    actor: string;
    result: Record<string, unknown>;
    now: string;
  }): D1PreparedStatement {
    return this.db
      .prepare(
        `INSERT INTO order_mutations(operation_id, order_id, kind, expected_revision, request_fingerprint, actor, result_json, created_at, guard)
         SELECT ?, ?, 'pricing', ?, ?, ?, ?, ?,
           CASE WHEN (SELECT revision FROM orders WHERE id = ?) = ? THEN 1 ELSE NULL END`,
      )
      .bind(
        params.operation_id,
        params.order_id,
        params.expected_revision,
        params.fingerprint,
        params.actor,
        JSON.stringify(params.result),
        params.now,
        params.order_id,
        params.expected_revision,
      );
  }

  async confirmOrAdjustPricing(orderId: string, raw: unknown, actor: string): Promise<Record<string, unknown>> {
    const id = orderId.trim().toLowerCase();
    if (!UUID_RE.test(id)) throw new D1AdminConflict(400, 'INVALID_ORDER_ID', '訂單識別碼格式不正確');

    const input = parseAdminInput(d1PricingMutationSchema, raw, 'INVALID_PRICING_MUTATION');
    const fingerprint = await sha256Hex({ kind: 'pricing', id, ...input });
    const replayed = await findExistingMutation(this.db, input.operation_id, {
      order_id: id,
      kind: 'pricing',
      actor,
      fingerprint,
    });
    if (replayed) return replayed;

    const order = await this.db.prepare(ORDER_READ_SQL).bind(id).first<OrderDbRow>();
    if (!order) throw new D1AdminConflict(404, 'ORDER_NOT_FOUND', '找不到指定訂單');
    if (order.order_type === 'legacy_import') {
      throw new D1AdminConflict(409, 'LEGACY_ORDER_READ_ONLY', '歷史匯入訂單不可調價');
    }
    if (order.lifecycle_state === 'archived') {
      throw new D1AdminConflict(409, 'ORDER_ARCHIVED', '訂單已封存，請先解除封存後再調價');
    }
    if (order.order_type === 'reship') {
      throw new D1AdminConflict(409, 'RESHIP_PRICING_FORBIDDEN', '零元補寄單禁止調整價格');
    }
    if (order.revision !== input.expected_revision) {
      throw new D1AdminConflict(409, 'STALE_ORDER', '訂單已被更新，請重新載入後再操作', {
        current_revision: order.revision,
      });
    }

    const now = nowIso();
    let result: Record<string, unknown>;
    let statements: D1PreparedStatement[];

    if (order.amount_state === 'total_only') {
      if (!input.items || input.shipping_cents === undefined) {
        throw new D1AdminConflict(400, 'PRICING_ITEMS_REQUIRED', '確認歷史單價時須提供商品單價明細與運費');
      }
      const snapshot = await this.catalog.snapshot();
      const catalogById = new Map(snapshot.products.map((p) => [p.id, p]));
      const seen = new Set<string>();
      const confirmedItems = input.items.map((item, idx) => {
        if (seen.has(item.product_id)) throw new D1AdminConflict(400, 'DUPLICATE_PRODUCT', '商品項目不可重複');
        seen.add(item.product_id);
        const cat = catalogById.get(item.product_id);
        if (!cat) throw new D1AdminConflict(400, 'UNKNOWN_PRODUCT', `找不到商品識別：${item.product_id}`);
        return {
          product_id: item.product_id,
          product_name: item.product_name?.trim() || cat.name,
          unit_price_cents: item.unit_price_cents,
          quantity: item.quantity,
          allocated_quantity: 0,
          sort_order: idx,
        };
      });

      const subtotalCents = confirmedItems.reduce((sum, i) => sum + i.unit_price_cents * i.quantity, 0);
      const shippingCents = input.shipping_cents;
      const adjustmentCents = input.adjustment_cents ?? 0;
      const totalCents = subtotalCents + shippingCents + adjustmentCents;
      if (totalCents < 0) throw new D1AdminConflict(400, 'INVALID_TOTAL_AMOUNT', '總金額不可為負數');
      if (!input.allow_total_change && order.total_cents !== null && totalCents !== order.total_cents) {
        throw new D1AdminConflict(409, 'PRICE_TOTAL_MISMATCH', '成交單價、運費與調整加總須符合原訂單金額');
      }

      result = {
        success: true,
        id: order.id,
        order_number: order.order_number,
        revision: order.revision + 1,
        amount_state: 'exact',
        subtotal_cents: subtotalCents,
        shipping_cents: shippingCents,
        adjustment_cents: adjustmentCents,
        total_cents: totalCents,
        message: '已完成歷史成交單價確認',
      };
      statements = [
        this.guardStmt({
          operation_id: input.operation_id,
          order_id: order.id,
          expected_revision: input.expected_revision,
          fingerprint,
          actor,
          result,
          now,
        }),
        this.db.prepare('DELETE FROM order_items WHERE order_id = ?').bind(order.id),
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
          .bind(order.id, JSON.stringify(confirmedItems)),
        this.db
          .prepare(
            `UPDATE orders
             SET amount_state = 'exact', subtotal_cents = ?, shipping_cents = ?, adjustment_cents = ?,
                 total_cents = ?, items_summary = ?, legacy_unparsed = 0, revision = revision + 1, updated_at = ?
             WHERE id = ?`,
          )
          .bind(subtotalCents, shippingCents, adjustmentCents, totalCents, buildItemsSummary(confirmedItems), now, order.id),
        this.db
          .prepare(
            'INSERT INTO order_events(id, order_id, operation_id, event_type, actor, reason, changes_json, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .bind(
            crypto.randomUUID(),
            order.id,
            input.operation_id,
            'pricing_confirmed',
            actor,
            input.reason.trim(),
            JSON.stringify({
              prev_total_cents: order.total_cents,
              subtotal_cents: subtotalCents,
              shipping_cents: shippingCents,
              adjustment_cents: adjustmentCents,
              total_cents: totalCents,
            }),
            now,
          ),
        bumpSheetSyncStatement(this.db),
      ];
    } else if (order.amount_state === 'exact' && order.subtotal_cents !== null && order.shipping_cents !== null) {
      if (input.items !== undefined) {
        throw new D1AdminConflict(409, 'PRICING_ALREADY_CONFIRMED', '成交單價已確認，不可重複初始化；請使用 adjustment_cents 或商品修改端點');
      }
      if (input.adjustment_cents === undefined && input.shipping_cents === undefined) {
        throw new D1AdminConflict(400, 'EMPTY_PRICING_UPDATE', '請提供 adjustment_cents 或 shipping_cents');
      }

      const subtotalCents = order.subtotal_cents;
      const shippingCents = input.shipping_cents ?? order.shipping_cents;
      const adjustmentCents = input.adjustment_cents ?? order.adjustment_cents;
      const totalCents = subtotalCents + shippingCents + adjustmentCents;
      if (totalCents < 0) throw new D1AdminConflict(400, 'INVALID_TOTAL_AMOUNT', '調整後總金額不可為負數');
      const explicitDisallowTotalChange =
        Boolean(raw && typeof raw === 'object' && !Array.isArray(raw) && (raw as Record<string, unknown>).allow_total_change === false);
      if (explicitDisallowTotalChange && order.total_cents !== null && totalCents !== order.total_cents) {
        throw new D1AdminConflict(409, 'PRICE_TOTAL_MISMATCH', '未勾選允許變更總金額時，調整後總額不可與原訂單金額不同');
      }

      result = {
        success: true,
        id: order.id,
        order_number: order.order_number,
        revision: order.revision + 1,
        amount_state: 'exact',
        subtotal_cents: subtotalCents,
        shipping_cents: shippingCents,
        adjustment_cents: adjustmentCents,
        total_cents: totalCents,
        message: '訂單價格調整已完成',
      };
      statements = [
        this.guardStmt({
          operation_id: input.operation_id,
          order_id: order.id,
          expected_revision: input.expected_revision,
          fingerprint,
          actor,
          result,
          now,
        }),
        this.db
          .prepare(
            'UPDATE orders SET shipping_cents = ?, adjustment_cents = ?, total_cents = ?, revision = revision + 1, updated_at = ? WHERE id = ?',
          )
          .bind(shippingCents, adjustmentCents, totalCents, now, order.id),
        this.db
          .prepare(
            'INSERT INTO order_events(id, order_id, operation_id, event_type, actor, reason, changes_json, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .bind(
            crypto.randomUUID(),
            order.id,
            input.operation_id,
            'pricing_adjusted',
            actor,
            input.reason.trim(),
            JSON.stringify({
              prev_shipping_cents: order.shipping_cents,
              next_shipping_cents: shippingCents,
              prev_adjustment_cents: order.adjustment_cents,
              next_adjustment_cents: adjustmentCents,
              prev_total_cents: order.total_cents,
              next_total_cents: totalCents,
            }),
            now,
          ),
        bumpSheetSyncStatement(this.db),
      ];
    } else {
      throw new D1AdminConflict(409, 'PRICING_STATE_UNSUPPORTED', '此訂單金額狀態不支援調價');
    }

    try {
      await this.db.batch(statements);
      return result;
    } catch (error) {
      let existing: Record<string, unknown> | null = null;
      try {
        existing = await findExistingMutation(this.db, input.operation_id, {
          order_id: order.id,
          kind: 'pricing',
          actor,
          fingerprint,
        });
      } catch (recheckErr) {
        if (recheckErr instanceof D1AdminConflict) throw recheckErr;
        throw new D1AdminConflict(503, 'ORDER_OPERATION_RESULT_UNKNOWN', '調價結果尚待確認，請稍後以相同操作識別重試');
      }
      if (existing) return existing;
      if (/NOT NULL constraint failed: order_mutations\.guard/.test(String(error))) {
        throw new D1AdminConflict(409, 'STALE_ORDER', '訂單已被其他操作更新，請重新載入後再試');
      }
      throw new D1AdminConflict(503, 'ORDER_OPERATION_RESULT_UNKNOWN', '調價暫時失敗，請稍後以相同操作識別重試');
    }
  }
}
