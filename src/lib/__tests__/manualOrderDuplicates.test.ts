import { describe, expect, it } from 'vitest';
import { findSimilarManualOrders } from '../manualOrderDuplicates';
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

describe('findSimilarManualOrders', () => {
  it('同手機同日同商品為強提醒；商品不同為弱提醒', () => {
    const result = findSimilarManualOrders([
      order({ orderNumber: 'W1', items: [{ product_id: 'p-taro', product: '芋頭粿', price: 350, quantity: 1, subtotal: 350 }] }),
      order({ orderNumber: 'S1' }),
    ], draft, products);
    expect(result.map((r) => [r.orderNumber, r.level])).toEqual([['S1', 'strong'], ['W1', 'weak']]);
  });

  it('排除取消訂單、不同日期、不同電話', () => {
    expect(findSimilarManualOrders([
      order({ status: '取消訂單' }), order({ dueDate: '2026-01-21' }), order({ customer: { name: 'x', phone: '0911111111' } }),
    ], draft, products)).toEqual([]);
  });

  it('無效電話永不相等；舊資料沒有 product_id 時以品名對應', () => {
    expect(findSimilarManualOrders([order({ customer: { name: 'x', phone: '12345' } })], { ...draft, phone: '12345' }, products)).toEqual([]);
    const legacy = order({ items: [{ product: '原味蘿蔔糕', price: 250, quantity: 2, subtotal: 500 }] });
    expect(findSimilarManualOrders([legacy], draft, products)[0].level).toBe('strong');
  });
});
