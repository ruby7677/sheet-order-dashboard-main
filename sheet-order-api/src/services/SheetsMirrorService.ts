import { ApiError } from '../types';
import { SHEET1_HEADERS, formatTaipeiTimestamp } from './EmergencySheetExport';
import { replaceStoreIdAddress } from './D1OrderSchemas';
import {
  SheetsMirrorTransportError,
  type MirrorCellValue,
  type SheetsMirrorTransport,
} from './SheetsMirrorClient';

export const MIRROR_FIXED_MIN_ROWS = 2000;
export const MIRROR_COLUMN_COUNT = 18;
export const MIRROR_LEASE_MS = 60_000;
export const MIRROR_FORCED_FULL_SYNC_MS = 60 * 60 * 1000;
export const MIRROR_BASE_BACKOFF_SEC = 30;
export const MIRROR_429_MIN_BACKOFF_SEC = 60;
export const MIRROR_MAX_BACKOFF_SEC = 1800;

const SAFE_API_ERROR_CODES = new Map<string, string>([
  ['AUTH_FAILED', 'Google OAuth 認證失敗，請檢查服務帳戶憑證'],
  ['ENV_VAR_MISSING', 'Google 服務帳戶環境變數未設定'],
  ['INVALID_KEY_TYPE', 'Google 服務帳戶金鑰型別錯誤'],
  ['JSON_PARSE_ERROR', 'Google 服務帳戶金鑰 JSON 格式錯誤'],
  ['INVALID_SERVICE_ACCOUNT_KEY', 'Google 服務帳戶金鑰無效'],
  ['INVALID_SPREADSHEET_ID', 'Google 試算表 ID 無效'],
  ['TOKEN_ERROR', '無法取得 Google OAuth 存取權杖'],
]);

interface SyncStateRow {
  id: number;
  desired_version: number;
  synced_version: number;
  lease_token: string | null;
  lease_until: string | null;
  last_row_count: number;
  last_synced_at: string | null;
  last_forced_full_sync_at: string | null;
  last_attempt_at: string | null;
  next_retry_at: string | null;
  consecutive_failures: number;
  last_error: string;
}

interface MirrorOrderRecord {
  id: string;
  order_number: string;
  legacy_order_number: string;
  parent_order_id: string | null;
  parent_order_number: string | null;
  order_type: 'normal' | 'reship' | 'legacy_import';
  status: string;
  payment_method: string;
  payment_status: string;
  total_cents: number | null;
  due_date: string | null;
  legacy_due_date_raw: string;
  delivery_method: string;
  delivery_address: string;
  delivery_time: string;
  store_id: string;
  customer_name: string;
  customer_phone: string;
  contact_method: string;
  social_account: string;
  customer_note: string;
  admin_note: string;
  items_summary: string;
  created_at_precision: 'ms' | 'second' | 'date_only' | 'unknown';
  created_at: string;
}

interface MirrorItemRecord {
  order_id: string;
  product_name: string;
  quantity: number;
}

export interface MirrorStatusView {
  desired_version: number;
  synced_version: number;
  pending: boolean;
  lease_active: boolean;
  lease_until: string | null;
  last_row_count: number;
  last_synced_at: string | null;
  last_forced_full_sync_at: string | null;
  last_attempt_at: string | null;
  next_retry_at: string | null;
  consecutive_failures: number;
  last_error: string;
}

export interface MirrorSyncOptions {
  manual?: boolean;
  now?: Date;
  forcedFullSyncIntervalMs?: number;
  leaseMs?: number;
}

export interface MirrorSyncResult {
  status: 'synced' | 'skipped' | 'failed';
  reason?: 'UP_TO_DATE' | 'LEASE_HELD' | 'BACKOFF_ACTIVE' | 'LEASE_LOST';
  desired_version: number;
  synced_version: number;
  row_count?: number;
  target_row_count?: number;
  forced_full_sync?: boolean;
  synced_at?: string;
  http_status?: number;
  code?: string;
  next_retry_at?: string | null;
  consecutive_failures?: number;
  last_error?: string;
}

const str = (v: unknown): MirrorCellValue => ({ stringValue: String(v ?? '') });
const numOrEmpty = (cents: number | null | undefined): MirrorCellValue =>
  typeof cents === 'number' && Number.isFinite(cents)
    ? { numberValue: cents / 100 }
    : { stringValue: '' };

function cleanMirrorPhone(raw: string): string {
  return String(raw ?? '').trim().replace(/^'+/, '');
}

function buildMirrorNote(order: MirrorOrderRecord): string {
  const parts: string[] = [];
  if (order.order_type === 'reship') {
    const ref = order.parent_order_number || order.parent_order_id || '';
    const tag = ref ? `[補寄原單:${ref}]` : '[補寄單]';
    if (!order.admin_note.includes(tag) && !order.customer_note.includes(tag)) parts.push(tag);
  }
  if (order.customer_note.trim()) parts.push(order.customer_note.trim());
  if (order.admin_note.trim()) {
    parts.push(order.customer_note.trim() ? `[管理] ${order.admin_note.trim()}` : order.admin_note.trim());
  }
  return parts.join(' | ');
}

function computeBackoffSeconds(nextFailureCount: number, isRateLimited: boolean, retryAfterSeconds?: number): number {
  const exp = MIRROR_BASE_BACKOFF_SEC * (2 ** Math.min(6, Math.max(0, nextFailureCount - 1)));
  let seconds = Math.min(MIRROR_MAX_BACKOFF_SEC, exp);
  if (isRateLimited) seconds = Math.max(MIRROR_429_MIN_BACKOFF_SEC, seconds);
  // P2-3: honor Retry-After verbatim when Google requests longer than MIRROR_MAX_BACKOFF_SEC.
  if (typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    seconds = Math.max(seconds, retryAfterSeconds);
  }
  return seconds;
}

function safeErrorSummary(error: unknown): { httpStatus: number; code: string; summary: string; retryAfter?: number } {
  if (error instanceof SheetsMirrorTransportError) {
    return {
      httpStatus: error.httpStatus,
      code: error.code,
      summary: `${error.code}: ${error.message}`.slice(0, 500),
      retryAfter: error.retryAfterSeconds,
    };
  }
  // P2-4: preserve allowlisted OAuth/key ApiError codes without leaking raw secret-bearing messages.
  if (error instanceof ApiError && error.code && SAFE_API_ERROR_CODES.has(error.code)) {
    const safeMsg = SAFE_API_ERROR_CODES.get(error.code)!;
    return {
      httpStatus: error.statusCode === 401 ? 503 : error.statusCode,
      code: error.code,
      summary: `${error.code}: ${safeMsg}`.slice(0, 500),
    };
  }
  return {
    httpStatus: 503,
    code: 'SHEETS_MIRROR_FAILED',
    summary: 'SHEETS_MIRROR_FAILED: Google Sheets 鏡像同步發生未預期錯誤',
  };
}

export class SheetsMirrorService {
  constructor(
    private db: D1Database,
    private transport?: SheetsMirrorTransport,
    private sheetName = '當期訂單',
  ) {}

  private async ensureStateRow(): Promise<void> {
    await this.db.prepare('INSERT OR IGNORE INTO sheet_sync_state(id) VALUES(1)').run();
  }

  private async readState(): Promise<SyncStateRow> {
    const row = await this.db
      .prepare(
        `SELECT id, desired_version, synced_version, lease_token, lease_until,
                last_row_count, last_synced_at, last_forced_full_sync_at,
                last_attempt_at, next_retry_at, consecutive_failures, last_error
         FROM sheet_sync_state WHERE id = 1`,
      )
      .first<SyncStateRow>();
    if (!row) {
      return {
        id: 1,
        desired_version: 0,
        synced_version: 0,
        lease_token: null,
        lease_until: null,
        last_row_count: 0,
        last_synced_at: null,
        last_forced_full_sync_at: null,
        last_attempt_at: null,
        next_retry_at: null,
        consecutive_failures: 0,
        last_error: '',
      };
    }
    return row;
  }

  async getStatus(now = new Date()): Promise<MirrorStatusView> {
    await this.ensureStateRow();
    const state = await this.readState();
    const nowIso = now.toISOString();
    return {
      desired_version: state.desired_version,
      synced_version: state.synced_version,
      pending: state.desired_version > state.synced_version,
      lease_active: Boolean(state.lease_token && state.lease_until && state.lease_until >= nowIso),
      lease_until: state.lease_until,
      last_row_count: state.last_row_count,
      last_synced_at: state.last_synced_at,
      last_forced_full_sync_at: state.last_forced_full_sync_at,
      last_attempt_at: state.last_attempt_at,
      next_retry_at: state.next_retry_at,
      consecutive_failures: state.consecutive_failures,
      last_error: state.last_error,
    };
  }

  private async loadActiveMirrorRows(): Promise<{ orderCount: number; sheetRows: MirrorCellValue[][] }> {
    const ordersRes = await this.db
      .prepare(
        `SELECT
           o.id, o.order_number, o.legacy_order_number, o.parent_order_id,
           p.order_number AS parent_order_number,
           o.order_type, o.status, o.payment_method, o.payment_status, o.total_cents,
           o.due_date, o.legacy_due_date_raw, o.delivery_method, o.delivery_address,
           o.delivery_time, o.store_id, o.customer_name, o.customer_phone,
           o.contact_method, o.social_account, o.customer_note, o.admin_note,
           o.items_summary, o.created_at_precision, o.created_at
         FROM orders o
         LEFT JOIN orders p ON p.id = o.parent_order_id
         WHERE o.lifecycle_state = 'active'
         ORDER BY (o.due_date IS NULL) ASC, o.due_date ASC, o.created_at ASC, o.id ASC`,
      )
      .all<MirrorOrderRecord>();

    const orders = ordersRes.results ?? [];
    const itemsByOrder = new Map<string, string[]>();
    for (let i = 0; i < orders.length; i += 50) {
      const chunk = orders.slice(i, i + 50).map((o) => o.id);
      const slots = chunk.map(() => '?').join(',');
      const itemsRes = await this.db
        .prepare(
          `SELECT order_id, product_name, quantity
           FROM order_items
           WHERE order_id IN (${slots})
           ORDER BY order_id, sort_order ASC, id ASC`,
        )
        .bind(...chunk)
        .all<MirrorItemRecord>();
      for (const item of itemsRes.results ?? []) {
        const list = itemsByOrder.get(item.order_id);
        if (list) list.push(`${item.product_name} x ${item.quantity}`);
        else itemsByOrder.set(item.order_id, [`${item.product_name} x ${item.quantity}`]);
      }
    }

    const headerRow: MirrorCellValue[] = SHEET1_HEADERS.map((h) => str(h));
    const dataRows: MirrorCellValue[][] = orders.map((order) => {
      const itemsList = itemsByOrder.get(order.id);
      const itemsText = itemsList?.length ? itemsList.join(', ') : (order.items_summary ?? '');
      const statusText = order.status === 'legacy_status_unknown' ? '' : order.status;
      const address = replaceStoreIdAddress(order.delivery_method, order.delivery_address, order.store_id);
      return [
        str(formatTaipeiTimestamp(order.created_at, order.created_at_precision)),
        str(order.customer_name),
        str(cleanMirrorPhone(order.customer_phone)),
        str(order.delivery_method),
        str(address),
        str(order.due_date ?? order.legacy_due_date_raw),
        str(order.delivery_time),
        str(buildMirrorNote(order)),
        str(itemsText),
        numOrEmpty(order.total_cents),
        str(order.contact_method),
        str(order.social_account),
        str(order.payment_method),
        str(order.legacy_order_number || order.order_number),
        str(statusText),
        str(order.payment_status),
        str(order.id),
        str(''),
      ];
    });

    return { orderCount: orders.length, sheetRows: [headerRow, ...dataRows] };
  }

  async sync(options: MirrorSyncOptions = {}): Promise<MirrorSyncResult> {
    if (!this.transport) {
      throw new SheetsMirrorTransportError(503, 'MIRROR_TRANSPORT_MISSING', 'Google Sheets 鏡像尚未設定憑證');
    }

    const manual = options.manual === true;
    const now = options.now ?? new Date();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const leaseMs = options.leaseMs ?? MIRROR_LEASE_MS;
    const leaseUntilIso = new Date(nowMs + leaseMs).toISOString();
    const forcedIntervalMs = options.forcedFullSyncIntervalMs ?? MIRROR_FORCED_FULL_SYNC_MS;

    await this.ensureStateRow();
    const before = await this.readState();
    const needsVersionSync = before.desired_version > before.synced_version;
    const forcedDue = !before.last_forced_full_sync_at
      || (nowMs - Date.parse(before.last_forced_full_sync_at) >= forcedIntervalMs);

    if (!manual && !needsVersionSync && !forcedDue) {
      return {
        status: 'skipped',
        reason: 'UP_TO_DATE',
        desired_version: before.desired_version,
        synced_version: before.synced_version,
      };
    }

    const leaseToken = crypto.randomUUID();
    const leaseStmt = manual
      ? this.db
          .prepare(
            `UPDATE sheet_sync_state
             SET lease_token = ?, lease_until = ?, last_attempt_at = ?
             WHERE id = 1
               AND (lease_until IS NULL OR lease_until < ?)`,
          )
          .bind(leaseToken, leaseUntilIso, nowIso, nowIso)
      : this.db
          .prepare(
            `UPDATE sheet_sync_state
             SET lease_token = ?, lease_until = ?, last_attempt_at = ?
             WHERE id = 1
               AND (lease_until IS NULL OR lease_until < ?)
               AND (next_retry_at IS NULL OR next_retry_at <= ?)`,
          )
          .bind(leaseToken, leaseUntilIso, nowIso, nowIso, nowIso);

    const leaseRes = await leaseStmt.run();
    const acquired = Number((leaseRes.meta as { changes?: number } | undefined)?.changes ?? 0) === 1;
    if (!acquired) {
      const current = await this.readState();
      const leaseActive = Boolean(current.lease_until && current.lease_until >= nowIso);
      return {
        status: 'skipped',
        reason: leaseActive ? 'LEASE_HELD' : 'BACKOFF_ACTIVE',
        desired_version: current.desired_version,
        synced_version: current.synced_version,
        next_retry_at: current.next_retry_at,
        consecutive_failures: current.consecutive_failures,
      };
    }

    const leasedState = await this.readState();
    const snapshotDesired = leasedState.desired_version;
    const isForced = manual || forcedDue;

    try {
      const { orderCount, sheetRows } = await this.loadActiveMirrorRows();
      const grid = await this.transport.getSheetGrid(this.sheetName);

      // P1-2: renew & verify lease ownership right before mutating Google Sheets so an expired run cannot overwrite newer data.
      const renewBaseMs = options.now ? options.now.getTime() : Date.now();
      const renewUntilIso = new Date(renewBaseMs + leaseMs).toISOString();
      const renewRes = await this.db
        .prepare('UPDATE sheet_sync_state SET lease_until = ? WHERE id = 1 AND lease_token = ?')
        .bind(renewUntilIso, leaseToken)
        .run();
      if (Number((renewRes.meta as { changes?: number } | undefined)?.changes ?? 0) !== 1) {
        const latest = await this.readState();
        return {
          status: 'skipped',
          reason: 'LEASE_LOST',
          desired_version: latest.desired_version,
          synced_version: latest.synced_version,
        };
      }

      // P2-1: clear every existing grid row without relying on last_row_count (Spec §7).
      const targetRowCount = Math.max(MIRROR_FIXED_MIN_ROWS, sheetRows.length, grid.rowCount);
      await this.transport.overwriteSheet({
        sheetId: grid.sheetId,
        currentRowCount: grid.rowCount,
        targetRowCount,
        currentColumnCount: grid.columnCount,
        columnCount: MIRROR_COLUMN_COUNT,
        rows: sheetRows,
      });

      const finishedIso = options.now ? options.now.toISOString() : new Date().toISOString();
      const commitRes = await this.db
        .prepare(
          `UPDATE sheet_sync_state
           SET synced_version = CASE WHEN synced_version < ? THEN ? ELSE synced_version END,
               lease_token = NULL,
               lease_until = NULL,
               last_row_count = ?,
               last_synced_at = ?,
               last_forced_full_sync_at = CASE WHEN ? = 1 THEN ? ELSE last_forced_full_sync_at END,
               next_retry_at = NULL,
               consecutive_failures = 0,
               last_error = ''
           WHERE id = 1 AND lease_token = ?`,
        )
        .bind(snapshotDesired, snapshotDesired, orderCount, finishedIso, isForced ? 1 : 0, finishedIso, leaseToken)
        .run();

      // P1-2: never report synced if another worker took over the lease during the remote write.
      if (Number((commitRes.meta as { changes?: number } | undefined)?.changes ?? 0) !== 1) {
        const latest = await this.readState();
        return {
          status: 'failed',
          reason: 'LEASE_LOST',
          code: 'LEASE_LOST',
          http_status: 409,
          desired_version: latest.desired_version,
          synced_version: latest.synced_version,
          last_error: 'LEASE_LOST: 鏡像同步期間租約已失效並由其他執行接管',
        };
      }

      return {
        status: 'synced',
        desired_version: snapshotDesired,
        synced_version: snapshotDesired,
        row_count: orderCount,
        target_row_count: targetRowCount,
        forced_full_sync: isForced,
        synced_at: finishedIso,
      };
    } catch (error) {
      const info = safeErrorSummary(error);
      const nextFailures = (leasedState.consecutive_failures || 0) + 1;
      const backoffSec = computeBackoffSeconds(nextFailures, info.httpStatus === 429, info.retryAfter);
      // P2-3: compute backoff from failure time rather than start time so a 25s timeout does not consume the backoff window.
      const failNowMs = options.now ? options.now.getTime() : Date.now();
      const nextRetryIso = new Date(failNowMs + backoffSec * 1000).toISOString();

      await this.db
        .prepare(
          `UPDATE sheet_sync_state
           SET lease_token = NULL,
               lease_until = NULL,
               consecutive_failures = ?,
               next_retry_at = ?,
               last_error = ?
           WHERE id = 1 AND lease_token = ?`,
        )
        .bind(nextFailures, nextRetryIso, info.summary, leaseToken)
        .run();

      return {
        status: 'failed',
        desired_version: snapshotDesired,
        synced_version: leasedState.synced_version,
        http_status: info.httpStatus,
        code: info.code,
        next_retry_at: nextRetryIso,
        consecutive_failures: nextFailures,
        last_error: info.summary,
      };
    }
  }
}
