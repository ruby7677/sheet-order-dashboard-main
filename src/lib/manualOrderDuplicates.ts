import type { ManualProduct } from '@/services/manualOrderService';
import { canonicalizePhone } from '@/services/orderService';
import type { Order } from '@/types/order';
import { parseCalendarDateKey } from '@/utils/deliveryPeriod';

export interface SimilarOrder {
  orderNumber: string;
  customerName: string;
  dueDate: string;
  /**
   * same＝品項與數量完全相同（可能重複建單）；different＝品項或數量不同；
   * unknown＝舊單品項無法對應目前商品，無法確認（不可當作「不同」的證據）。
   */
  match: 'same' | 'different' | 'unknown';
}

export type DuplicateSearch =
  | { status: 'unchecked'; reason: 'phone' | 'date' }
  | { status: 'checked'; matches: SimilarOrder[] };

/**
 * 把訂單品項依 productId 彙總。沒有 product_id 的舊資料只在品名「唯一」對應目前商品時轉成 id；
 * 對不到或對到多個時回傳 null（無法確認），不猜。
 */
function aggregate(order: Order, products: readonly ManualProduct[]): Record<string, number> | null {
  const totals: Record<string, number> = {};
  for (const item of order.items) {
    let id = item.product_id;
    if (!id) {
      const named = products.filter((p) => p.name === item.product);
      if (named.length !== 1) return null;
      id = named[0].id;
    }
    totals[id] = (totals[id] ?? 0) + item.quantity;
  }
  return totals;
}

const sameQuantities = (a: Record<string, number>, b: Record<string, number>) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => (a[k] ?? 0) > 0 || (b[k] ?? 0) > 0));
  return [...keys].every((k) => (a[k] ?? 0) === (b[k] ?? 0));
};

const ORDER: Record<SimilarOrder['match'], number> = { same: 0, unknown: 1, different: 2 };

/**
 * 找出可能重複的訂單：手機以完整 E.164 比對（無效號碼不比對，回 unchecked），
 * 兩側日期都正規化後比對，排除取消訂單。只用於提醒，不阻擋送出。
 */
export function findSimilarManualOrders(
  orders: readonly Order[],
  draft: { phone: string; preferredDate: string; quantities: Record<string, number> },
  products: readonly ManualProduct[]
): DuplicateSearch {
  const phone = canonicalizePhone(draft.phone);
  if (!phone) return { status: 'unchecked', reason: 'phone' };
  const date = parseCalendarDateKey(draft.preferredDate.trim());
  if (!date) return { status: 'unchecked', reason: 'date' };
  const wanted = Object.fromEntries(Object.entries(draft.quantities).filter(([, q]) => q > 0));
  const matches = orders
    .filter((order) => order.status !== '取消訂單')
    .filter((order) => canonicalizePhone(order.customer.phone) === phone)
    .filter((order) => parseCalendarDateKey(order.dueDate) === date)
    .map((order): SimilarOrder => {
      const totals = aggregate(order, products);
      const match = totals === null ? 'unknown' : sameQuantities(totals, wanted) ? 'same' : 'different';
      return { orderNumber: order.orderNumber, customerName: order.customer.name, dueDate: date, match };
    })
    .sort((a, b) => ORDER[a.match] - ORDER[b.match]);
  return { status: 'checked', matches };
}
