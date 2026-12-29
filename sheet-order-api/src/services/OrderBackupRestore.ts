import {
  AUTHORITATIVE_BACKUP_TABLES,
  BACKUP_TABLE_COLUMNS,
  backupSha256Hex,
  backupUtf8Bytes,
  emptyBackupRowCounts,
  type AuthoritativeBackupTable,
  type BackupD1Database,
  type BackupManifest,
  type BackupR2Bucket,
} from './OrderBackupService';

export interface RedactionReplayEntry {
  order_id?: string | null;
  customer_id?: string | null;
  redacted_at: string;
}

export interface RestoreOrderBackupOptions {
  verifyOnly?: boolean;
  expectedManifestSha256?: string;
  redactionReplayList?: ReadonlyArray<RedactionReplayEntry>;
}

export interface RestoreOrderBackupResult {
  run_id: string;
  snapshot_revision: string;
  verified_shards: number;
  restored_rows: Record<AuthoritativeBackupTable, number>;
  redactions_applied: number;
  deleted_orphan_customers: number;
}

const REDACTED_MARKER = '[已去識別化]';

async function insertTableRows(
  db: BackupD1Database,
  table: AuthoritativeBackupTable,
  rows: Record<string, unknown>[],
): Promise<void> {
  if (!rows.length) return;
  const cols = BACKUP_TABLE_COLUMNS[table];
  const placeholders = cols.map(() => '?').join(',');
  const sql = `INSERT INTO ${table}(${cols.join(',')}) VALUES(${placeholders})`;

  // Self-referencing FK safety for orders: insert root rows before child reship rows.
  let orderedRows = rows;
  if (table === 'orders') {
    const roots = rows.filter((r) => r.parent_order_id === null || r.parent_order_id === undefined);
    const children = rows.filter((r) => r.parent_order_id !== null && r.parent_order_id !== undefined);
    orderedRows = [...roots, ...children];
  }

  const chunkSize = 25;
  for (let i = 0; i < orderedRows.length; i += chunkSize) {
    const chunk = orderedRows.slice(i, i + chunkSize);
    await db.batch(
      chunk.map((row) => db.prepare(sql).bind(...cols.map((c) => (row[c] === undefined ? null : row[c])))),
    );
  }
}

async function applyRedactionReplay(
  db: BackupD1Database,
  entries: ReadonlyArray<RedactionReplayEntry>,
): Promise<{ redactionsApplied: number; deletedOrphanCustomers: number }> {
  let redactionsApplied = 0;
  let deletedOrphanCustomers = 0;
  const candidateCustomerIds = new Set<string>();

  for (const entry of entries) {
    if (entry.order_id) {
      const existing = await db.prepare('SELECT customer_id FROM orders WHERE id = ?')
        .bind(entry.order_id).first<{ customer_id: string | null }>();
      if (existing) {
        if (existing.customer_id) candidateCustomerIds.add(existing.customer_id);
        await db.prepare(
          `UPDATE orders SET
            customer_id = NULL, customer_name = ?, customer_phone = ?, normalized_phone = NULL,
            delivery_address = '', store_id = '', store_name = '', store_address = '',
            contact_method = '', social_account = '', customer_note = '', admin_note = '',
            legacy_raw_json = NULL, updated_at = ?
           WHERE id = ?`,
        ).bind(REDACTED_MARKER, REDACTED_MARKER, entry.redacted_at, entry.order_id).run();
        redactionsApplied++;
      }
    }
    if (entry.customer_id) candidateCustomerIds.add(entry.customer_id);
  }

  for (const customerId of candidateCustomerIds) {
    const remaining = await db.prepare('SELECT COUNT(*) AS cnt FROM orders WHERE customer_id = ?')
      .bind(customerId).first<{ cnt: number }>();
    if ((remaining?.cnt ?? 0) === 0) {
      const del = await db.prepare('DELETE FROM customers WHERE id = ?').bind(customerId).run();
      if ((del.meta?.changes ?? 0) > 0) deletedOrphanCustomers++;
    }
  }

  return { redactionsApplied, deletedOrphanCustomers };
}

/**
 * Verifies every shard's SHA-256 and byte length from R2, optionally restores all 12 authoritative
 * tables into a clean migrated database, and replays any N11 redaction list before opening service.
 */
export async function restoreOrderBackup(
  db: BackupD1Database,
  bucket: BackupR2Bucket,
  manifestKey: string,
  options: RestoreOrderBackupOptions = {},
): Promise<RestoreOrderBackupResult> {
  const manifestObj = await bucket.get(manifestKey);
  if (!manifestObj) throw new Error(`BACKUP_MANIFEST_NOT_FOUND: ${manifestKey}`);
  const manifestText = await manifestObj.text();
  if (options.expectedManifestSha256) {
    const actualManifestHash = await backupSha256Hex(manifestText);
    if (actualManifestHash !== options.expectedManifestSha256) {
      throw new Error(`BACKUP_INTEGRITY_ERROR: manifest sha256 mismatch (${actualManifestHash})`);
    }
  }

  const manifest = JSON.parse(manifestText) as BackupManifest;
  if (manifest.version !== 1 || !Array.isArray(manifest.shards)) {
    throw new Error('BACKUP_INTEGRITY_ERROR: unsupported manifest format');
  }

  const allowedSet = new Set<string>(AUTHORITATIVE_BACKUP_TABLES);
  for (const table of manifest.tables ?? []) {
    if (!allowedSet.has(table)) throw new Error(`BACKUP_INTEGRITY_ERROR: unexpected table ${table}`);
  }

  const rowsByTable = new Map<AuthoritativeBackupTable, Record<string, unknown>[]>();
  for (const table of AUTHORITATIVE_BACKUP_TABLES) rowsByTable.set(table, []);

  for (const shard of manifest.shards) {
    if (!allowedSet.has(shard.table)) {
      throw new Error(`BACKUP_INTEGRITY_ERROR: unexpected shard table ${shard.table}`);
    }
    const obj = await bucket.get(shard.key);
    if (!obj) throw new Error(`BACKUP_INTEGRITY_ERROR: missing shard ${shard.key}`);
    const content = await obj.text();
    const actualBytes = backupUtf8Bytes(content);
    const actualHash = await backupSha256Hex(content);
    if (actualBytes !== shard.bytes || actualHash !== shard.sha256) {
      throw new Error(`BACKUP_INTEGRITY_ERROR: shard ${shard.key} checksum or size mismatch`);
    }

    const lines = content.split('\n').filter((line) => line.length > 0);
    if (lines.length !== shard.rows) {
      throw new Error(`BACKUP_INTEGRITY_ERROR: shard ${shard.key} row count mismatch (${lines.length} vs ${shard.rows})`);
    }
    const target = rowsByTable.get(shard.table)!;
    for (const line of lines) target.push(JSON.parse(line) as Record<string, unknown>);
  }

  const restoredRows = emptyBackupRowCounts();
  for (const table of AUTHORITATIVE_BACKUP_TABLES) {
    const rows = rowsByTable.get(table)!;
    const expectedCount = manifest.row_counts[table] ?? 0;
    if (rows.length !== expectedCount) {
      throw new Error(`BACKUP_INTEGRITY_ERROR: table ${table} total row count mismatch (${rows.length} vs ${expectedCount})`);
    }
    restoredRows[table] = rows.length;
  }

  let redactionsApplied = 0;
  let deletedOrphanCustomers = 0;
  if (!options.verifyOnly) {
    for (const table of AUTHORITATIVE_BACKUP_TABLES) {
      await insertTableRows(db, table, rowsByTable.get(table)!);
    }
    if (options.redactionReplayList?.length) {
      const replay = await applyRedactionReplay(db, options.redactionReplayList);
      redactionsApplied = replay.redactionsApplied;
      deletedOrphanCustomers = replay.deletedOrphanCustomers;
    }
  }

  return {
    run_id: manifest.run_id,
    snapshot_revision: manifest.snapshot_revision,
    verified_shards: manifest.shards.length,
    restored_rows: restoredRows,
    redactions_applied: redactionsApplied,
    deleted_orphan_customers: deletedOrphanCustomers,
  };
}
