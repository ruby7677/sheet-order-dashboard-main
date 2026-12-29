export interface BackupD1Statement {
  bind(...values: unknown[]): BackupD1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success?: boolean; meta?: { changes?: number } }>;
}

export interface BackupD1Database {
  prepare(query: string): BackupD1Statement;
  batch<T = unknown>(statements: BackupD1Statement[]): Promise<Array<{ results?: T[]; success?: boolean; meta?: { changes?: number } }>>;
}

export interface BackupR2ObjectBody {
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface BackupR2Bucket {
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    options?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> },
  ): Promise<unknown>;
  get(key: string): Promise<BackupR2ObjectBody | null>;
  delete?(keys: string | string[]): Promise<void>;
}

/**
 * All 12 authoritative tables in strict parent-before-child FK order.
 * Intentionally excludes operational/ephemeral tables: sheet_sync_state, backup_runs,
 * order_write_lease, and admin_request_limits.
 */
export const AUTHORITATIVE_BACKUP_TABLES = [
  'catalog_state',
  'catalog_mutations',
  'stock_reservations',
  'order_operations',
  'order_operation_effects',
  'order_inventory',
  'customers',
  'order_number_sequences',
  'orders',
  'order_items',
  'order_mutations',
  'order_events',
] as const;

export type AuthoritativeBackupTable = (typeof AUTHORITATIVE_BACKUP_TABLES)[number];

export const BACKUP_TABLE_COLUMNS: Record<AuthoritativeBackupTable, readonly string[]> = {
  catalog_state: ['id', 'revision', 'payload', 'updated_at', 'write_ready'],
  catalog_mutations: ['id', 'expected_revision', 'payload', 'kind', 'actor', 'details', 'created_at', 'guard'],
  stock_reservations: ['id', 'fingerprint', 'quantities', 'snapshot', 'state', 'created_at', 'updated_at'],
  order_operations: ['id', 'order_id', 'expected_hash', 'fingerprint', 'actor', 'kind', 'before_fields', 'after_fields', 'phase', 'result', 'created_at', 'updated_at'],
  order_operation_effects: ['operation_id', 'effect', 'actor', 'reason', 'created_at'],
  order_inventory: ['order_id', 'proof', 'updated_at'],
  customers: ['id', 'revision', 'normalized_phone', 'display_phone', 'latest_name', 'contact_method', 'social_account', 'line_user_id', 'tags', 'internal_note', 'created_at', 'updated_at'],
  order_number_sequences: ['day_key', 'last_seq', 'updated_at'],
  orders: [
    'id', 'order_number', 'legacy_order_number', 'revision', 'customer_id', 'parent_order_id',
    'order_type', 'source', 'inventory_authority', 'lifecycle_state', 'archived_at', 'archived_by',
    'status', 'payment_method', 'payment_status', 'amount_state', 'subtotal_cents', 'shipping_cents',
    'adjustment_cents', 'total_cents', 'due_date', 'legacy_due_date_raw', 'delivery_method',
    'delivery_address', 'delivery_time', 'store_id', 'store_name', 'store_address', 'customer_name',
    'customer_phone', 'normalized_phone', 'contact_method', 'social_account', 'customer_note',
    'admin_note', 'items_summary', 'legacy_unparsed', 'has_shipped', 'stock_restored',
    'request_fingerprint', 'legacy_import_key', 'legacy_raw_json', 'created_at_precision',
    'created_at', 'updated_at',
  ],
  order_items: ['id', 'order_id', 'product_id', 'product_name', 'unit_price_cents', 'quantity', 'allocated_quantity', 'sort_order'],
  order_mutations: ['operation_id', 'order_id', 'kind', 'expected_revision', 'request_fingerprint', 'actor', 'result_json', 'created_at', 'guard'],
  order_events: ['id', 'order_id', 'operation_id', 'event_type', 'actor', 'reason', 'changes_json', 'created_at'],
};

export interface BackupShardInfo {
  table: AuthoritativeBackupTable;
  part: number;
  key: string;
  rows: number;
  bytes: number;
  sha256: string;
}

export interface BackupManifest {
  version: 1;
  run_id: string;
  scope: 'weekly_full' | 'manual_full' | 'pre_migration';
  created_at: string;
  snapshot_revision: string;
  tables: AuthoritativeBackupTable[];
  row_counts: Record<AuthoritativeBackupTable, number>;
  shard_count: number;
  total_shard_bytes: number;
  shards: BackupShardInfo[];
}

export interface RunOrderBackupOptions {
  scope?: 'weekly_full' | 'manual_full' | 'pre_migration';
  now?: Date;
  maxShardBytes?: number;
  pageSize?: number;
  maxRetries?: number;
  bucketName?: string;
  onAfterTableExport?: (table: AuthoritativeBackupTable, attempt: number) => Promise<void>;
}

export interface RunOrderBackupResult {
  success: boolean;
  run_id: string;
  attempts: number;
  backup_key: string;
  manifest_key: string;
  snapshot_revision_before: string;
  snapshot_revision_after: string;
  shard_count: number;
  size_bytes: number;
  sha256: string;
  row_counts: Record<AuthoritativeBackupTable, number>;
  error_message?: string;
}

const DEFAULT_MAX_SHARD_BYTES = 5 * 1024 * 1024;
const DEFAULT_PAGE_SIZE = 200;
const DEFAULT_MAX_RETRIES = 3;
const encoder = new TextEncoder();

export async function backupSha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function backupUtf8Bytes(text: string): number {
  return encoder.encode(text).byteLength;
}

export function emptyBackupRowCounts(): Record<AuthoritativeBackupTable, number> {
  const counts = {} as Record<AuthoritativeBackupTable, number>;
  for (const table of AUTHORITATIVE_BACKUP_TABLES) counts[table] = 0;
  return counts;
}

function isoYearAndWeek(date: Date): { year: string; week: string } {
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: String(utc.getUTCFullYear()), week: String(weekNo).padStart(2, '0') };
}

function assertPrivateBucketName(bucketName?: string): void {
  if (!bucketName) return;
  if (/product[-_]?images/i.test(bucketName)) {
    throw new Error(`FORBIDDEN_PUBLIC_BACKUP_BUCKET: ${bucketName} must not be used for ORDER_BACKUPS`);
  }
}

async function cleanupR2Keys(bucket: BackupR2Bucket, keys: string[]): Promise<void> {
  if (!keys.length || typeof bucket.delete !== 'function') return;
  try {
    await bucket.delete(keys);
  } catch {
    // Best-effort cleanup of abandoned shards; manifest is never written on failed runs.
  }
}

/**
 * Computes a deterministic cross-table revision stamp across all 12 authoritative tables
 * in a single D1 batch (atomic snapshot read), excluding sheet_sync_state and backup_runs.
 */
export async function computeSnapshotRevision(db: BackupD1Database): Promise<string> {
  const results = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT COALESCE(MAX(revision), 0) AS rev, COALESCE(MAX(updated_at), '') AS ts, COUNT(*) AS cnt FROM catalog_state"),
    db.prepare('SELECT COUNT(*) AS cnt, COALESCE(MAX(rowid), 0) AS max_rid FROM catalog_mutations'),
    db.prepare("SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at), '') AS ts FROM stock_reservations"),
    db.prepare("SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at), '') AS ts FROM order_operations"),
    db.prepare("SELECT COUNT(*) AS cnt, COALESCE(MAX(created_at), '') AS ts FROM order_operation_effects"),
    db.prepare("SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at), '') AS ts FROM order_inventory"),
    db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(revision), 0) AS rev_sum, COALESCE(MAX(updated_at), '') AS ts FROM customers"),
    db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(last_seq), 0) AS seq_sum, COALESCE(MAX(updated_at), '') AS ts FROM order_number_sequences"),
    db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(revision), 0) AS rev_sum, COALESCE(MAX(updated_at), '') AS ts FROM orders"),
    db.prepare('SELECT COUNT(*) AS cnt, COALESCE(MAX(id), 0) AS max_id, COALESCE(SUM(quantity), 0) AS qty_sum FROM order_items'),
    db.prepare('SELECT COUNT(*) AS cnt, COALESCE(MAX(rowid), 0) AS max_rid FROM order_mutations'),
    db.prepare('SELECT COUNT(*) AS cnt, COALESCE(MAX(rowid), 0) AS max_rid FROM order_events'),
  ]);
  const summary = results.map((r) => (r.results?.[0] ? { ...r.results[0] } : {}));
  return backupSha256Hex(JSON.stringify(summary));
}

export async function runOrderBackup(
  db: BackupD1Database,
  bucket: BackupR2Bucket,
  options: RunOrderBackupOptions = {},
): Promise<RunOrderBackupResult> {
  assertPrivateBucketName(options.bucketName);
  const scope = options.scope ?? 'weekly_full';
  const maxShardBytes = Math.max(256, options.maxShardBytes ?? DEFAULT_MAX_SHARD_BYTES);
  const pageSize = Math.max(1, Math.min(1000, options.pageSize ?? DEFAULT_PAGE_SIZE));
  const maxRetries = Math.max(1, Math.min(5, options.maxRetries ?? DEFAULT_MAX_RETRIES));
  const baseDate = options.now ?? new Date();
  const { year, week } = isoYearAndWeek(baseDate);

  let lastResult: RunOrderBackupResult | null = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const runId = crypto.randomUUID();
    const prefix = `backups/${year}/${week}/${runId}`;
    const backupKey = `${prefix}/`;
    const manifestKey = `${prefix}/manifest.json`;
    const createdAt = (options.now ?? new Date()).toISOString();
    const revBefore = await computeSnapshotRevision(db);
    const rowCounts = emptyBackupRowCounts();
    const shards: BackupShardInfo[] = [];
    const uploadedKeys: string[] = [];

    await db.prepare(
      `INSERT INTO backup_runs(
        id, backup_key, manifest_key, scope, status, shard_count, row_counts_json,
        snapshot_revision_before, snapshot_revision_after, size_bytes, sha256, error_message, created_at, finished_at
      ) VALUES(?, ?, ?, ?, 'running', 0, '{}', ?, '', 0, '', '', ?, NULL)`,
    ).bind(runId, backupKey, manifestKey, scope, revBefore, createdAt).run();

    try {
      for (const table of AUTHORITATIVE_BACKUP_TABLES) {
        let lastRowId = 0;
        let part = 0;
        let buf = '';
        let bufBytes = 0;
        let bufRows = 0;

        const flushShard = async (): Promise<void> => {
          if (bufRows === 0) return;
          part++;
          const key = `${prefix}/${table}-${String(part).padStart(4, '0')}.ndjson`;
          const digest = await backupSha256Hex(buf);
          await bucket.put(key, buf, {
            httpMetadata: { contentType: 'application/x-ndjson; charset=utf-8' },
            customMetadata: { run_id: runId, table, part: String(part), sha256: digest },
          });
          uploadedKeys.push(key);
          shards.push({ table, part, key, rows: bufRows, bytes: bufBytes, sha256: digest });
          buf = '';
          bufBytes = 0;
          bufRows = 0;
        };

        while (true) {
          const page = await db.prepare(
            `SELECT rowid AS __backup_rowid__, * FROM ${table} WHERE rowid > ? ORDER BY rowid ASC LIMIT ?`,
          ).bind(lastRowId, pageSize).all<Record<string, unknown>>();
          const rows = page.results ?? [];
          if (!rows.length) break;

          for (const rawRow of rows) {
            const rid = Number(rawRow.__backup_rowid__);
            if (Number.isFinite(rid)) lastRowId = rid;
            const clean: Record<string, unknown> = {};
            for (const col of BACKUP_TABLE_COLUMNS[table]) clean[col] = rawRow[col] ?? null;
            const line = `${JSON.stringify(clean)}\n`;
            const lineBytes = backupUtf8Bytes(line);

            if (bufRows > 0 && bufBytes + lineBytes > maxShardBytes) {
              await flushShard();
            }
            buf += line;
            bufBytes += lineBytes;
            bufRows++;
            rowCounts[table]++;
          }

          if (rows.length < pageSize) break;
        }

        await flushShard();
        if (options.onAfterTableExport) await options.onAfterTableExport(table, attempt);
      }

      const revAfter = await computeSnapshotRevision(db);
      const finishedAt = new Date().toISOString();

      if (revAfter !== revBefore) {
        await cleanupR2Keys(bucket, uploadedKeys);
        const errMsg = `SNAPSHOT_REVISION_DRIFT: attempt ${attempt}/${maxRetries} saw concurrent write`;
        await db.prepare(
          `UPDATE backup_runs SET status='failed', shard_count=?, row_counts_json=?,
            snapshot_revision_after=?, size_bytes=0, sha256='', error_message=?, finished_at=?
           WHERE id=?`,
        ).bind(shards.length, JSON.stringify(rowCounts), revAfter, errMsg, finishedAt, runId).run();

        lastResult = {
          success: false,
          run_id: runId,
          attempts: attempt,
          backup_key: backupKey,
          manifest_key: manifestKey,
          snapshot_revision_before: revBefore,
          snapshot_revision_after: revAfter,
          shard_count: shards.length,
          size_bytes: 0,
          sha256: '',
          row_counts: rowCounts,
          error_message: errMsg,
        };
        continue;
      }

      const totalShardBytes = shards.reduce((sum, s) => sum + s.bytes, 0);
      const manifest: BackupManifest = {
        version: 1,
        run_id: runId,
        scope,
        created_at: createdAt,
        snapshot_revision: revAfter,
        tables: [...AUTHORITATIVE_BACKUP_TABLES],
        row_counts: rowCounts,
        shard_count: shards.length,
        total_shard_bytes: totalShardBytes,
        shards,
      };
      const manifestJson = JSON.stringify(manifest, null, 2);
      const manifestBytes = backupUtf8Bytes(manifestJson);
      const manifestSha256 = await backupSha256Hex(manifestJson);
      const totalBytes = totalShardBytes + manifestBytes;

      await bucket.put(manifestKey, manifestJson, {
        httpMetadata: { contentType: 'application/json; charset=utf-8' },
        customMetadata: { run_id: runId, sha256: manifestSha256 },
      });

      await db.prepare(
        `UPDATE backup_runs SET status='completed', shard_count=?, row_counts_json=?,
          snapshot_revision_after=?, size_bytes=?, sha256=?, error_message='', finished_at=?
         WHERE id=?`,
      ).bind(shards.length, JSON.stringify(rowCounts), revAfter, totalBytes, manifestSha256, finishedAt, runId).run();

      return {
        success: true,
        run_id: runId,
        attempts: attempt,
        backup_key: backupKey,
        manifest_key: manifestKey,
        snapshot_revision_before: revBefore,
        snapshot_revision_after: revAfter,
        shard_count: shards.length,
        size_bytes: totalBytes,
        sha256: manifestSha256,
        row_counts: rowCounts,
      };
    } catch (error) {
      await cleanupR2Keys(bucket, uploadedKeys);
      const msg = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      await db.prepare(
        `UPDATE backup_runs SET status='failed', error_message=?, finished_at=? WHERE id=?`,
      ).bind(msg, new Date().toISOString(), runId).run();
      throw error;
    }
  }

  return lastResult!;
}

export {
  restoreOrderBackup,
  type RedactionReplayEntry,
  type RestoreOrderBackupOptions,
  type RestoreOrderBackupResult,
} from './OrderBackupRestore';
