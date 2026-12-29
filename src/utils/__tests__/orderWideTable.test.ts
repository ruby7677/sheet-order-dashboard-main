import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { Order } from '@/types/order';
import { mapRowToOrder } from '@/services/orderService';
import {
  ORDER_WIDE_PREFS_STORAGE_KEY,
  useOrderWideViewPrefs,
} from '@/hooks/useOrderWideViewPrefs';
import {
  DEFAULT_HIDDEN_COLUMNS,
  computeWideTotals,
  formatWideAddress,
  getQuickEditPolicy,
  getWideNotesInfo,
  sortWideOrders,
} from '../orderWideTable';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-1',
    orderNumber: 'ORD-001',
    isD1: true,
    can_manage: true,
    order_type: 'normal',
    lifecycle_state: 'active',
    amount_state: 'exact',
    customer: { name: '測試客戶', phone: '0912345678' },
    items: [{ product: '原味蘿蔔糕', quantity: 2, price: 250, subtotal: 500 }],
    total: 500,
    status: '訂單確認中',
    createdAt: '2026-12-20 10:00:00',
    deliveryMethod: '宅配到府',
    deliveryAddress: '新北市板橋區文化路一段 1 號',
    dueDate: '2026-12-28',
    deliveryTime: '上午',
    paymentMethod: '銀行轉帳',
    notes: '',
    paymentStatus: '未收費',
    ...overrides,
  };
}

describe('computeWideTotals', () => {
  it('enforces all 5 priority rules across 6 order types and splits pending/shipped/unknown status', () => {
    const orders: Order[] = [
      // 1. 正常待出貨（訂單確認中）
      makeOrder({
        id: '1',
        orderNumber: 'ORD-1',
        status: '訂單確認中',
        total: 600,
        items: [{ product: '原味蘿蔔糕', quantity: 2, price: 300, subtotal: 600 }],
      }),
      // 2. total_only 待出貨（已抄單），品名含前後空白應合併
      makeOrder({
        id: '2',
        orderNumber: 'ORD-2',
        status: '已抄單',
        amount_state: 'total_only',
        total: 700,
        items: [{ product: ' 原味蘿蔔糕 ', quantity: 1, price: 0, subtotal: 0 }],
      }),
      // 3. 已出貨（獨立分列於 shippedItems）
      makeOrder({
        id: '3',
        orderNumber: 'ORD-3',
        status: '已出貨',
        total: 350,
        items: [{ product: '芋頭粿', quantity: 1, price: 350, subtotal: 350 }],
      }),
      // 4. 補寄單（有效筆數＋補寄筆數，金額強制計 0，商品計入待出貨）
      makeOrder({
        id: '4',
        orderNumber: 'ORD-4',
        order_type: 'reship',
        status: '訂單確認中',
        total: 250, // 即使帶非 0 值也必須計 0
        items: [{ product: '芋頭粿', quantity: 2, price: 0, subtotal: 0 }],
      }),
      // 5. 金額不明（絕不讀 order.total）＋ legacy_unparsed（排除數量）
      makeOrder({
        id: '5',
        orderNumber: 'ORD-5',
        status: '已抄單',
        amount_state: 'unknown',
        total: 9999,
        legacy_unparsed: true,
        raw_items_summary: '原味兩盒加芋頭',
        items: [{ product: '原味兩盒加芋頭', quantity: 1, price: 0, subtotal: 0 }],
      }),
      // 6. 歷史狀態不明（獨立分列於 unknownStatusItems）
      makeOrder({
        id: '6',
        orderNumber: 'ORD-6',
        status: 'legacy_status_unknown',
        amount_state: 'exact',
        total: 300,
        items: [{ product: '鳳梨豆腐乳', quantity: 1, price: 300, subtotal: 300 }],
      }),
      // 7. 取消單（優先排除於有效筆數、金額與數量）
      makeOrder({
        id: '7',
        orderNumber: 'ORD-7',
        status: '取消訂單',
        total: 888,
        items: [{ product: '原味蘿蔔糕', quantity: 5, price: 250, subtotal: 1250 }],
      }),
      // 8. 不符篩選之列（最高優先排除）
      makeOrder({
        id: '8',
        orderNumber: 'ORD-8',
        status: '訂單確認中',
        total: 1000,
        items: [{ product: '台式鹹蘿蔔糕', quantity: 3, price: 350, subtotal: 1050 }],
      }),
    ];

    const totals = computeWideTotals(orders, new Set(['8']));
    expect(totals.mismatchedCount).toBe(1);
    expect(totals.canceledCount).toBe(1);
    expect(totals.activeCount).toBe(6);
    expect(totals.reshipCount).toBe(1);
    expect(totals.totalAmount).toBe(600 + 700 + 350 + 0 + 300);
    expect(totals.totalOnlyCount).toBe(1);
    expect(totals.unknownAmountCount).toBe(1);
    expect(totals.unparsedItemsCount).toBe(1);

    expect(totals.pendingItems).toEqual([
      { product: '原味蘿蔔糕', quantity: 3 },
      { product: '芋頭粿', quantity: 2 },
    ]);
    expect(totals.shippedItems).toEqual([{ product: '芋頭粿', quantity: 1 }]);
    expect(totals.unknownStatusItems).toEqual([{ product: '鳳梨豆腐乳', quantity: 1 }]);
  });
});

describe('sortWideOrders', () => {
  it('keeps missing dueDate at the bottom for both asc and desc', () => {
    const list = [
      makeOrder({ id: 'a', orderNumber: 'ORD-2', dueDate: '' }),
      makeOrder({ id: 'b', orderNumber: 'ORD-1', dueDate: '2026-12-29' }),
      makeOrder({ id: 'c', orderNumber: 'ORD-3', dueDate: '2026-12-25' }),
    ];

    expect(sortWideOrders(list, { key: 'dueDate', dir: 'asc' }).map((o) => o.id)).toEqual([
      'c',
      'b',
      'a',
    ]);
    expect(sortWideOrders(list, { key: 'dueDate', dir: 'desc' }).map((o) => o.id)).toEqual([
      'b',
      'c',
      'a',
    ]);
  });

  it('sorts status by workflow progression rather than lexicographical order', () => {
    const list = [
      makeOrder({ id: 'cancel', orderNumber: 'ORD-1', status: '取消訂單' }),
      makeOrder({ id: 'shipped', orderNumber: 'ORD-2', status: '已出貨' }),
      makeOrder({ id: 'pending', orderNumber: 'ORD-3', status: '訂單確認中' }),
      makeOrder({ id: 'proc', orderNumber: 'ORD-4', status: '已抄單' }),
    ];

    expect(sortWideOrders(list, { key: 'status', dir: 'asc' }).map((o) => o.id)).toEqual([
      'pending',
      'proc',
      'shipped',
      'cancel',
    ]);
  });

  it('keeps unknown amount at the bottom for both asc/desc and breaks ties by orderNumber asc', () => {
    const list = [
      makeOrder({ id: 'u', orderNumber: 'ORD-1', amount_state: 'unknown', total: 9999 }),
      makeOrder({ id: 't2', orderNumber: 'ORD-10', amount_state: 'exact', total: 500 }),
      makeOrder({ id: 't1', orderNumber: 'ORD-2', amount_state: 'exact', total: 500 }),
      makeOrder({ id: 'hi', orderNumber: 'ORD-3', amount_state: 'exact', total: 900 }),
    ];

    expect(sortWideOrders(list, { key: 'total', dir: 'asc' }).map((o) => o.id)).toEqual([
      't1',
      't2',
      'hi',
      'u',
    ]);
    expect(sortWideOrders(list, { key: 'total', dir: 'desc' }).map((o) => o.id)).toEqual([
      'hi',
      't1',
      't2',
      'u',
    ]);
  });
});

describe('getQuickEditPolicy', () => {
  it('locks canceled order status while keeping payment editable', () => {
    const policy = getQuickEditPolicy(makeOrder({ status: '取消訂單' }));
    expect(policy.canEditStatus).toBe(false);
    expect(policy.canEditPayment).toBe(true);
  });

  it('locks reship payment while keeping status editable', () => {
    const policy = getQuickEditPolicy(makeOrder({ order_type: 'reship' }));
    expect(policy.canEditStatus).toBe(true);
    expect(policy.canEditPayment).toBe(false);
  });

  it('locks both when operation_pending, archived, legacy_import, or unresolved', () => {
    expect(getQuickEditPolicy(makeOrder({ operation_pending: true })).canEditStatus).toBe(false);
    expect(getQuickEditPolicy(makeOrder({ lifecycle_state: 'archived' })).canEditPayment).toBe(false);
    expect(getQuickEditPolicy(makeOrder({ order_type: 'legacy_import' })).canEditStatus).toBe(false);
    expect(getQuickEditPolicy(makeOrder(), true).canEditStatus).toBe(false);
  });
});

describe('formatWideAddress & getWideNotesInfo', () => {
  it('strips duplicated trailing 6-digit store_id for 7-11 orders', () => {
    const result = formatWideAddress(
      makeOrder({
        deliveryMethod: '7-11門市',
        store_id: '123456',
        store_name: '仁愛門市',
        deliveryAddress: '台北市大安區仁愛路四段 10 號 123456',
      })
    );
    expect(result.isCvs).toBe(true);
    expect(result.storeId).toBe('123456');
    expect(result.storeName).toBe('仁愛門市');
    expect(result.address).toBe('台北市大安區仁愛路四段 10 號');
  });

  it('extracts 6-digit storeId from 7-11 address when store_id is missing (including parenthesized)', () => {
    const plain = formatWideAddress(
      makeOrder({
        deliveryMethod: '7-11門市',
        store_id: '',
        store_name: '',
        deliveryAddress: '台北市-大安區<仁愛>門市 123456',
      })
    );
    expect(plain.storeId).toBe('123456');
    expect(plain.address).toBe('台北市-大安區<仁愛>門市');
    expect(plain.copyText).toBe('123456 台北市-大安區<仁愛>門市');

    const paren = formatWideAddress(
      makeOrder({
        deliveryMethod: '7-11門市',
        store_id: '',
        store_name: '',
        deliveryAddress: '仁愛門市（654321）',
      })
    );
    expect(paren.storeId).toBe('654321');
    expect(paren.address).toBe('仁愛門市');
    expect(paren.copyText).toBe('654321 仁愛門市');
  });

  it('marks imported fallback notes and avoids duplicating admin_note', () => {
    const info = getWideNotesInfo(
      makeOrder({
        source: 'sheet_import',
        customer_note: '',
        admin_note: '原表單備註內容',
      })
    );
    expect(info.customerNote).toBe('原表單備註內容');
    expect(info.isImportedFallback).toBe(true);
    expect(info.adminSameAsLeft).toBe(true);
  });
});

describe('mapRowToOrder raw_items_summary & useOrderWideViewPrefs resilience', () => {
  it('preserves raw_items_summary for both D1 items_summary and Sheets items string', () => {
    const d1Order = mapRowToOrder(
      {
        id: 'd1-1',
        order_number: 'ORD-261229-0001',
        revision: 1,
        lifecycle_state: 'active',
        legacy_unparsed: true,
        items_summary: '原味兩盒＋客製禮袋',
        items: '原味兩盒＋客製禮袋',
        order_items: [],
      },
      0
    );
    expect(d1Order.raw_items_summary).toBe('原味兩盒＋客製禮袋');

    const sheetOrder = mapRowToOrder(
      {
        id: 's-1',
        orderNumber: 'ORD-S1',
        items: '原味蘿蔔糕 x 2, 芋頭粿 x 1',
      },
      0
    );
    expect(sheetOrder.raw_items_summary).toBe('原味蘿蔔糕 x 2, 芋頭粿 x 1');
  });

  it('sanitizes corrupt localStorage prefs and survives storage errors', () => {
    window.localStorage.setItem(ORDER_WIDE_PREFS_STORAGE_KEY, '{bad json');
    const { result: badJson } = renderHook(() => useOrderWideViewPrefs());
    expect(badJson.current.prefs.viewMode).toBe('standard');
    expect(badJson.current.prefs.hiddenColumns).toEqual(DEFAULT_HIDDEN_COLUMNS);

    window.localStorage.setItem(
      ORDER_WIDE_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        viewMode: 'invalid',
        density: 'giant',
        pageSize: 999,
        hiddenColumns: ['orderNumber', 'phone', 'unknownCol'],
      })
    );
    const { result: dirty } = renderHook(() => useOrderWideViewPrefs());
    expect(dirty.current.prefs.viewMode).toBe('standard');
    expect(dirty.current.prefs.density).toBe('compact');
    expect(dirty.current.prefs.pageSize).toBe(50);
    expect(dirty.current.prefs.hiddenColumns).toEqual(['phone']);

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => {
      act(() => dirty.current.setViewMode('wide'));
    }).not.toThrow();
    expect(dirty.current.prefs.viewMode).toBe('wide');
    setItemSpy.mockRestore();
    window.localStorage.clear();
  });
});
