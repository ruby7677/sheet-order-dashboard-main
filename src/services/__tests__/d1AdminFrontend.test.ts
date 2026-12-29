import { webcrypto } from 'node:crypto';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { mutateOrder } from '../orderMutations';
import {
  clearOrderCache,
  detectDuplicateOrders,
  exportToCsv,
  fetchOrderStats,
  fetchOrders,
  fetchOrdersKeysetPage,
  getExternalOrderNote,
  getLastOrdersMeta,
} from '../orderService';
import {
  clearCustomerCache,
  fetchCustomers,
  fetchCustomersPage,
  getLastCustomersMeta,
} from '../customerService';
import { createBlackCatXlsxBuffer } from '@/utils/exportUtils';
import { createQuickStoreXlsxBuffer } from '@/utils/exportQuickStoreXlsx';
import type { Order } from '@/types/order';

const mockFetch = vi.fn();

function jsonResp(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'Content-Type': 'application/json' }),
    json: vi.fn().mockResolvedValue(body),
  };
}

beforeEach(() => {
  mockFetch.mockReset();
  sessionStorage.clear();
  clearOrderCache();
  clearCustomerCache();
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('fetch', mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Phase 3B D1 frontend services and exports', () => {
  it('supports D1 integer revision, clears lock on D1 pre-write errors, and blocks cross-mode revision mismatch (P1-7)', async () => {
    const id = '12345678-1234-4123-8123-123456789abc';
    mockFetch.mockResolvedValueOnce(jsonResp(200, { success: true, id, revision: 4, subtotal_cents: 40000, shipping_cents: 0 }));

    const receipt = await mutateOrder(id, 3, { kind: 'status', status: '已出貨' });
    expect(receipt.revision).toBe(4);
    expect(receipt.shipping_cents).toBe(0);
    expect(sessionStorage.length).toBe(0);

    // Definitive D1 pre-write rejection clears sessionStorage lock
    mockFetch.mockResolvedValueOnce(jsonResp(400, { success: false, code: 'INVALID_PRICING_MUTATION', message: '核價格式錯誤' }));
    await expect(mutateOrder(id, 4, { kind: 'pricing', reason: 'bad' })).rejects.toThrow('核價格式錯誤');
    expect(sessionStorage.length).toBe(0);

    // Unknown result keeps lock
    mockFetch.mockResolvedValueOnce(jsonResp(503, { success: false, code: 'ORDER_OPERATION_RESULT_UNKNOWN', message: '結果不明' }));
    await expect(mutateOrder(id, 4, { kind: 'status', status: '已抄單' })).rejects.toThrow('結果不明');
    expect(sessionStorage.length).toBe(1);

    // Cross-mode revision type mismatch (saved integer vs incoming 64-hex string) refuses resend
    await expect(mutateOrder(id, 'a'.repeat(64), { kind: 'status', status: '已抄單' })).rejects.toThrow(/系統儲存模式已切換/);
  });

  it('reads D1 keyset pagination, preserves $0 reship, keeps unknown createdAt empty, and excludes reship from unpaid/duplicates (P2-5, P2-6, P2-15)', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResp(200, {
        success: true,
        data: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            orderNumber: 'ORD-001',
            revision: 2,
            order_type: 'normal',
            lifecycle_state: 'active',
            amount_state: 'exact',
            total_cents: 50000,
            status: '已出貨',
            paymentMethod: '銀行轉帳',
            paymentStatus: '已收費',
            deliveryMethod: '7-11門市',
            deliveryAddress: '仁愛門市 123456',
            store_id: '123456',
            dueDate: '2026-12-31',
            customerName: '王小明',
            customerPhone: '0912345678',
            created_at_precision: 'unknown',
            createdAt: '',
          },
          {
            id: '11111111-1111-4111-8111-111111111112',
            orderNumber: 'RS-001',
            revision: 1,
            order_type: 'reship',
            lifecycle_state: 'active',
            amount_state: 'exact',
            total_cents: 0,
            amount: '0',
            status: '已抄單',
            paymentMethod: '補寄（免收款）',
            paymentStatus: '',
            deliveryMethod: '7-11門市',
            deliveryAddress: '仁愛門市 654321',
            store_id: '654321',
            dueDate: '2026-12-31',
            customerName: '王小明',
            customerPhone: '0912345678',
            priced_items: [{ product_id: 'radish', product: '原味蘿蔔糕', quantity: 1, price: 0, subtotal: 0 }],
          },
        ],
        pagination: { page_size: 500, has_more: false, next_cursor: null },
        missing_due_date_count: 3,
      }),
    );

    const orders = await fetchOrders(undefined, { forceRefresh: true });
    expect(orders[0].createdAt).toBe(''); // P2-5: never filled with today
    expect(orders[1].total).toBe(0);
    expect(getLastOrdersMeta()).toMatchObject({ isD1: true, missingDueDateCount: 3 });

    // P2-15: reship does not count as unpaid or trigger duplicate alert
    const stats = await fetchOrderStats();
    expect(stats.unpaid).toBe(0);
    expect(detectDuplicateOrders(orders)).toHaveLength(0);

    // P2-6: D1 keyset search does not drop server-matched address/store hits via client search re-filtering
    mockFetch.mockResolvedValueOnce(
      jsonResp(200, {
        success: true,
        data: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            orderNumber: 'ORD-ARC-1',
            revision: 5,
            lifecycle_state: 'archived',
            total_cents: 50000,
            status: '已出貨',
            customerName: '封存客',
            customerPhone: '0922333444',
            deliveryAddress: '西螺門市 998877',
            store_id: '998877',
          },
        ],
        pagination: { page_size: 100, has_more: true, next_cursor: 'cursor-next-1' },
        missing_due_date_count: 1,
      }),
    );
    const archivedPage = await fetchOrdersKeysetPage({ lifecycle: 'archived', search: '998877' }, null);
    expect(archivedPage.orders).toHaveLength(1);
    expect(archivedPage.orders[0].id).toBe('22222222-2222-4222-8222-222222222222');
  });

  it('never leaks admin_note to BlackCat/7-11/CSV exports while preserving sheet_import legacy note (P1-4) and $0 COD protection', async () => {
    const reshipOrder: Order = {
      id: '33333333-3333-4333-8333-333333333333',
      isD1: true,
      source: 'admin_reship',
      orderNumber: 'RS-002',
      order_type: 'reship',
      customer: { name: '陳大華', phone: '0912345678' },
      items: [{ product_id: 'radish', product: '原味蘿蔔糕', price: 0, quantity: 1, subtotal: 0 }],
      total: 0,
      status: '已抄單',
      createdAt: '2026-12-29',
      deliveryMethod: '7-11門市',
      deliveryAddress: '舊門市 111111',
      store_id: '987654',
      dueDate: '2026-12-31',
      deliveryTime: '上午',
      paymentMethod: '貨到付款',
      paymentStatus: '未收費',
      customer_note: '請放管理室',
      admin_note: '機密內部備註：奧客',
      notes: '請放管理室\n機密內部備註：奧客',
    };

    expect(getExternalOrderNote(reshipOrder)).toBe('請放管理室');
    expect(
      getExternalOrderNote({
        isD1: true,
        source: 'sheet_import',
        customer_note: '',
        admin_note: '舊表匯入配送備註',
        notes: '舊表匯入配送備註',
      }),
    ).toBe('舊表匯入配送備註');

    const csvCols = exportToCsv([reshipOrder]).split(',');
    expect(csvCols[3]).toBe('0');
    expect(csvCols[16]).toContain('請放管理室');
    expect(csvCols[16]).not.toContain('機密內部備註');

    const blackCatBuf = await createBlackCatXlsxBuffer([reshipOrder]);
    const bcWb = new ExcelJS.Workbook();
    await bcWb.xlsx.load(blackCatBuf as ArrayBuffer);
    const bcRow = bcWb.getWorksheet('宅配到府訂單')!.getRow(1);
    expect(bcRow.getCell(4).value).toBe(0);
    expect(bcRow.getCell(17).value).toBe('請放管理室');

    const b2sBuf = await createQuickStoreXlsxBuffer([reshipOrder]);
    const b2sWb = new ExcelJS.Workbook();
    await b2sWb.xlsx.load(b2sBuf as ArrayBuffer);
    const b2sRow = b2sWb.getWorksheet('B2S訂單')!.getRow(2);
    expect(b2sRow.getCell(5).value).toBe('請放管理室');
    expect(b2sRow.getCell(6).value).toBe('0');
    expect(b2sRow.getCell(7).value).toBe('987654');
  });

  it('prevents D1 customer cursor pollution across tabs and queries server for returning customers beyond page 1 (P1-5, P1-6)', async () => {
    // Load linked page 1 (cached with cursor-linked-2)
    mockFetch.mockResolvedValueOnce(
      jsonResp(200, {
        success: true,
        tab: 'linked',
        data: [
          {
            id: 'aaaa1111-1111-4111-8111-111111111111',
            revision: 1,
            normalized_phone: '+886911111111',
            display_phone: '0911111111',
            latest_name: '第1頁客戶',
            stats: { verified_order_count: 1, legacy_order_count: 0, legacy_unknown_count: 0, reship_order_count: 0, exact_revenue_cents: 50000, aov_cents: 50000, last_order_at: '2026-12-20T00:00:00.000Z' },
          },
        ],
        pagination: { page_size: 50, has_more: true, next_cursor: 'cursor-linked-2' },
        linked_customer_count: 120,
        invalid_phone_count: 7,
        purchase_count_buckets: { '1': 80, '2-5': 35, '5+': 5 },
      }),
    );
    await fetchCustomers();
    expect(getLastCustomersMeta()).toMatchObject({ tab: 'linked', nextCursor: 'cursor-linked-2', linkedCustomerCount: 120 });

    // Switch to invalid_phone tab
    mockFetch.mockResolvedValueOnce(
      jsonResp(200, {
        success: true,
        tab: 'invalid_phone',
        data: [{ id: 'bbbb2222-2222-4222-8222-222222222222', order_number: 'LEG-BAD', customer_name: '無效電話客', customer_phone: 'bad' }],
        pagination: { page_size: 50, has_more: false, next_cursor: null },
        linked_customer_count: 120,
        invalid_phone_count: 7,
      }),
    );
    await fetchCustomersPage({ tab: 'invalid_phone' });
    expect(getLastCustomersMeta()).toMatchObject({ tab: 'invalid_phone', nextCursor: null });

    // Switching back to cached linked tab must restore linked cursor (not null from invalid_phone!)
    await fetchCustomers();
    expect(getLastCustomersMeta()).toMatchObject({ tab: 'linked', nextCursor: 'cursor-linked-2', linkedCustomerCount: 120 });

    // P1-5: Returning customer lookup queries server directly for customer beyond first 50
    mockFetch.mockResolvedValueOnce(
      jsonResp(200, {
        success: true,
        tab: 'linked',
        data: [
          {
            id: 'cccc3333-3333-4333-8333-333333333333',
            revision: 1,
            normalized_phone: '+886988777666',
            display_phone: '0988777666',
            latest_name: '第99位熟客',
            stats: { verified_order_count: 4, legacy_order_count: 0, legacy_unknown_count: 0, reship_order_count: 0, exact_revenue_cents: 200000, aov_cents: 50000, last_order_at: '2026-12-20T00:00:00.000Z' },
          },
        ],
        pagination: { page_size: 50, has_more: false, next_cursor: null },
        linked_customer_count: 120,
        invalid_phone_count: 7,
      }),
    );
    const hits = await fetchCustomers({ search: '+886988777666' });
    expect(hits).toHaveLength(1);
    expect(hits[0].name).toBe('第99位熟客');
    expect(String(mockFetch.mock.calls.at(-1)![0])).toContain('search=%2B886988777666');
  });

  it('keeps server-side archived search hits in fetchOrders while still filtering delivery locally (N2)', async () => {
    const row = (id: string, deliveryMethod: string) => ({
      id, orderNumber: id, revision: 1, lifecycle_state: 'archived', total_cents: 30000, status: '已出貨',
      customerName: '王小明', customerPhone: '0912345678', deliveryMethod, deliveryAddress: '台北市信義區',
    });
    mockFetch.mockResolvedValueOnce(
      jsonResp(200, {
        success: true,
        data: [row('A-1', '宅配到府'), row('A-2', '7-11門市')],
        pagination: { page_size: 500, has_more: false, next_cursor: null },
      }),
    );
    const orders = await fetchOrders({ lifecycle: 'archived', search: '信義區', deliveryMethod: '宅配到府' });
    expect(orders.map((o) => o.id)).toEqual(['A-1']);
  });
});
