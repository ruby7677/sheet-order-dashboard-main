import type { Context } from 'hono';
import {
  GoogleSheetsMirrorClient,
  SheetsMirrorTransportError,
  resolveMirrorSheetName,
  type MirrorSheetNameEnv,
  type SheetsMirrorTransport,
} from '../services/SheetsMirrorClient';
import { SheetsMirrorService } from '../services/SheetsMirrorService';
import { runOrderBackup } from '../services/OrderBackupService';

// P1-1: Cloudflare Cron uses 1-7 or SUN-SAT for day-of-week (never 0).
export const DEFAULT_WEEKLY_BACKUP_CRON = '0 19 * * SUN';
export const DEFAULT_MIRROR_CRON = '* * * * *';

export interface MirrorAndCronBindings extends MirrorSheetNameEnv {
  CATALOG_DB: D1Database;
  ORDERS_D1_ENABLED?: string;
  SHEETS_MIRROR_ENABLED?: string;
  SHEETS_MIRROR_CRON?: string;
  GOOGLE_SERVICE_ACCOUNT_KEY?: string;
  ORDER_BACKUPS?: R2Bucket;
  ORDER_BACKUPS_BUCKET_NAME?: string;
  WEEKLY_BACKUP_CRON?: string;
  WEEKLY_BACKUP_IN_MIRROR_CRON?: string;
}

type MirrorContext = Context<{ Bindings: MirrorAndCronBindings }>;

function buildMirrorService(env: MirrorAndCronBindings, transport?: SheetsMirrorTransport): SheetsMirrorService {
  const sheetName = resolveMirrorSheetName(env);
  if (transport) return new SheetsMirrorService(env.CATALOG_DB, transport, sheetName);
  if (!env.GOOGLE_SERVICE_ACCOUNT_KEY || !env.GOOGLE_SHEET_ID) {
    throw new SheetsMirrorTransportError(503, 'MIRROR_CONFIG_MISSING', 'Google Sheets 鏡像憑證或試算表 ID 尚未配置');
  }
  const client = new GoogleSheetsMirrorClient(env.GOOGLE_SERVICE_ACCOUNT_KEY, env.GOOGLE_SHEET_ID);
  return new SheetsMirrorService(env.CATALOG_DB, client, sheetName);
}

export async function getSheetsMirrorStatus(c: MirrorContext): Promise<Response> {
  if (c.env.ORDERS_D1_ENABLED !== '1') {
    return c.json({ success: false, code: 'D1_ORDERS_NOT_ENABLED', message: 'D1 訂單管理模式尚未啟用' }, 503);
  }
  try {
    const svc = new SheetsMirrorService(c.env.CATALOG_DB);
    const data = await svc.getStatus();
    c.header('Cache-Control', 'no-store');
    return c.json({
      success: true,
      enabled: c.env.SHEETS_MIRROR_ENABLED === '1',
      data,
    });
  } catch {
    console.error('sheets_mirror_status_failed');
    return c.json({ success: false, code: 'MIRROR_STATUS_UNAVAILABLE', message: '無法讀取 Sheets 鏡像狀態' }, 503);
  }
}

export async function triggerSheetsMirrorSync(c: MirrorContext): Promise<Response> {
  if (c.env.ORDERS_D1_ENABLED !== '1') {
    return c.json({ success: false, code: 'D1_ORDERS_NOT_ENABLED', message: 'D1 訂單管理模式尚未啟用' }, 503);
  }
  if (c.env.SHEETS_MIRROR_ENABLED !== '1') {
    return c.json({ success: false, code: 'SHEETS_MIRROR_DISABLED', message: 'Google Sheets 單向鏡像尚未啟用' }, 503);
  }
  try {
    const svc = buildMirrorService(c.env);
    const result = await svc.sync({ manual: true });
    c.header('Cache-Control', 'no-store');
    if (result.status === 'skipped' && (result.reason === 'LEASE_HELD' || result.reason === 'LEASE_LOST')) {
      return c.json(
        { success: false, code: 'MIRROR_SYNC_IN_PROGRESS', message: '另一筆鏡像同步正在進行中，請稍候再試', data: result },
        409,
      );
    }
    if (result.status === 'failed') {
      const status = result.http_status === 429 ? 429 : result.http_status === 409 ? 409 : 503;
      return c.json(
        { success: false, code: result.code || 'SHEETS_MIRROR_FAILED', message: 'Google Sheets 鏡像同步失敗，已排入退避重試', data: result },
        status,
      );
    }
    return c.json({ success: true, data: result, message: 'Google Sheets 當期訂單鏡像已更新' });
  } catch (error) {
    if (error instanceof SheetsMirrorTransportError) {
      const status = error.httpStatus === 429 ? 429 : 503;
      return c.json({ success: false, code: error.code, message: error.message }, status);
    }
    console.error('sheets_mirror_manual_sync_failed');
    return c.json({ success: false, code: 'SHEETS_MIRROR_FAILED', message: 'Google Sheets 鏡像同步暫時無法完成' }, 503);
  }
}

export interface ScheduledDispatchResult {
  mirror?: Record<string, unknown>;
  backup?: Record<string, unknown>;
  backup_skipped?: string;
  unknown_cron?: string;
}

const WEEKLY_WINDOW_UTC_DAY = 0; // Sunday
const WEEKLY_WINDOW_UTC_HOUR = 19; // 19:00 UTC = Monday 03:00 Asia/Taipei
const WEEKLY_WINDOW_MINUTES = 15;
const RUNNING_LOCK_WINDOW_MS = 10 * 60 * 1000;
const WEEKLY_LOCK_IDENTITY = 'system:weekly_backup';
const WEEKLY_LOCK_BUCKET = 'weekly_backup_lock';
const WEEKLY_LOCK_TTL_SECONDS = 10 * 60;

async function executeWeeklyBackup(
  cron: string,
  env: MirrorAndCronBindings,
  options: { now?: Date; onAfterBackupTable?: (table: string, attempt: number) => Promise<void> },
): Promise<Record<string, unknown>> {
  // P1-3 & P2-5: missing R2 binding or bucket name must log and throw so weekly backup never fails silently.
  if (!env.ORDER_BACKUPS) {
    console.error(JSON.stringify({ event: 'weekly_order_backup_missing_binding', cron }));
    throw new Error('WEEKLY_BACKUP_BUCKET_MISSING');
  }
  const bucketName = (env.ORDER_BACKUPS_BUCKET_NAME || '').trim();
  if (!bucketName) {
    console.error(JSON.stringify({ event: 'weekly_order_backup_bucket_name_missing', cron }));
    throw new Error('ORDER_BACKUPS_BUCKET_NAME_REQUIRED');
  }
  try {
    const backup = await runOrderBackup(env.CATALOG_DB, env.ORDER_BACKUPS, {
      scope: 'weekly_full',
      now: options.now,
      bucketName,
      ...(options.onAfterBackupTable ? { onAfterTableExport: options.onAfterBackupTable as never } : {}),
    });
    if (!backup.success) {
      console.error(JSON.stringify({
        event: 'weekly_order_backup_failed',
        run_id: backup.run_id,
        attempts: backup.attempts,
        error: (backup.error_message || 'WEEKLY_BACKUP_FAILED').slice(0, 200),
      }));
      throw new Error(backup.error_message || 'WEEKLY_BACKUP_FAILED');
    }
    return {
      success: backup.success,
      run_id: backup.run_id,
      shard_count: backup.shard_count,
      size_bytes: backup.size_bytes,
      attempts: backup.attempts,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error(JSON.stringify({ event: 'weekly_order_backup_error', message: msg.slice(0, 200) }));
    throw error;
  }
}

function isInWeeklyBackupWindow(now: Date): boolean {
  return (
    now.getUTCDay() === WEEKLY_WINDOW_UTC_DAY
    && now.getUTCHours() === WEEKLY_WINDOW_UTC_HOUR
    && now.getUTCMinutes() < WEEKLY_WINDOW_MINUTES
  );
}

async function hasWeeklyBackupCompletedOrRunning(db: D1Database, now: Date): Promise<boolean> {
  const sundayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)).toISOString();
  const runningCutoff = new Date(now.getTime() - RUNNING_LOCK_WINDOW_MS).toISOString();
  const existing = await db
    .prepare(
      `SELECT id FROM backup_runs
       WHERE scope = 'weekly_full'
         AND ((status = 'completed' AND created_at >= ?) OR (status = 'running' AND created_at >= ?))
       LIMIT 1`,
    )
    .bind(sundayStart, runningCutoff)
    .first<{ id: string }>();
  return Boolean(existing);
}

async function tryClaimWeeklyBackupLease(db: D1Database, now: Date): Promise<{ windowStart: number; leaseUntil: number } | null> {
  const windowStart = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0) / 1000);
  const nowSec = Math.floor(now.getTime() / 1000);
  const leaseUntil = nowSec + WEEKLY_LOCK_TTL_SECONDS;
  await db
    .prepare(
      `INSERT OR IGNORE INTO admin_request_limits(identity, bucket, window_start, count)
       VALUES (?, ?, ?, 0)`,
    )
    .bind(WEEKLY_LOCK_IDENTITY, WEEKLY_LOCK_BUCKET, windowStart)
    .run();
  const res = await db
    .prepare(
      `UPDATE admin_request_limits
       SET count = ?
       WHERE identity = ? AND bucket = ? AND window_start = ? AND count < ?`,
    )
    .bind(leaseUntil, WEEKLY_LOCK_IDENTITY, WEEKLY_LOCK_BUCKET, windowStart, nowSec)
    .run();
  return Number(res.meta?.changes ?? 0) === 1 ? { windowStart, leaseUntil } : null;
}

async function releaseWeeklyBackupLease(db: D1Database, lease: { windowStart: number; leaseUntil: number }): Promise<void> {
  try {
    await db
      .prepare(
        `UPDATE admin_request_limits
         SET count = 0
         WHERE identity = ? AND bucket = ? AND window_start = ? AND count = ?`,
      )
      .bind(WEEKLY_LOCK_IDENTITY, WEEKLY_LOCK_BUCKET, lease.windowStart, lease.leaseUntil)
      .run();
  } catch {
    // Best-effort lease release; TTL still bounds the lock duration.
  }
}

/**
 * Worker Cron entrypoint: strictly routes weekly R2 backup and mirror ticks by cron expression.
 * When WEEKLY_BACKUP_IN_MIRROR_CRON='1' (single-cron Free-plan mode), also triggers the weekly R2 backup
 * during Sunday 19:00-19:14 UTC with D1 backup_runs + atomic lease deduplication so it runs at most once per week.
 * Logs structured non-PII errors on all failures and throws on weekly backup failure so Cron alerts surface.
 */
export async function runScheduledJobs(
  event: { cron: string; scheduledTime?: number },
  env: MirrorAndCronBindings,
  options: { mirrorTransport?: SheetsMirrorTransport; now?: Date; onAfterBackupTable?: (table: string, attempt: number) => Promise<void> } = {},
): Promise<ScheduledDispatchResult> {
  const result: ScheduledDispatchResult = {};
  if (env.ORDERS_D1_ENABLED !== '1') return result;

  const cron = (event.cron || '').trim();
  const weeklyCron = (env.WEEKLY_BACKUP_CRON || DEFAULT_WEEKLY_BACKUP_CRON).trim();
  const mirrorCron = (env.SHEETS_MIRROR_CRON || DEFAULT_MIRROR_CRON).trim();

  if (cron === weeklyCron && weeklyCron !== mirrorCron) {
    result.backup = await executeWeeklyBackup(cron, env, options);
    return result;
  }

  if (cron === mirrorCron) {
    if (env.SHEETS_MIRROR_ENABLED === '1') {
      try {
        const svc = buildMirrorService(env, options.mirrorTransport);
        const syncResult = await svc.sync({ manual: false, now: options.now });
        if (syncResult.status === 'failed') {
          console.error(JSON.stringify({
            event: 'sheets_mirror_cron_failed',
            code: syncResult.code || 'SHEETS_MIRROR_FAILED',
            http_status: syncResult.http_status ?? 503,
            consecutive_failures: syncResult.consecutive_failures ?? 0,
            next_retry_at: syncResult.next_retry_at ?? null,
          }));
        }
        result.mirror = { ...syncResult };
      } catch (error) {
        const code = error instanceof SheetsMirrorTransportError ? error.code : 'SHEETS_MIRROR_CRON_FAILED';
        console.error(JSON.stringify({ event: 'sheets_mirror_cron_failed', code }));
        result.mirror = { status: 'failed', code };
      }
    }

    if (env.WEEKLY_BACKUP_IN_MIRROR_CRON === '1') {
      const now = options.now ?? (typeof event.scheduledTime === 'number' ? new Date(event.scheduledTime) : new Date());
      if (isInWeeklyBackupWindow(now)) {
        const alreadyHandled = await hasWeeklyBackupCompletedOrRunning(env.CATALOG_DB, now);
        if (alreadyHandled) {
          result.backup_skipped = 'ALREADY_DONE_OR_RUNNING_THIS_WEEK';
        } else {
          const lease = await tryClaimWeeklyBackupLease(env.CATALOG_DB, now);
          if (!lease) {
            result.backup_skipped = 'ALREADY_DONE_OR_RUNNING_THIS_WEEK';
          } else {
            try {
              result.backup = await executeWeeklyBackup(cron, env, { ...options, now });
            } catch (error) {
              await releaseWeeklyBackupLease(env.CATALOG_DB, lease);
              throw error;
            }
          }
        }
      }
    }

    return result;
  }

  // P1-1: never silently fall through unknown cron expressions into mirror sync.
  console.error(JSON.stringify({ event: 'scheduled_unknown_cron', cron }));
  result.unknown_cron = cron;
  return result;
}
