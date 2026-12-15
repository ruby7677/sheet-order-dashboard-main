import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { adminFetch } from '@/services/adminApi';
import CvsStoresPage from '../CvsStoresPage';

vi.mock('@/services/adminApi', () => ({ adminFetch: vi.fn() }));

const baseStatus = {
  ok: true,
  current_sha256: 'a'.repeat(64),
  current_rows: 6500,
  current_bytes: 1024,
  applied_version: '20261208030000-0a1b2c',
  source_sha256: null,
  applied_sha256: null,
  backup_id: null,
  applied_at_utc: '2026-12-08T03:00:00Z',
  externally_modified: false,
  status_message: '',
};

function mockApi(status: Record<string, unknown>) {
  vi.mocked(adminFetch).mockImplementation(async (input: RequestInfo | URL) => {
    const body = String(input).startsWith('/stores/sync') ? { success: true, data: status } : { success: true, versions: [] };
    return { ok: true, status: 200, json: async () => body } as Response;
  });
}

describe('CvsStoresPage 自動套用結果', () => {
  beforeEach(() => vi.mocked(adminFetch).mockReset());
  afterEach(cleanup);

  it('沒有 auto_result（舊版回應）時不顯示自動檢查資訊', async () => {
    mockApi(baseStatus);
    render(<CvsStoresPage />);
    await screen.findByText('6,500 筆');
    expect(screen.queryByText(/最近自動檢查/)).toBeNull();
    expect(screen.queryByText(/自動套用未完成/)).toBeNull();
  });

  it.each(['APPLIED', 'UP_TO_DATE'])('%s 只顯示最近自動檢查時間，不顯示警告', async (code) => {
    mockApi({ ...baseStatus, auto_result: { checked_at_utc: '2026-12-15T20:00:00Z', version: null, code, message: '正常' } });
    render(<CvsStoresPage />);
    await screen.findByText(/最近自動檢查：/);
    expect(screen.queryByText(/自動套用未完成/)).toBeNull();
  });

  it.each(['SHRINK_BLOCKED', 'LATEST_UNAVAILABLE', 'SOMETHING_NEW'])('%s 顯示自動套用未完成與原因', async (code) => {
    mockApi({
      ...baseStatus,
      auto_result: { checked_at_utc: '2026-12-15T20:00:00Z', version: '20261215000000-abcdef', code, message: '門市數量縮水' },
    });
    render(<CvsStoresPage />);
    await screen.findByText(/最近自動檢查：/);
    expect(await screen.findByText('自動套用未完成：門市數量縮水')).toBeTruthy();
  });
});
