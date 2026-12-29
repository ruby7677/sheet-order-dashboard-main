import { CatalogError, CatalogService } from './CatalogService';
import {
  D1AdminConflict,
  buildItemsSummary,
  bumpSheetSyncStatement,
  d1ItemsMutationSchema,
  d1PaymentMutationSchema,
  d1StatusMutationSchema,
  findExistingMutation,
  parseAdminInput,
  sha256Hex,
  type OrderDbRow,
  type OrderItemDbRow,
} from './D1OrderSchemas';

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

const nowIso = () => new Date().toISOString();

function guardStatement(
  db: D1Database,
  params: {
    operation_id: string;
    order_id: string;
    kind: string;
    expected_revision: number;
    fingerprint: string;
    actor: string;
    result: Record<string, unknown>;
    now: string;
  },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO order_mutations(operation_id, order_id, kind, expected_revision, request_fingerprint, actor, result_json, created_at, guard)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?,
         CASE WHEN (SELECT revision FROM orders WHERE id = ?) = ? THEN 1 ELSE NULL END`,
    )
    .bind(
      params.operation_id,
      params.order_id,
      params.kind,
      params.expected_revision,
      params.fingerprint,
      params.actor,
      JSON.stringify(params.result),
      params.now,
      params.order_id,
      params.expected_revision,
    );
}

export class D1OrderWriteService {
  private catalog: CatalogService;

  constructor(private db: D1Database) {
    if (!db) throw new D1AdminConflict(503, 'ORDER_STORAGE_MISSING', '訂單資料庫尚未配置');
    this.catalog = new CatalogService(db);
  }

  private async loadOrder(id: string): Promise<OrderDbRow> {
    const row = await this.db.prepare(ORDER_READ_SQL).bind(id).first<OrderDbRow>();
    if (!row) throw new D1AdminConflict(404, 'ORDER_NOT_FOUND', '找不到指定訂單');
    return row;
  }

  private async loadItems(id: string): Promise<OrderItemDbRow[]> {
    const res = await this.db
      .prepare(
        'SELECT id, order_id, product_id, product_name, unit_price_cents, quantity, allocated_quantity, sort_order FROM order_items WHERE order_id = ? ORDER BY sort_order ASC, id ASC',
      )
      .bind(id)
      .all<OrderItemDbRow>();
    return res.results;
  }

  private assertEditableActiveOrder(order: OrderDbRow, expectedRevision: number): void {
    if (order.order_type === 'legacy_import') {
      throw new D1AdminConflict(409, 'LEGACY_ORDER_READ_ONLY', '歷史匯入訂單不可修改');
    }
    if (order.lifecycle_state === 'archived') {
      throw new D1AdminConflict(409, 'ORDER_ARCHIVED', '訂單已封存，請先解除封存後再修改');
    }
    if (order.revision !== expectedRevision) {
      throw new D1AdminConflict(409, 'STALE_ORDER', '訂單已被更新，請重新載入後再操作', {
        current_revision: order.revision,
      });
    }
  }

  private async executeCommit(
    delta: Record<string, number>,
    actor: string,
    op: { operation_id: string; order_id: string; kind: string; fingerprint: string },
    statements: D1PreparedStatement[],
  ): Promise<Record<string, unknown> | null> {
    try {
      await this.catalog.orderCommit(delta, actor, op.operation_id, statements);
      return null;
    } catch (error) {
      // N6: always query order_mutations by operation_id first on batch failure.
      let existing: Record<string, unknown> | null = null;
      try {
        existing = await findExistingMutation(this.db, op.operation_id, { ...op, actor });
      } catch (recheckErr) {
        if (recheckErr instanceof D1AdminConflict) throw recheckErr;
        throw new D1AdminConflict(503, 'ORDER_OPERATION_RESULT_UNKNOWN', '訂單異動結果尚待確認，請稍後以相同操作識別重試');
      }
      if (existing) return existing;

      const msg = String(error);
      if (/NOT NULL constraint failed: order_mutations\.guard/.test(msg)) {
        throw new D1AdminConflict(409, 'STALE_ORDER', '訂單已被其他操作更新，請重新載入後再試');
      }
      if (/NOT NULL constraint failed: catalog_mutations\.guard/.test(msg)) {
        throw new D1AdminConflict(409, 'CATALOG_CONFLICT', '商品庫存已更新，請重新載入後再試');
      }
      if (error instanceof CatalogError) {
        throw new D1AdminConflict(error.status, error.status === 503 ? 'CATALOG_UNAVAILABLE' : 'ORDER_STOCK_REJECTED', error.message);
      }
      throw new D1AdminConflict(503, 'ORDER_OPERATION_RESULT_UNKNOWN', '訂單異動暫時失敗，請稍後以相同操作識別重試');
    }
  }

  async updateStatus(raw: unknown, actor: string): Promise<Record<string, unknown>> {
    const input = parseAdminInput(d1StatusMutationSchema, raw, 'INVALID_STATUS_MUTATION');
    const fingerprint = await sha256Hex({ kind: 'status', ...input });
    const replayed = await findExistingMutation(this.db, input.operation_id, {
      order_id: input.id,
      kind: 'status',
      actor,
      fingerprint,
    });
    if (replayed) return replayed;

    const order = await this.loadOrder(input.id);
    this.assertEditableActiveOrder(order, input.expected_revision);
    if (order.status === '取消訂單' && input.status !== '取消訂單') {
      throw new D1AdminConflict(409, 'CANCELLED_ORDER_CLOSED', '已取消訂單不可直接恢復，請建立新訂單');
    }

    const items = await this.loadItems(input.id);
    const delta: Record<string, number> = {};
    let nextHasShipped = order.has_shipped;
    let nextStockRestored = order.stock_restored;
    let resetAllocations = false;
    let warning: string | undefined;

    if (input.status === '已出貨') {
      nextHasShipped = 1;
    } else if (input.status === '取消訂單') {
      if (order.status !== '已出貨' && order.has_shipped === 0 && order.stock_restored === 0) {
        for (const item of items) {
          if (item.product_id && item.allocated_quantity > 0) {
            delta[item.product_id] = (delta[item.product_id] || 0) + item.allocated_quantity;
          }
        }
        resetAllocations = true;
        nextStockRestored = 1;
        const hasUnallocatedItems = items.some((item) => item.quantity > item.allocated_quantity);
        if (order.inventory_authority === 'none' || hasUnallocatedItems) {
          warning = '歷史訂單原始庫存不自動回補，請人工盤點；僅回補可驗證的後續追加扣庫存量。';
        }
      }
    }

    const now = nowIso();
    const nextRevision = order.revision + 1;
    const result: Record<string, unknown> = {
      success: true,
      id: order.id,
      order_number: order.order_number,
      status: input.status,
      revision: nextRevision,
      ...(warning ? { warning } : {}),
      message: warning || '訂單狀態已更新',
    };

    const statements: D1PreparedStatement[] = [
      guardStatement(this.db, {
        operation_id: input.operation_id,
        order_id: order.id,
        kind: 'status',
        expected_revision: input.expected_revision,
        fingerprint,
        actor,
        result,
        now,
      }),
      this.db
        .prepare('UPDATE orders SET status = ?, has_shipped = ?, stock_restored = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
        .bind(input.status, nextHasShipped, nextStockRestored, now, order.id),
    ];
    if (resetAllocations) {
      statements.push(this.db.prepare('UPDATE order_items SET allocated_quantity = 0 WHERE order_id = ?').bind(order.id));
    }
    statements.push(
      this.db
        .prepare(
          'INSERT INTO order_events(id, order_id, operation_id, event_type, actor, reason, changes_json, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          crypto.randomUUID(),
          order.id,
          input.operation_id,
          'status_updated',
          actor,
          '',
          JSON.stringify({ from: order.status, to: input.status, restocked_products: Object.keys(delta) }),
          now,
        ),
      bumpSheetSyncStatement(this.db),
    );

    const recovered = await this.executeCommit(delta, actor, {
      operation_id: input.operation_id,
      order_id: order.id,
      kind: 'status',
      fingerprint,
    }, statements);
    return recovered ?? result;
  }

  async updatePayment(raw: unknown, actor: string): Promise<Record<string, unknown>> {
    const input = parseAdminInput(d1PaymentMutationSchema, raw, 'INVALID_PAYMENT_MUTATION');
    const fingerprint = await sha256Hex({ kind: 'payment', ...input });
    const replayed = await findExistingMutation(this.db, input.operation_id, {
      order_id: input.id,
      kind: 'payment',
      actor,
      fingerprint,
    });
    if (replayed) return replayed;

    const order = await this.loadOrder(input.id);
    this.assertEditableActiveOrder(order, input.expected_revision);

    const now = nowIso();
    const result: Record<string, unknown> = {
      success: true,
      id: order.id,
      order_number: order.order_number,
      payment_status: input.status,
      revision: order.revision + 1,
      message: '款項狀態已更新',
    };

    const statements: D1PreparedStatement[] = [
      guardStatement(this.db, {
        operation_id: input.operation_id,
        order_id: order.id,
        kind: 'payment',
        expected_revision: input.expected_revision,
        fingerprint,
        actor,
        result,
        now,
      }),
      this.db
        .prepare('UPDATE orders SET payment_status = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
        .bind(input.status, now, order.id),
      this.db
        .prepare(
          'INSERT INTO order_events(id, order_id, operation_id, event_type, actor, reason, changes_json, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          crypto.randomUUID(),
          order.id,
          input.operation_id,
          'payment_updated',
          actor,
          '',
          JSON.stringify({ from: order.payment_status, to: input.status }),
          now,
        ),
      bumpSheetSyncStatement(this.db),
    ];

    const recovered = await this.executeCommit({}, actor, {
      operation_id: input.operation_id,
      order_id: order.id,
      kind: 'payment',
      fingerprint,
    }, statements);
    return recovered ?? result;
  }

  async updateItems(raw: unknown, actor: string): Promise<Record<string, unknown>> {
    const input = parseAdminInput(d1ItemsMutationSchema, raw, 'INVALID_ITEMS_MUTATION');
    const fingerprint = await sha256Hex({ kind: 'items', ...input });
    const replayed = await findExistingMutation(this.db, input.operation_id, {
      order_id: input.id,
      kind: 'items',
      actor,
      fingerprint,
    });
    if (replayed) return replayed;

    const order = await this.loadOrder(input.id);
    this.assertEditableActiveOrder(order, input.expected_revision);
    if (order.status === '已出貨' || order.status === '取消訂單' || order.has_shipped === 1 || order.stock_restored === 1) {
      throw new D1AdminConflict(409, 'ORDER_NOT_EDITABLE', '已出貨或取消的訂單不可修改商品');
    }
    if (order.amount_state !== 'exact') {
      throw new D1AdminConflict(409, 'PRICING_CONFIRMATION_REQUIRED', '請先確認歷史成交單價後再修改商品');
    }

    const existingItems = await this.loadItems(order.id);
    const prevByProduct = new Map<string, OrderItemDbRow>();
    for (const item of existingItems) {
      if (!item.product_id) {
        throw new D1AdminConflict(409, 'UNMAPPED_ITEM_PRESENT', '訂單含未對應商品識別的項目，請先完成核價');
      }
      prevByProduct.set(item.product_id, item);
    }

    const snapshot = await this.catalog.snapshot();
    const catalogById = new Map(snapshot.products.map((p) => [p.id, p]));
    const nextQtyById = new Map<string, number>();
    const nextItemsPayload: Array<{
      product_id: string;
      product_name: string;
      unit_price_cents: number;
      quantity: number;
      allocated_quantity: number;
      sort_order: number;
    }> = [];

    for (let idx = 0; idx < input.items.length; idx++) {
      const req = input.items[idx]!;
      if (nextQtyById.has(req.product_id)) {
        throw new D1AdminConflict(400, 'DUPLICATE_PRODUCT', '商品項目不可重複');
      }
      nextQtyById.set(req.product_id, req.quantity);

      const prev = prevByProduct.get(req.product_id);
      const cat = catalogById.get(req.product_id);
      if (!prev && !cat) {
        throw new D1AdminConflict(400, 'UNKNOWN_PRODUCT', `找不到商品識別：${req.product_id}`);
      }
      const unitPriceCents = order.order_type === 'reship'
        ? 0
        : (prev?.unit_price_cents ?? Math.round((cat?.price ?? 0) * 100));
      const productName = prev?.product_name ?? cat!.name;
      const prevQty = prev?.quantity ?? 0;
      const prevAlloc = prev?.allocated_quantity ?? 0;
      const diff = req.quantity - prevQty;
      const nextAlloc = diff >= 0
        ? prevAlloc + diff
        : Math.max(0, prevAlloc - Math.min(prevAlloc, -diff));

      nextItemsPayload.push({
        product_id: req.product_id,
        product_name: productName,
        unit_price_cents: unitPriceCents,
        quantity: req.quantity,
        allocated_quantity: nextAlloc,
        sort_order: idx,
      });
    }

    const delta: Record<string, number> = {};
    const allIds = new Set([...prevByProduct.keys(), ...nextQtyById.keys()]);
    for (const pid of allIds) {
      const prev = prevByProduct.get(pid);
      const prevQty = prev?.quantity ?? 0;
      const prevAlloc = prev?.allocated_quantity ?? 0;
      const nextQty = nextQtyById.get(pid) ?? 0;
      const diff = nextQty - prevQty;
      if (diff > 0) {
        delta[pid] = -diff;
      } else if (diff < 0) {
        const returned = Math.min(prevAlloc, -diff);
        if (returned > 0) delta[pid] = returned;
      }
    }

    let subtotalCents = 0;
    let shippingCents = 0;
    let totalCents = 0;
    if (order.order_type === 'normal') {
      subtotalCents = nextItemsPayload.reduce((sum, item) => sum + item.unit_price_cents * item.quantity, 0);
      if (['門市取貨', '來店自取'].includes(order.delivery_method)) {
        shippingCents = 0;
      } else if (['宅配到府', '7-11門市'].includes(order.delivery_method)) {
        shippingCents = subtotalCents >= 35000 ? 0 : 10000;
      } else {
        throw new D1AdminConflict(409, 'DELIVERY_RULE_REQUIRED', '歷史配送方式需先確認後才可修改商品');
      }
      totalCents = subtotalCents + shippingCents + order.adjustment_cents;
      if (totalCents < 0) {
        throw new D1AdminConflict(409, 'INVALID_TOTAL_AFTER_ADJUSTMENT', '調整後總金額不可為負，請先檢視人工調價');
      }
    }

    const itemsSummary = buildItemsSummary(nextItemsPayload);
    const now = nowIso();
    const result: Record<string, unknown> = {
      success: true,
      id: order.id,
      order_number: order.order_number,
      revision: order.revision + 1,
      subtotal_cents: subtotalCents,
      shipping_cents: shippingCents,
      adjustment_cents: order.adjustment_cents,
      total_cents: totalCents,
      total: totalCents / 100,
      items_summary: itemsSummary,
      items: nextItemsPayload.map((i) => ({
        product_id: i.product_id,
        product: i.product_name,
        quantity: i.quantity,
        unit_price: i.unit_price_cents / 100,
        price: i.unit_price_cents / 100,
        subtotal: (i.unit_price_cents * i.quantity) / 100,
      })),
      message: '訂單商品明細已更新',
    };

    const statements: D1PreparedStatement[] = [
      guardStatement(this.db, {
        operation_id: input.operation_id,
        order_id: order.id,
        kind: 'items',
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
        .bind(order.id, JSON.stringify(nextItemsPayload)),
      this.db
        .prepare(
          `UPDATE orders
           SET items_summary = ?, subtotal_cents = ?, shipping_cents = ?, total_cents = ?,
               revision = revision + 1, updated_at = ?
           WHERE id = ?`,
        )
        .bind(itemsSummary, subtotalCents, shippingCents, totalCents, now, order.id),
      this.db
        .prepare(
          'INSERT INTO order_events(id, order_id, operation_id, event_type, actor, reason, changes_json, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          crypto.randomUUID(),
          order.id,
          input.operation_id,
          'items_updated',
          actor,
          '',
          JSON.stringify({
            prev_total_cents: order.total_cents,
            next_total_cents: totalCents,
            item_count: nextItemsPayload.length,
            stock_delta: delta,
          }),
          now,
        ),
      bumpSheetSyncStatement(this.db),
    ];

    const recovered = await this.executeCommit(delta, actor, {
      operation_id: input.operation_id,
      order_id: order.id,
      kind: 'items',
      fingerprint,
    }, statements);
    return recovered ?? result;
  }
}
