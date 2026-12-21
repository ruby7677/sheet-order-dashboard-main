import { describe, expect, it } from 'vitest';
import { classifyDuplicates, duplicateQuery, type SimilarOrder } from '../manualOrderDuplicates';
import type { DuplicateCandidate, ManualProduct } from '@/services/manualOrderService';

const products: ManualProduct[] = [
  { id: 'p-radish', name: '原味蘿蔔糕', price: 250, unit: '條', stock_quantity: 50, stock_status: 'available', is_active: true },
  { id: 'p-taro', name: '芋頭粿', price: 350, unit: '條', stock_quantity: 50, stock_status: 'available', is_active: true },
];
const candidate = (over: Partial<DuplicateCandidate>): DuplicateCandidate => ({
  orderNumber: 'A001',
  customerName: '合成客人',
  items: [{ product_id: 'p-radish', product: '原味蘿蔔糕', quantity: 2 }],
  ...over,
});
const quantities = { 'p-radish': 2, 'p-taro': 0 };
const matches = (r: SimilarOrder[]) => r.map((m) => [m.orderNumber, m.match]);

describe('duplicateQuery', () => {
  it('正規化手機號碼與日期（含前後空白、斜線格式）', () => {
    expect(duplicateQuery({ phone: '0900-000-001', preferredDate: ' 2026-01-20 ' })).toEqual({ status: 'ready', phone: '+886900000001', date: '2026-01-20' });
    expect(duplicateQuery({ phone: '0900000001', preferredDate: '2026/1/20' })).toEqual({ status: 'ready', phone: '+886900000001', date: '2026-01-20' });
  });

  it('非手機號碼或日期無法辨識時回 unchecked，不當作查無重複', () => {
    expect(duplicateQuery({ phone: '12345', preferredDate: '2026-01-20' })).toEqual({ status: 'unchecked', reason: 'phone' });
    expect(duplicateQuery({ phone: '0900000001', preferredDate: '' })).toEqual({ status: 'unchecked', reason: 'date' });
  });
});

describe('classifyDuplicates', () => {
  it('品項數量相同為 same；items 為 null 為 unknown；同品項不同數量、不同品項皆為 different', () => {
    const result = classifyDuplicates([
      candidate({ orderNumber: 'D1', items: [{ product_id: 'p-taro', product: '芋頭粿', quantity: 1 }] }),
      candidate({ orderNumber: 'D2', items: [{ product_id: 'p-radish', product: '原味蘿蔔糕', quantity: 1 }] }),
      candidate({ orderNumber: 'U1', items: null }),
      candidate({ orderNumber: 'S1' }),
    ], '2026-01-20', quantities, products);
    expect(matches(result)).toEqual([['S1', 'same'], ['U1', 'unknown'], ['D1', 'different'], ['D2', 'different']]);
  });

  it('舊資料無 product_id：品名唯一對應才比對，同名多筆或對不到時為 unknown 且不受目錄順序影響', () => {
    const legacy = candidate({ items: [{ product: '原味蘿蔔糕', quantity: 2 }] });
    expect(matches(classifyDuplicates([legacy], '2026-01-20', quantities, products))).toEqual([['A001', 'same']]);
    const twins: ManualProduct[] = [{ ...products[0], id: 'A' }, { ...products[0], id: 'B' }];
    const forward = classifyDuplicates([legacy], '2026-01-20', { A: 2 }, twins);
    const reversed = classifyDuplicates([legacy], '2026-01-20', { A: 2 }, [...twins].reverse());
    expect(matches(forward)).toEqual([['A001', 'unknown']]);
    expect(matches(reversed)).toEqual([['A001', 'unknown']]);
    const renamed = candidate({ items: [{ product: '原味糕', quantity: 2 }] });
    expect(matches(classifyDuplicates([renamed], '2026-01-20', quantities, products))).toEqual([['A001', 'unknown']]);
  });
});
