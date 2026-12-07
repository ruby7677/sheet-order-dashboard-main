import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adminFetch } from '@/services/adminApi';
import { fetchOfficialStores } from './cvsStoresService';

vi.mock('@/services/adminApi', () => ({ adminFetch: vi.fn() }));

describe('fetchOfficialStores', () => {
  beforeEach(() => vi.mocked(adminFetch).mockReset());

  it('登入過期（opaqueredirect）時整趟停下，不重試也不續抓其他縣市', async () => {
    vi.mocked(adminFetch).mockResolvedValue({ type: 'opaqueredirect', status: 0, ok: false } as Response);
    await expect(fetchOfficialStores({ cities: ['台北市', '新北市'] })).rejects.toMatchObject({ status: 401 });
    expect(adminFetch).toHaveBeenCalledTimes(1);
  });

  it('中止後不再送出任何請求', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      fetchOfficialStores({ cities: ['台北市', '新北市'], signal: controller.signal }),
    ).rejects.toMatchObject({ status: 403 });
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
