const MAX_D1_CANDIDATES = 100;
const MAX_BACKFILL_PER_REQUEST = 3;

export interface CheckoutPendingCandidate {
  order_id?: unknown;
  primary_present?: unknown;
  phase?: unknown;
}

export interface DeletedJournalBackfillOptions {
  db: D1Database | undefined;
  items: ReadonlyArray<unknown>;
  close: (orderId: string) => Promise<void>;
  limit?: number;
}

export interface DeletedJournalBackfillResult {
  attempted: number;
  closed: number;
  refetch: boolean;
}

export function canAutoBackfillDeletedJournals(allowList: string | undefined, email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return (allowList || '').split(',').map(x => x.trim().toLowerCase()).includes(normalized);
}

export async function backfillDeletedJournals(options: DeletedJournalBackfillOptions): Promise<DeletedJournalBackfillResult> {
  const candidateIds: string[] = [];
  const seen = new Set<string>();
  for (const item of options.items) {
    if (!item || typeof item !== 'object') continue;
    const record = item as CheckoutPendingCandidate;
    if (record.primary_present !== false || record.phase !== 'order_written') continue;
    if (typeof record.order_id !== 'string' || !record.order_id) continue;
    if (!seen.has(record.order_id)) {
      seen.add(record.order_id);
      candidateIds.push(record.order_id);
      if (candidateIds.length >= MAX_D1_CANDIDATES) break;
    }
  }
  if (candidateIds.length === 0 || !options.db) {
    return { attempted: 0, closed: 0, refetch: false };
  }

  let matchedIds: string[] = [];
  try {
    const slots = candidateIds.map(() => '?').join(',');
    const rows = await options.db
      .prepare(`SELECT DISTINCT order_id FROM order_operations WHERE kind='delete' AND phase='completed' AND order_id IN (${slots})`)
      .bind(...candidateIds)
      .all<{ order_id: string }>();
    const completed = new Set((rows.results || []).map(row => row.order_id));
    matchedIds = candidateIds.filter(id => completed.has(id)).slice(0, options.limit ?? MAX_BACKFILL_PER_REQUEST);
  } catch {
    console.error('order_delete_journal_backfill_failed');
    return { attempted: 0, closed: 0, refetch: false };
  }

  if (matchedIds.length === 0) {
    return { attempted: 0, closed: 0, refetch: false };
  }

  let closed = 0;
  for (const orderId of matchedIds) {
    try {
      await options.close(orderId);
      closed += 1;
    } catch {
      console.error('order_delete_journal_backfill_failed');
    }
  }
  return { attempted: matchedIds.length, closed, refetch: closed > 0 };
}
