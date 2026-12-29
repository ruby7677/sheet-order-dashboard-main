import { GoogleSheetsService } from './GoogleSheetsService';

export type MirrorCellValue =
  | { stringValue: string }
  | { numberValue: number };

export interface SheetGridInfo {
  sheetId: number;
  rowCount: number;
  columnCount: number;
}

export interface OverwriteSheetRequest {
  sheetId: number;
  currentRowCount: number;
  targetRowCount: number;
  currentColumnCount: number;
  columnCount: number;
  rows: ReadonlyArray<ReadonlyArray<MirrorCellValue>>;
}

export interface SheetsMirrorTransport {
  getSheetGrid(sheetName: string): Promise<SheetGridInfo>;
  overwriteSheet(request: OverwriteSheetRequest): Promise<void>;
}

export class SheetsMirrorTransportError extends Error {
  constructor(
    public httpStatus: number,
    public code: string,
    message: string,
    public retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'SheetsMirrorTransportError';
  }
}

const SHEETS_API_TIMEOUT_MS = 25_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_RETRY_AFTER_SECONDS = 86_400;
const PRODUCTION_MIRROR_TAB = '當期訂單';
const TEST_MIRROR_TAB_RE = /^security_next_[a-z0-9_]{1,48}$/;

export interface MirrorSheetNameEnv {
  APP_ENV?: string;
  MIRROR_SHEET_NAME?: string;
  GOOGLE_SHEET_ID?: string;
  TEST_SHEET_ID?: string;
  PRODUCTION_SHEET_ID?: string;
  ORDER_SHEET_NAME?: string;
  CUSTOMER_SHEET_NAME?: string;
}

export function resolveMirrorSheetName(env: MirrorSheetNameEnv): string {
  const configured = (env.MIRROR_SHEET_NAME || '').trim();
  if (env.APP_ENV === 'production') {
    const name = configured || PRODUCTION_MIRROR_TAB;
    // P2-6: production mirror is strictly locked to the dedicated '當期訂單' tab.
    if (name !== PRODUCTION_MIRROR_TAB) {
      throw new SheetsMirrorTransportError(503, 'FORBIDDEN_MIRROR_SHEET_NAME', '正式環境鏡像分頁僅允許使用「當期訂單」');
    }
    return name;
  }

  // P2-6: non-production Cron/API must enforce isolated test spreadsheet & distinct tab name.
  if (
    !env.TEST_SHEET_ID
    || env.GOOGLE_SHEET_ID !== env.TEST_SHEET_ID
    || env.TEST_SHEET_ID === env.PRODUCTION_SHEET_ID
  ) {
    throw new SheetsMirrorTransportError(503, 'ISOLATED_TEST_SHEET_REQUIRED', '非正式環境必須使用隔離的測試試算表');
  }
  if (!configured || !TEST_MIRROR_TAB_RE.test(configured)) {
    throw new SheetsMirrorTransportError(503, 'TEST_MIRROR_SHEET_REQUIRED', '非正式環境必須設定獨立的 security_next_ 鏡像分頁名稱');
  }
  const orderTab = (env.ORDER_SHEET_NAME || '').trim();
  const customerTab = (env.CUSTOMER_SHEET_NAME || '').trim();
  if (configured === orderTab || configured === customerTab) {
    throw new SheetsMirrorTransportError(503, 'MIRROR_SHEET_NAME_CONFLICT', '鏡像分頁不可與訂單或客戶分頁同名');
  }
  return configured;
}

export function parseRetryAfter(header: string | null, nowMs = Date.now()): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) return Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(1, Number(trimmed)));
  const ts = Date.parse(trimmed);
  if (Number.isFinite(ts)) {
    const diffSec = Math.ceil((ts - nowMs) / 1000);
    if (diffSec > 0) return Math.min(MAX_RETRY_AFTER_SECONDS, diffSec);
  }
  return undefined;
}

function classifyNetworkOrTimeoutError(error: unknown): SheetsMirrorTransportError {
  if (error instanceof SheetsMirrorTransportError) return error;
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') {
    return new SheetsMirrorTransportError(504, 'SHEETS_TIMEOUT', 'Google Sheets 鏡像同步逾時（25 秒）');
  }
  return new SheetsMirrorTransportError(503, 'SHEETS_NETWORK_ERROR', 'Google Sheets 網路連線失敗');
}

export class GoogleSheetsMirrorClient extends GoogleSheetsService implements SheetsMirrorTransport {
  constructor(serviceAccountKey: string, private mirrorSpreadsheetId: string) {
    super(serviceAccountKey, mirrorSpreadsheetId);
  }

  private async requestJson<T>(path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
    const token = await this.getAccessToken();
    let response: Response;
    let rawBytes = new Uint8Array(0);
    // P2-2: cover both fetch() and response body streaming under the same timeout/network classification.
    try {
      response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${this.mirrorSpreadsheetId}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(SHEETS_API_TIMEOUT_MS),
      });

      const reader = response.body?.getReader();
      if (reader) {
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          total += next.value.byteLength;
          if (total > MAX_RESPONSE_BYTES) {
            await reader.cancel();
            throw new SheetsMirrorTransportError(503, 'SHEETS_RESPONSE_TOO_LARGE', 'Google Sheets 回應過大');
          }
          chunks.push(next.value);
        }
        rawBytes = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          rawBytes.set(chunk, offset);
          offset += chunk.length;
        }
      }
    } catch (error) {
      throw classifyNetworkOrTimeoutError(error);
    }

    if (!response.ok) {
      if (response.status === 401) this.invalidateAccessTokenCache();
      if (response.status === 429) {
        throw new SheetsMirrorTransportError(
          429,
          'SHEETS_RATE_LIMITED',
          'Google Sheets API 達到配額上限，已排入指數退避重試',
          parseRetryAfter(response.headers.get('Retry-After')),
        );
      }
      throw new SheetsMirrorTransportError(
        response.status >= 500 ? 503 : response.status,
        `SHEETS_HTTP_${response.status}`,
        `Google Sheets API 回應失敗（HTTP ${response.status}）`,
      );
    }

    if (!rawBytes.byteLength) return {} as T;
    try {
      return JSON.parse(new TextDecoder().decode(rawBytes)) as T;
    } catch {
      throw new SheetsMirrorTransportError(503, 'SHEETS_INVALID_JSON', 'Google Sheets 回應 JSON 解析失敗');
    }
  }

  async getSheetGrid(sheetName: string): Promise<SheetGridInfo> {
    const meta = await this.requestJson<{
      sheets?: Array<{
        properties?: {
          sheetId?: number;
          title?: string;
          gridProperties?: { rowCount?: number; columnCount?: number };
        };
      }>;
    }>('?fields=sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))', 'GET');

    const matches = (meta.sheets ?? []).filter((s) => s.properties?.title === sheetName);
    if (matches.length !== 1) {
      throw new SheetsMirrorTransportError(503, 'MIRROR_SHEET_MISSING', `找不到唯一的鏡像分頁：${sheetName}`);
    }
    const props = matches[0]!.properties!;
    if (!Number.isSafeInteger(props.sheetId) || props.sheetId! < 0) {
      throw new SheetsMirrorTransportError(503, 'MIRROR_SHEET_INVALID', '鏡像分頁 sheetId 不正確');
    }
    const rowCount = Number(props.gridProperties?.rowCount ?? 0);
    const columnCount = Number(props.gridProperties?.columnCount ?? 0);
    return {
      sheetId: props.sheetId!,
      rowCount: Number.isSafeInteger(rowCount) && rowCount >= 0 ? rowCount : 0,
      columnCount: Number.isSafeInteger(columnCount) && columnCount >= 0 ? columnCount : 0,
    };
  }

  async overwriteSheet(request: OverwriteSheetRequest): Promise<void> {
    const requests: Array<Record<string, unknown>> = [];
    if (request.currentRowCount < request.targetRowCount) {
      requests.push({
        appendDimension: {
          sheetId: request.sheetId,
          dimension: 'ROWS',
          length: request.targetRowCount - request.currentRowCount,
        },
      });
    }
    // P2-7: ensure target sheet has at least 18 columns before updateCells.
    if (request.currentColumnCount < request.columnCount) {
      requests.push({
        appendDimension: {
          sheetId: request.sheetId,
          dimension: 'COLUMNS',
          length: request.columnCount - request.currentColumnCount,
        },
      });
    }
    requests.push({
      updateCells: {
        range: {
          sheetId: request.sheetId,
          startRowIndex: 0,
          endRowIndex: request.targetRowCount,
          startColumnIndex: 0,
          endColumnIndex: request.columnCount,
        },
        rows: request.rows.map((row) => ({
          values: row.map((cell) => ({ userEnteredValue: cell })),
        })),
        fields: 'userEnteredValue',
      },
    });
    await this.requestJson(':batchUpdate', 'POST', { requests, includeSpreadsheetInResponse: false });
  }
}
