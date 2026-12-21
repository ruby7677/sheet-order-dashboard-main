import { describe, expect, it } from 'vitest';
import { findSimilarManualOrders, type DuplicateSearch } from '../manualOrderDuplicates';
import type { Order } from '@/types/order';
import type { ManualProduct } from '@/services/manualOrderService';

const products: ManualProduct[] = [
  { id: 'p-radish', name: '原味蘿蔔糕', price: 250, unit: '條', stock_quantity: 50, stock_status: 'available', is_active: true },
  { id: 'p-taro', name: '芋頭粿', price: 350, unit: '條', stock_quantity: 50, stock_status: 'available', is_active: true },
];
const order = (over: Partial<Order>): Order => ({
  id: '1', orderNumber: 'A001', customer: { name: '合成客人', phone: '0900-000-001' },
  items: [{ product_id: 'p-radish', product: '原味蘿蔔糕', price: 250, quantity: 2, subtotal: 500 }],
  total: 500, status: '訂單確認中', createdAt: '', deliveryMethod: '宅配到府', deliveryAddress: '', dueDate: '2026-01-20',
  deliveryTime: '', paymentMethod: '', notes: '', ...over,
});
const draft = { phone: '0900000001', preferredDate: '2026-01-20', quantities: { 'p-radish': 2, 'p-taro': 0 } };
const matches = (r: DuplicateSearch) => (r.status === 'checked' ? r.matches.map((m) => [m.orderNumber, m.match]) : r);

describe('findSimilarManualOrders', () => {
  it('品項數量相同為 same；同品項不同數量、不同品項皆為 different', () => {
    const result = findSimilarManualOrders([
      order({ orderNumber: 'D1', items: [{ product_id: 'p-taro', product: '芋頭粿', price: 350, quantity: 1, subtotal: 350 }] }),
      order({ orderNumber: 'D2', items: [{ product_id: 'p-radish', product: '原味蘿蔔糕', price: 250, quantity: 1, subtotal: 250 }] }),
      order({ orderNumber: 'S1' }),
    ], draft, products);
    expect(matches(result)).toEqual([['S1', 'same'], ['D1', 'different'], ['D2', 'different']]);
  });

  it('排除取消訂單、不同日期、不同電話', () => {
    expect(matches(findSimilarManualOrders([
      order({ status: '取消訂單' }), order({ dueDate: '2026-01-21' }), order({ customer: { name: 'x', phone: '0911111111' } }),
    ], draft, products))).toEqual([]);
  });

  it('非手機號碼或日期無法辨識時回 unchecked，不當作查無重複', () => {
    expect(findSimilarManualOrders([order({})], { ...draft, phone: '12345' }, products)).toEqual({ status: 'unchecked', reason: 'phone' });
    expect(findSimilarManualOrders([order({})], { ...draft, preferredDate: '' }, products)).toEqual({ status: 'unchecked', reason: 'date' });
  });

  it('兩側日期都正規化（前後空白、斜線格式）', () => {
    expect(matches(findSimilarManualOrders([order({ dueDate: '2026/1/20' })], { ...draft, preferredDate: ' 2026-01-20 ' }, products))).toEqual([['A001', 'same']]);
  });

  it('舊資料無 product_id：品名唯一對應才比對，同名多筆或對不到時為 unknown 且不受目錄順序影響', () => {
    const legacy = order({ items: [{ product: '原味蘿蔔糕', price: 250, quantity: 2, subtotal: 500 }] });
    expect(matches(findSimilarManualOrders([legacy], draft, products))).toEqual([['A001', 'same']]);
    const twins: ManualProduct[] = [{ ...products[0], id: 'A' }, { ...products[0], id: 'B' }];
    const forward = findSimilarManualOrders([legacy], { ...draft, quantities: { A: 2 } }, twins);
    const reversed = findSimilarManualOrders([legacy], { ...draft, quantities: { A: 2 } }, [...twins].reverse());
    expect(matches(forward)).toEqual([['A001', 'unknown']]);
    expect(matches(reversed)).toEqual([['A001', 'unknown']]);
    const renamed = order({ items: [{ product: '原味糕', price: 250, quantity: 2, subtotal: 500 }] });
    expect(matches(findSimilarManualOrders([renamed], draft, products))).toEqual([['A001', 'unknown']]);
  });
});
