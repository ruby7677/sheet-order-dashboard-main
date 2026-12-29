import { cleanDisplayPhone } from './CatalogOrderSchemas';
import { normalizePhoneIdentity, PhoneIdentityError } from './PhoneIdentity';
import {
  D1AdminConflict,
  UUID_RE,
  bumpSheetSyncStatement,
  d1DetailsMutationSchema,
  findExistingMutation,
  parseAdminInput,
  replaceStoreIdAddress,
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

export class D1OrderDetailsService {
  constructor(private db: D1Database) {
    if (!db) throw new D1AdminConflict(503, 'ORDER_STORAGE_MISSING', '訂單資料庫尚未配置');
  }

  async updateDetails(orderId: string, raw: unknown, actor: string): Promise<Record<string, unknown>> {
    const id = orderId.trim().toLowerCase();
    if (!UUID_RE.test(id)) throw new D1AdminConflict(400, 'INVALID_ORDER_ID', '訂單識別碼格式不正確');

    const input = parseAdminInput(d1DetailsMutationSchema, raw, 'INVALID_DETAILS_MUTATION');
    const changedFields = Object.keys(input).filter((k) => k !== 'expected_revision' && k !== 'operation_id');
    if (!changedFields.length) {
      throw new D1AdminConflict(400, 'EMPTY_DETAILS_UPDATE', '請至少指定一個欲修改的欄位');
    }

    const fingerprint = await sha256Hex({ kind: 'details', id, ...input });
    const replayed = await findExistingMutation(this.db, input.operation_id, {
      order_id: id,
      kind: 'details',
      actor,
      fingerprint,
    });
    if (replayed) return replayed;

    const order = await this.db.prepare(ORDER_READ_SQL).bind(id).first<OrderDbRow>();
    if (!order) throw new D1AdminConflict(404, 'ORDER_NOT_FOUND', '找不到指定訂單');
    if (order.order_type === 'legacy_import') {
      throw new D1AdminConflict(409, 'LEGACY_ORDER_READ_ONLY', '歷史匯入訂單不可修改');
    }
    if (order.lifecycle_state === 'archived') {
      throw new D1AdminConflict(409, 'ORDER_ARCHIVED', '訂單已封存，請先解除封存後再修改');
    }
    if (order.revision !== input.expected_revision) {
      throw new D1AdminConflict(409, 'STALE_ORDER', '訂單已被更新，請重新載入後再操作', {
        current_revision: order.revision,
      });
    }

    const nextPaymentMethod = (input.payment_method ?? order.payment_method).trim();
    if (order.order_type === 'reship' && nextPaymentMethod === '貨到付款') {
      throw new D1AdminConflict(400, 'RESHIP_COD_FORBIDDEN', '補寄單禁止使用貨到付款');
    }

    const nextDeliveryMethod = input.delivery_method ?? order.delivery_method;
    const nextStoreId = (input.store_id ?? order.store_id).trim();
    const nextStoreName = input.store_name ?? order.store_name;
    const nextStoreAddress = input.store_address ?? order.store_address;
    const nextAddress = replaceStoreIdAddress(
      nextDeliveryMethod,
      input.delivery_address ?? order.delivery_address,
      nextStoreId,
    );
    const nextDueDate = input.due_date === undefined ? order.due_date : input.due_date;
    const nextDeliveryTime = input.delivery_time ?? order.delivery_time;
    const nextCustomerName = (input.customer_name ?? order.customer_name).trim();
    const nextContactMethod = input.contact_method ?? order.contact_method;
    const nextSocialAccount = input.social_account ?? order.social_account;
    const nextCustomerNote = input.customer_note ?? order.customer_note;
    const nextAdminNote = input.admin_note ?? order.admin_note;

    let nextDisplayPhone = order.customer_phone;
    let nextNormalizedPhone = order.normalized_phone;
    let phoneChanged = false;
    if (input.customer_phone !== undefined) {
      try {
        nextNormalizedPhone = normalizePhoneIdentity(input.customer_phone);
      } catch (err) {
        if (err instanceof PhoneIdentityError) {
          throw new D1AdminConflict(400, err.code, err.message);
        }
        throw err;
      }
      nextDisplayPhone = cleanDisplayPhone(input.customer_phone);
      phoneChanged = nextNormalizedPhone !== order.normalized_phone;
    }

    const now = nowIso();
    const result: Record<string, unknown> = {
      success: true,
      id: order.id,
      order_number: order.order_number,
      revision: order.revision + 1,
      due_date: nextDueDate,
      changed_fields: changedFields,
      message: '訂單詳情已更新',
    };

    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO order_mutations(operation_id, order_id, kind, expected_revision, request_fingerprint, actor, result_json, created_at, guard)
           SELECT ?, ?, 'details', ?, ?, ?, ?, ?,
             CASE WHEN (SELECT revision FROM orders WHERE id = ?) = ? THEN 1 ELSE NULL END`,
        )
        .bind(
          input.operation_id,
          order.id,
          input.expected_revision,
          fingerprint,
          actor,
          JSON.stringify(result),
          now,
          order.id,
          input.expected_revision,
        ),
    ];

    if (phoneChanged && nextNormalizedPhone) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO customers(id, revision, normalized_phone, display_phone, latest_name, contact_method, social_account, created_at, updated_at)
             VALUES(?, 1, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(normalized_phone) DO UPDATE SET
               revision = customers.revision + 1,
               display_phone = excluded.display_phone,
               latest_name = excluded.latest_name,
               contact_method = CASE WHEN excluded.contact_method != '' THEN excluded.contact_method ELSE customers.contact_method END,
               social_account = CASE WHEN excluded.social_account != '' THEN excluded.social_account ELSE customers.social_account END,
               updated_at = excluded.updated_at`,
          )
          .bind(
            crypto.randomUUID(),
            nextNormalizedPhone,
            nextDisplayPhone,
            nextCustomerName,
            nextContactMethod,
            nextSocialAccount,
            now,
            now,
          ),
      );
    }

    const customerIdExpr = phoneChanged && nextNormalizedPhone
      ? '(SELECT id FROM customers WHERE normalized_phone = ?)'
      : '?';
    const customerIdBind = phoneChanged && nextNormalizedPhone ? nextNormalizedPhone : order.customer_id;

    statements.push(
      this.db
        .prepare(
          `UPDATE orders
           SET due_date = ?, delivery_method = ?, delivery_address = ?, delivery_time = ?,
               store_id = ?, store_name = ?, store_address = ?,
               customer_name = ?, customer_phone = ?, normalized_phone = ?,
               customer_id = ${customerIdExpr},
               contact_method = ?, social_account = ?, payment_method = ?,
               customer_note = ?, admin_note = ?,
               revision = revision + 1, updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          nextDueDate,
          nextDeliveryMethod,
          nextAddress,
          nextDeliveryTime,
          nextStoreId,
          nextStoreName,
          nextStoreAddress,
          nextCustomerName,
          nextDisplayPhone,
          nextNormalizedPhone,
          customerIdBind,
          nextContactMethod,
          nextSocialAccount,
          nextPaymentMethod,
          nextCustomerNote,
          nextAdminNote,
          now,
          order.id,
        ),
      // Strictly non-PII event payload: only field names and non-PII diffs (due_date, delivery_method).
      this.db
        .prepare(
          'INSERT INTO order_events(id, order_id, operation_id, event_type, actor, reason, changes_json, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          crypto.randomUUID(),
          order.id,
          input.operation_id,
          'details_updated',
          actor,
          '',
          JSON.stringify({
            changed_fields: changedFields,
            ...(input.due_date !== undefined ? { due_date: { from: order.due_date, to: nextDueDate } } : {}),
            ...(input.delivery_method !== undefined
              ? { delivery_method: { from: order.delivery_method, to: nextDeliveryMethod } }
              : {}),
            phone_relinked: phoneChanged,
          }),
          now,
        ),
      bumpSheetSyncStatement(this.db),
    );

    try {
      await this.db.batch(statements);
      return result;
    } catch (error) {
      let existing: Record<string, unknown> | null = null;
      try {
        existing = await findExistingMutation(this.db, input.operation_id, {
          order_id: order.id,
          kind: 'details',
          actor,
          fingerprint,
        });
      } catch (recheckErr) {
        if (recheckErr instanceof D1AdminConflict) throw recheckErr;
        throw new D1AdminConflict(503, 'ORDER_OPERATION_RESULT_UNKNOWN', '訂單詳情更新結果尚待確認，請稍後以相同操作識別重試');
      }
      if (existing) return existing;
      if (/NOT NULL constraint failed: order_mutations\.guard/.test(String(error))) {
        throw new D1AdminConflict(409, 'STALE_ORDER', '訂單已被其他操作更新，請重新載入後再試');
      }
      throw new D1AdminConflict(503, 'ORDER_OPERATION_RESULT_UNKNOWN', '訂單詳情更新暫時失敗，請稍後重試');
    }
  }
}
