import {
  D1AdminConflict,
  UUID_RE,
  bumpSheetSyncStatement,
  d1ArchiveBatchSchema,
  d1UnarchiveSchema,
  findExistingMutation,
  parseAdminInput,
  sha256Hex,
  type OrderDbRow,
} from './D1OrderSchemas';
import { D1OrderReshipService } from './D1OrderReshipService';

const nowIso = () => new Date().toISOString();

const ARCHIVABLE_STATUSES = new Set(['已出貨', '取消訂單']);
const UNSHIPPED_STATUSES = new Set(['訂單確認中', '已抄單']);

interface ArchiveStatusRow {
  id: string;
  order_number: string;
  revision: number;
  lifecycle_state: string;
  status: string;
  order_type: string;
}

export class D1OrderLifecycleService {
  private reshipService: D1OrderReshipService;

  constructor(private db: D1Database) {
    if (!db) throw new D1AdminConflict(503, 'ORDER_STORAGE_MISSING', '訂單資料庫尚未配置');
    this.reshipService = new D1OrderReshipService(db);
  }

  createReshipOrder(parentOrderId: string, raw: unknown, actor: string): Promise<Record<string, unknown>> {
    return this.reshipService.createReshipOrder(parentOrderId, raw, actor);
  }

  private async loadMissingDueDateOrders(): Promise<Array<{ id: string; order_number: string; status: string; created_at: string }>> {
    const res = await this.db
      .prepare(
        `SELECT id, order_number, status, created_at
         FROM orders
         WHERE lifecycle_state = 'active' AND due_date IS NULL
         ORDER BY created_at DESC, id DESC
         LIMIT 50`,
      )
      .all<{ id: string; order_number: string; status: string; created_at: string }>();
    return res.results;
  }

  private async loadOrderStatesByIds(ids: string[]): Promise<Map<string, ArchiveStatusRow>> {
    const map = new Map<string, ArchiveStatusRow>();
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const slots = chunk.map(() => '?').join(',');
      const res = await this.db
        .prepare(`SELECT id, order_number, revision, lifecycle_state, status, order_type FROM orders WHERE id IN (${slots})`)
        .bind(...chunk)
        .all<ArchiveStatusRow>();
      for (const row of res.results) map.set(row.id, row);
    }
    return map;
  }

  async archiveOrders(raw: unknown, actor: string): Promise<Record<string, unknown>> {
    const input = parseAdminInput(d1ArchiveBatchSchema, raw, 'INVALID_ARCHIVE_BATCH');
    const idSet = new Set<string>();
    for (const entry of input.orders) {
      if (idSet.has(entry.id)) {
        throw new D1AdminConflict(400, 'DUPLICATE_ORDER', '批次封存不可包含重複的訂單識別碼');
      }
      idSet.add(entry.id);
    }

    const fingerprint = await sha256Hex({ kind: 'batch_archive', ...input });
    const replayed = await findExistingMutation(this.db, input.operation_id, {
      order_id: null,
      kind: 'batch_archive',
      actor,
      fingerprint,
    });
    if (replayed) {
      return { ...replayed, missing_due_date_orders: await this.loadMissingDueDateOrders() };
    }

    const states = await this.loadOrderStatesByIds(input.orders.map((o) => o.id));
    const missingIds: string[] = [];
    const skippedUnshippedIds: string[] = [];
    const conflicts: Array<Record<string, unknown>> = [];
    const targets: Array<{ id: string; expected_revision: number }> = [];

    for (const entry of input.orders) {
      const row = states.get(entry.id);
      if (!row) {
        missingIds.push(entry.id);
        continue;
      }
      if (row.lifecycle_state === 'active' && UNSHIPPED_STATUSES.has(row.status)) {
        skippedUnshippedIds.push(entry.id);
        continue;
      }
      if (row.lifecycle_state !== 'active') {
        conflicts.push({
          id: entry.id,
          reason: 'ALREADY_ARCHIVED',
          lifecycle_state: row.lifecycle_state,
          current_revision: row.revision,
        });
        continue;
      }
      if (!ARCHIVABLE_STATUSES.has(row.status)) {
        conflicts.push({
          id: entry.id,
          reason: 'STATUS_NOT_ARCHIVABLE',
          status: row.status,
          current_revision: row.revision,
        });
        continue;
      }
      if (row.revision !== entry.expected_revision) {
        conflicts.push({
          id: entry.id,
          reason: 'REVISION_MISMATCH',
          expected_revision: entry.expected_revision,
          current_revision: row.revision,
        });
        continue;
      }
      targets.push(entry);
    }

    if (missingIds.length) {
      throw new D1AdminConflict(404, 'ORDER_NOT_FOUND', '批次中包含不存在的訂單', { missing_ids: missingIds });
    }
    if (conflicts.length) {
      throw new D1AdminConflict(409, 'ARCHIVE_BATCH_CONFLICT', '部分訂單版本或狀態不符，整批未執行封存', { conflicts });
    }

    if (!targets.length) {
      const missingDue = await this.loadMissingDueDateOrders();
      return {
        success: true,
        archived_ids: [],
        archived_count: 0,
        skipped_unshipped_ids: skippedUnshippedIds,
        missing_due_date_orders: missingDue,
        message: '所選訂單皆為未出貨狀態，未執行封存',
      };
    }

    const now = nowIso();
    const targetsJson = JSON.stringify(targets);
    const eventsPayload = targets.map((t) => ({ event_id: crypto.randomUUID(), order_id: t.id }));
    const result: Record<string, unknown> = {
      success: true,
      archived_ids: targets.map((t) => t.id),
      archived_count: targets.length,
      skipped_unshipped_ids: skippedUnshippedIds,
      message: `已封存 ${targets.length} 筆訂單`,
    };

    const statements: D1PreparedStatement[] = [
      // N5: atomic batch guard verifying every target matches (id, expected_revision, active, archivable status).
      this.db
        .prepare(
          `INSERT INTO order_mutations(operation_id, order_id, kind, expected_revision, request_fingerprint, actor, result_json, created_at, guard)
           SELECT ?, NULL, 'batch_archive', NULL, ?, ?, ?, ?,
             CASE WHEN (
               SELECT COUNT(*)
               FROM json_each(?) AS req
               JOIN orders o ON o.id = json_extract(req.value, '$.id')
               WHERE o.revision = json_extract(req.value, '$.expected_revision')
                 AND o.lifecycle_state = 'active'
                 AND o.status IN ('已出貨', '取消訂單')
             ) = json_array_length(?) THEN 1 ELSE NULL END`,
        )
        .bind(input.operation_id, fingerprint, actor, JSON.stringify(result), now, targetsJson, targetsJson),
      this.db
        .prepare(
          `UPDATE orders
           SET lifecycle_state = 'archived',
               archived_at = ?,
               archived_by = ?,
               revision = revision + 1,
               updated_at = ?
           WHERE id IN (SELECT json_extract(value, '$.id') FROM json_each(?))`,
        )
        .bind(now, actor, now, targetsJson),
      this.db
        .prepare(
          `INSERT INTO order_events(id, order_id, operation_id, event_type, actor, reason, changes_json, created_at)
           SELECT json_extract(value, '$.event_id'),
                  json_extract(value, '$.order_id'),
                  ?, 'archived', ?, ?, '{"lifecycle_state":{"from":"active","to":"archived"}}', ?
           FROM json_each(?)`,
        )
        .bind(input.operation_id, actor, input.reason.trim(), now, JSON.stringify(eventsPayload)),
      bumpSheetSyncStatement(this.db),
    ];

    try {
      await this.db.batch(statements);
    } catch (error) {
      let existing: Record<string, unknown> | null = null;
      try {
        existing = await findExistingMutation(this.db, input.operation_id, {
          order_id: null,
          kind: 'batch_archive',
          actor,
          fingerprint,
        });
      } catch (recheckErr) {
        if (recheckErr instanceof D1AdminConflict) throw recheckErr;
        throw new D1AdminConflict(503, 'ORDER_OPERATION_RESULT_UNKNOWN', '批次封存結果尚待確認，請以相同操作識別重試');
      }
      if (existing) {
        return { ...existing, missing_due_date_orders: await this.loadMissingDueDateOrders() };
      }
      if (/NOT NULL constraint failed: order_mutations\.guard/.test(String(error))) {
        const latest = await this.loadOrderStatesByIds(targets.map((t) => t.id));
        const liveConflicts = targets
          .map((t) => {
            const cur = latest.get(t.id);
            if (!cur || cur.revision !== t.expected_revision || cur.lifecycle_state !== 'active' || !ARCHIVABLE_STATUSES.has(cur.status)) {
              return {
                id: t.id,
                expected_revision: t.expected_revision,
                current_revision: cur?.revision ?? null,
                lifecycle_state: cur?.lifecycle_state ?? null,
                status: cur?.status ?? null,
              };
            }
            return null;
          })
          .filter(Boolean);
        throw new D1AdminConflict(409, 'ARCHIVE_BATCH_CONFLICT', '封存期間部分訂單已被更新，整批已原子回滾', {
          conflicts: liveConflicts,
        });
      }
      throw new D1AdminConflict(503, 'ORDER_OPERATION_RESULT_UNKNOWN', '批次封存暫時失敗，請稍後重試');
    }

    const missingDue = await this.loadMissingDueDateOrders();
    return { ...result, missing_due_date_orders: missingDue };
  }

  async unarchiveOrder(orderId: string, raw: unknown, actor: string): Promise<Record<string, unknown>> {
    const id = orderId.trim().toLowerCase();
    if (!UUID_RE.test(id)) throw new D1AdminConflict(400, 'INVALID_ORDER_ID', '訂單識別碼格式不正確');

    const input = parseAdminInput(d1UnarchiveSchema, raw, 'INVALID_UNARCHIVE_REQUEST');
    const fingerprint = await sha256Hex({ kind: 'unarchive', id, ...input });
    const replayed = await findExistingMutation(this.db, input.operation_id, {
      order_id: id,
      kind: 'unarchive',
      actor,
      fingerprint,
    });
    if (replayed) return replayed;

    const order = await this.db
      .prepare('SELECT id, order_number, revision, order_type, lifecycle_state FROM orders WHERE id = ?')
      .bind(id)
      .first<Pick<OrderDbRow, 'id' | 'order_number' | 'revision' | 'order_type' | 'lifecycle_state'>>();
    if (!order) throw new D1AdminConflict(404, 'ORDER_NOT_FOUND', '找不到指定訂單');
    if (order.order_type === 'legacy_import') {
      throw new D1AdminConflict(409, 'LEGACY_IMPORT_CANNOT_UNARCHIVE', '歷史匯入訂單不可解除封存回到當期列表');
    }
    if (order.lifecycle_state !== 'archived') {
      throw new D1AdminConflict(409, 'ORDER_NOT_ARCHIVED', '此訂單目前已在當期列表中');
    }
    if (order.revision !== input.expected_revision) {
      throw new D1AdminConflict(409, 'STALE_ORDER', '訂單已被更新，請重新載入後再操作', {
        current_revision: order.revision,
      });
    }

    const now = nowIso();
    const result: Record<string, unknown> = {
      success: true,
      id: order.id,
      order_number: order.order_number,
      lifecycle_state: 'active',
      revision: order.revision + 1,
      message: '已解除封存並恢復至當期列表',
    };

    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO order_mutations(operation_id, order_id, kind, expected_revision, request_fingerprint, actor, result_json, created_at, guard)
           SELECT ?, ?, 'unarchive', ?, ?, ?, ?, ?,
             CASE WHEN (
               SELECT COUNT(*) FROM orders
               WHERE id = ? AND revision = ? AND lifecycle_state = 'archived' AND order_type != 'legacy_import'
             ) = 1 THEN 1 ELSE NULL END`,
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
      this.db
        .prepare(
          `UPDATE orders
           SET lifecycle_state = 'active', archived_at = NULL, archived_by = NULL,
               revision = revision + 1, updated_at = ?
           WHERE id = ?`,
        )
        .bind(now, order.id),
      this.db
        .prepare(
          'INSERT INTO order_events(id, order_id, operation_id, event_type, actor, reason, changes_json, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          crypto.randomUUID(),
          order.id,
          input.operation_id,
          'unarchived',
          actor,
          input.reason.trim(),
          '{"lifecycle_state":{"from":"archived","to":"active"}}',
          now,
        ),
      bumpSheetSyncStatement(this.db),
    ];

    try {
      await this.db.batch(statements);
      return result;
    } catch (error) {
      let existing: Record<string, unknown> | null = null;
      try {
        existing = await findExistingMutation(this.db, input.operation_id, {
          order_id: order.id,
          kind: 'unarchive',
          actor,
          fingerprint,
        });
      } catch (recheckErr) {
        if (recheckErr instanceof D1AdminConflict) throw recheckErr;
        throw new D1AdminConflict(503, 'ORDER_OPERATION_RESULT_UNKNOWN', '解除封存結果尚待確認，請以相同操作識別重試');
      }
      if (existing) return existing;
      if (/NOT NULL constraint failed: order_mutations\.guard/.test(String(error))) {
        throw new D1AdminConflict(409, 'STALE_ORDER', '訂單已被其他操作更新，請重新載入後再試');
      }
      throw new D1AdminConflict(503, 'ORDER_OPERATION_RESULT_UNKNOWN', '解除封存暫時失敗，請稍後重試');
    }
  }
}
