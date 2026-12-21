import type { ManualProduct } from '@/services/manualOrderService';
import { canonicalizePhone } from '@/services/orderService';
import type { Order } from '@/types/order';
import { parseCalendarDateKey } from '@/utils/deliveryPeriod';

export interface SimilarOrder {
  orderNumber: string;
  customerName: string;
  dueDate: string;
  /** strong＝同手機、同日期、同商品組合；weak＝同手機、同日期。 */
  level: 'strong' | 'weak';
}

/** 把訂單品項依 productId 彙總；沒有 product_id 的舊資料以品名對應目前商品。 */
function aggregate(order: Order, products: readonly ManualProduct[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const item of order.items) {
    const id = item.product_id ?? products.find((p) => p.name === item.product)?.id ?? `name:${item.product}`;
    totals[id] = (totals[id] ?? 0) + item.quantity;
  }
  return totals;
}

const sameQuantities = (a: Record<string, number>, b: Record<string, number>) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => (a[k] ?? 0) > 0 || (b[k] ?? 0) > 0));
  return [...keys].every((k) => (a[k] ?? 0) === (b[k] ?? 0));
};

/**
 * 找出可能重複的訂單：手機以完整 E.164 比對（無效號碼永不相等），排除取消訂單。
 * 只用於提醒，不阻擋送出。
 */
export function findSimilarManualOrders(
  orders: readonly Order[],
  draft: { phone: string; preferredDate: string; quantities: Record<string, number> },
  products: readonly ManualProduct[]
): SimilarOrder[] {
  const phone = canonicalizePhone(draft.phone);
  if (!phone || !draft.preferredDate) return [];
  const wanted = Object.fromEntries(Object.entries(draft.quantities).filter(([, q]) => q > 0));
  return orders
    .filter((order) => order.status !== '取消訂單')
    .filter((order) => canonicalizePhone(order.customer.phone) === phone)
    .filter((order) => parseCalendarDateKey(order.dueDate) === draft.preferredDate)
    .map((order) => ({
      orderNumber: order.orderNumber,
      customerName: order.customer.name,
      dueDate: draft.preferredDate,
      level: sameQuantities(aggregate(order, products), wanted) ? ('strong' as const) : ('weak' as const),
    }))
    .sort((a, b) => (a.level === b.level ? 0 : a.level === 'strong' ? -1 : 1));
}
