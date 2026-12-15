import { adminFetch } from '@/services/adminApi';
import { planStoreUpload as rawPlanStoreUpload } from '@/lib/cvsStores/cvs-stores-data.js';
import {
  downloadCsv as rawDownloadCsv,
  prepareSharedCsv as rawPrepareSharedCsv,
} from '@/lib/cvsStores/cvs-stores-shared.js';

export class StoresApiError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'StoresApiError';
    this.status = status;
    this.code = code;
  }
}

export interface SharedStoreVersion {
  version: string;
  source: string;
  fetched_at: string;
  count: number;
  sha256: string;
  size: number;
}

export interface SaveSharedStoreResult {
  success: boolean;
  version: string;
  count: number;
  sha256: string;
  fetched_at: string;
}

export interface StoreAutoSyncResult {
  checked_at_utc: string;
  version: string | null;
  /** APPLIED、UP_TO_DATE 以外皆代表被擋或失敗（如 SHRINK_BLOCKED、LATEST_UNAVAILABLE） */
  code: string;
  message: string;
}

export interface StoreSyncStatus {
  ok: boolean;
  current_sha256: string | null;
  current_rows: number;
  current_bytes: number;
  applied_version: string | null;
  source_sha256: string | null;
  applied_sha256: string | null;
  backup_id: string | null;
  applied_at_utc: string | null;
  externally_modified: boolean;
  status_message: string;
  auto_result?: StoreAutoSyncResult | null;
}

export interface StoreSyncPreviewPerCity {
  city: string;
  before: number;
  after: number;
}

export interface StoreSyncPreview {
  ok: boolean;
  code?: string;
  message?: string;
  blockers?: string[];
  before_total: number;
  after_total: number;
  added_count: number;
  removed_count: number;
  changed_count: number;
  per_city: StoreSyncPreviewPerCity[];
  added_samples: unknown[];
  removed_samples: unknown[];
  changed_samples: unknown[];
  version: string;
  source_sha256: string;
  candidate_sha256?: string;
  current_sha256?: string;
  rewrote_store_suffix?: boolean;
}

export interface StoreSyncApplyResult {
  ok: boolean;
  code: string;
  message?: string;
  blockers?: string[];
  warning?: string;
  backup_id?: string | null;
  applied_version?: string;
  applied_at_utc?: string;
}

export interface PlanStoreUploadResult {
  total: number;
  beforeTotal: number;
  skipped: number;
  duplicates: string[];
  missing: string[];
  shrink: number;
  blockers: string[];
}

export interface PrepareSharedCsvResult {
  ok: boolean;
  csv: string;
  rows: number;
  blockers: string[];
}

interface ApiEnvelope<T> {
  success?: boolean;
  message?: string;
  error?: string;
  code?: string;
  data?: T;
  versions?: SharedStoreVersion[];
}

async function readJsonSafe<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchSharedStoreVersions(): Promise<SharedStoreVersion[]> {
  const response = await adminFetch('/stores/shared');
  const payload = await readJsonSafe<ApiEnvelope<never>>(response);
  if (!response.ok || !payload?.success) {
    throw new StoresApiError(
      payload?.message || `讀取共享版本失敗（HTTP ${response.status}）`,
      response.status,
      payload?.code,
    );
  }
  return Array.isArray(payload.versions) ? payload.versions : [];
}

export async function saveSharedStoreCsv(
  csv: string,
  fetchedAtIso?: string,
): Promise<SaveSharedStoreResult> {
  const headers: Record<string, string> = {
    'Content-Type': 'text/csv; charset=utf-8',
  };
  if (fetchedAtIso) {
    headers['X-Store-Fetched-At'] = fetchedAtIso;
  }
  const response = await adminFetch('/stores/shared', {
    method: 'POST',
    headers,
    body: csv,
  });
  const payload = await readJsonSafe<(SaveSharedStoreResult & { message?: string; code?: string })>(response);
  if (!response.ok || !payload?.success) {
    throw new StoresApiError(
      payload?.message || `儲存到共享區失敗（HTTP ${response.status}）`,
      response.status,
      payload?.code,
    );
  }
  return payload;
}

export async function fetchStoreSyncStatus(): Promise<StoreSyncStatus> {
  const response = await adminFetch('/stores/sync');
  const payload = await readJsonSafe<ApiEnvelope<StoreSyncStatus>>(response);
  if (!response.ok || !payload?.success || !payload.data) {
    throw new StoresApiError(
      payload?.message || `讀取門市同步狀態失敗（HTTP ${response.status}）`,
      response.status,
      payload?.code,
    );
  }
  return payload.data;
}

export async function fetchStoreSyncPreview(version: string): Promise<StoreSyncPreview> {
  const response = await adminFetch(`/stores/sync/preview?version=${encodeURIComponent(version)}`);
  const payload = await readJsonSafe<ApiEnvelope<StoreSyncPreview>>(response);
  if (!response.ok || !payload?.success || !payload.data) {
    throw new StoresApiError(
      payload?.message || `預覽差異失敗（HTTP ${response.status}）`,
      response.status,
      payload?.code,
    );
  }
  return payload.data;
}

export async function applyStoreSync(
  version: string,
  expectedSha256: string,
): Promise<StoreSyncApplyResult> {
  const response = await adminFetch('/stores/sync/apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version, expected_sha256: expectedSha256 }),
  });
  const payload = await readJsonSafe<ApiEnvelope<StoreSyncApplyResult>>(response);
  if (!response.ok || !payload?.success || !payload.data) {
    throw new StoresApiError(
      payload?.message || `套用門市資料失敗（HTTP ${response.status}）`,
      response.status,
      payload?.code,
    );
  }
  return payload.data;
}

export function downloadCsv(csv: string, fileName: string): void {
  rawDownloadCsv(csv, fileName);
}

export function validateAndPrepareStoreCsv(csvText: string): {
  plan: PlanStoreUploadResult | null;
  prepared: PrepareSharedCsvResult;
} {
  try {
    const plan = rawPlanStoreUpload(csvText, {}) as PlanStoreUploadResult;
    const prepared = rawPrepareSharedCsv(csvText, plan) as PrepareSharedCsvResult;
    return { plan, prepared };
  } catch (error) {
    const message = error instanceof Error ? error.message : '門市 CSV 格式檢查失敗';
    return {
      plan: null,
      prepared: { ok: false, csv: '', rows: 0, blockers: [message] },
    };
  }
}

export function formatSharedSourceLabel(source: string): string {
  if (source === 'lopokao') return '本站 (lopokao)';
  if (source === 'chaoji') return '潮吉 (chaoji)';
  return source || '未知來源';
}

export function formatStoreDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString('zh-TW', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatSampleValue(sample: unknown): string {
  if (sample === null || sample === undefined) return '';
  if (typeof sample === 'string') return sample;
  if (typeof sample === 'number' || typeof sample === 'boolean') return String(sample);
  if (Array.isArray(sample)) {
    return sample.map(formatSampleValue).filter(Boolean).join(' / ');
  }
  if (typeof sample === 'object') {
    const entries = Object.entries(sample as Record<string, unknown>)
      .filter(([, value]) => value !== null && value !== undefined && value !== '')
      .map(([key, value]) => {
        const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
        return `${key}: ${text}`;
      });
    return entries.join('，') || JSON.stringify(sample);
  }
  return String(sample);
}
