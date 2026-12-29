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
  unknown_cron?: string;
}

/**
 * Worker Cron entrypoint: strictly routes weekly R2 backup and mirror ticks by cron expression.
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

  if (cron === weeklyCron) {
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
      result.backup = {
        success: backup.success,
        run_id: backup.run_id,
        shard_count: backup.shard_count,
        size_bytes: backup.size_bytes,
        attempts: backup.attempts,
      };
      return result;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(JSON.stringify({ event: 'weekly_order_backup_error', message: msg.slice(0, 200) }));
      throw error;
    }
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
    return result;
  }

  // P1-1: never silently fall through unknown cron expressions into mirror sync.
  console.error(JSON.stringify({ event: 'scheduled_unknown_cron', cron }));
  result.unknown_cron = cron;
  return result;
}
