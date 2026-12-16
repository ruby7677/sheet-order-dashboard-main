import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { adminFetch, abortInFlightAdminReads } from '../adminApi';
import { buildDuplicatePhoneCounts, clearOrderCache, fetchOrders } from '../orderService';
import { clearCustomerCache, fetchCustomers } from '../customerService';
import { beginAnotherManualOrder, submitManualOrder } from '../manualOrderService';
import type { Order } from '@/types/order';

function ordersResponse(rows: Record<string, unknown>[], snapshotRevision = 'a'.repeat(64)): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      success: true,
      data: rows,
      pagination: { next_cursor: null, total: rows.length, page_size: 500, snapshot_revision: snapshotRevision },
    }),
  } as unknown as Response;
}

const sampleRows = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    orderNumber: 'ORD-1',
    customerName: '王小明',
    customerPhone: '0912-345-678',
    items: '原味蘿蔔糕 x 1',
    amount: '250',
    createdAt: '2026-12-10 10:00:00',
    dueDate: '2026-12-18',
    status: '訂單確認中',
    paymentStatus: '未收費',
    deliveryMethod: '宅配到府',
    deliveryAddress: '台北市中正區',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    orderNumber: 'ORD-2',
    customerName: '林小華',
    customerPhone: '+886912345678',
    items: '芋頭粿 x 1',
    amount: '350',
    createdAt: '2026-12-11 10:00:00',
    dueDate: '2026-12-19',
    status: '已出貨',
    paymentStatus: '已收費',
    deliveryMethod: '7-11 門市取貨',
    deliveryAddress: '門市 123456',
  },
];

beforeEach(() => {
  clearOrderCache();
  clearCustomerCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Phase 1B performance & safety guarantees', () => {
  it('deduplicates concurrent fetchOrders calls and reuses warm cache across filters', async () => {
    let resolveFetch!: (value: Response) => void;
    const mockFetch = vi.fn().mockReturnValueOnce(new Promise<Response>(r => { resolveFetch = r; }));
    vi.stubGlobal('fetch', mockFetch);

    const p1 = fetchOrders();
    const p2 = fetchOrders({ status: '已出貨' });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    resolveFetch(ordersResponse(sampleRows));
    const [all, shipped] = await Promise.all([p1, p2]);
    expect(all).toHaveLength(2);
    expect(shipped).toHaveLength(1);
    expect(shipped[0].orderNumber).toBe('ORD-2');

    // Subsequent filtered calls reuse warm memory cache with 0 extra network requests.
    const bySearch = await fetchOrders({ search: '王小明' });
    const byPayment = await fetchOrders({ paymentStatus: '未收費' });
    const byMethod = await fetchOrders({ deliveryMethod: '宅配到府' });
    expect(bySearch).toHaveLength(1);
    expect(byPayment).toHaveLength(1);
    expect(byMethod).toHaveLength(1);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('prevents a stale in-flight snapshot from poisoning orderCache after clearOrderCache', async () => {
    let resolveStale!: (value: Response) => void;
    const mockFetch = vi.fn()
      .mockReturnValueOnce(new Promise<Response>(r => { resolveStale = r; }))
      .mockResolvedValueOnce(ordersResponse(sampleRows.slice(0, 1), 'b'.repeat(64)));
    vi.stubGlobal('fetch', mockFetch);

    const stalePromise = fetchOrders();
    clearOrderCache();
    resolveStale(ordersResponse(sampleRows, 'a'.repeat(64)));
    await stalePromise;

    const fresh = await fetchOrders();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(fresh).toHaveLength(1);
  });

  it('deduplicates concurrent fetchCustomers calls', async () => {
    let resolveFetch!: (value: Response) => void;
    const mockFetch = vi.fn().mockReturnValueOnce(new Promise<Response>(r => { resolveFetch = r; }));
    vi.stubGlobal('fetch', mockFetch);

    const p1 = fetchCustomers();
    const p2 = fetchCustomers({ search: '王' });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    resolveFetch({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: [{ id: 1, name: '王小明', phone: '0912-345-678', normalized_phone: '+886912345678', items: '原味蘿蔔糕 x1', orderTime: '2026-12-10' }],
      }),
    } as unknown as Response);

    const [all, filtered] = await Promise.all([p1, p2]);
    expect(all).toHaveLength(1);
    expect(filtered).toHaveLength(1);
  });

  it('computes duplicate phone counts strictly with full E.164 normalization', () => {
    const mk = (id: string, phone: string): Order => ({
      id, orderNumber: id, customer: { name: 'A', phone }, items: [], total: 0,
      status: '訂單確認中', createdAt: '', deliveryMethod: '', deliveryAddress: '',
      dueDate: '', deliveryTime: '', paymentMethod: '', notes: '', paymentStatus: '',
    });
    const counts = buildDuplicatePhoneCounts([
      mk('1', '0912-345-678'),
      mk('2', '+886 912 345 678'),
      mk('3', '+1912345678'),
      mk('4', '912345678'),
    ]);
    expect(counts.get('+886912345678')).toBe(2);
    expect(counts.get('+1912345678')).toBe(1);
    expect(counts.size).toBe(2);
  });

  it('aborts in-flight GET reads on logout/revocation without aborting active mutations', async () => {
    const signals: Record<string, AbortSignal | undefined> = {};
    const resolvers: Record<string, (r: Response) => void> = {};
    const mockFetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const key = `${init?.method || 'GET'} ${url}`;
      signals[key] = init?.signal ?? undefined;
      return new Promise<Response>(r => { resolvers[key] = r; });
    });
    vi.stubGlobal('fetch', mockFetch);

    const readP = adminFetch('/api/orders', { method: 'GET' });
    const writeP = adminFetch('/api/orders/status', { method: 'PUT', body: '{}' });

    abortInFlightAdminReads();

    expect(signals['GET /api/orders']?.aborted).toBe(true);
    expect(signals['PUT /api/orders/status']?.aborted).toBeFalsy();

    resolvers['GET /api/orders']({ ok: true, status: 200 } as Response);
    resolvers['PUT /api/orders/status']({ ok: true, status: 200 } as Response);
    await Promise.all([readP, writeP]);
  });

  it('invalidates order and customer caches after submitting a manual order', async () => {
    sessionStorage.clear();
    vi.stubGlobal('crypto', webcrypto);
    const customerResp = () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: [{ id: 1, name: '王小明', phone: '0912-345-678', normalized_phone: '+886912345678', items: '原味蘿蔔糕 x1', orderTime: '2026-12-10' }],
      }),
    }) as unknown as Response;

    const mockFetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith('/api/orders')) return ordersResponse(sampleRows);
      if (url.startsWith('/api/get_customers_from_sheet.php')) return customerResp();
      if (url === '/api/manual-orders' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({ success: true, order_id: body.order.requestId }),
        } as unknown as Response;
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', mockFetch);

    // Warm both caches
    await fetchOrders();
    await fetchCustomers();
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // Submit a manual order
    await submitManualOrder('admin@example.com', {
      catalogRevision: 10,
      customerName: '王小明',
      phone: '0912345678',
      deliveryMethod: '來店自取',
      district: '',
      area: '',
      address: '雲林縣西螺鎮中山路302-3號（戶政事務所跟西光幼稚園中間）',
      storeName: '',
      storeAddress: '',
      storeId: '',
      preferredDate: '2026-12-18',
      preferredTime: '不指定',
      contactMethod: '電話',
      socialAccount: '',
      paymentMethod: '銀行轉帳',
      paymentStatus: '未收費',
      notes: '',
      products: { radish: 1 },
      totalAmount: 250,
      shipping: 0,
    }, false);
    beginAnotherManualOrder('admin@example.com');

    // Subsequent reads MUST hit the server instead of returning pre-manual-order cached snapshots
    await fetchOrders();
    await fetchCustomers();
    expect(mockFetch.mock.calls.filter(([u]) => String(u).startsWith('/api/orders'))).toHaveLength(2);
    expect(mockFetch.mock.calls.filter(([u]) => String(u).startsWith('/api/get_customers_from_sheet.php'))).toHaveLength(2);
  });
});
