import type { DuplicateCandidate, ManualProduct } from '@/services/manualOrderService';
import { canonicalizePhone } from '@/services/orderService';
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

/**
 * 把訂單品項依 productId 彙總。items 為 null 或沒有 product_id 的舊資料對不到／對到多個商品時回傳 null（無法確認），不猜。
 */
function aggregate(items: DuplicateCandidate['items'], products: readonly ManualProduct[]): Record<string, number> | null {
  if (items === null) return null;
  const totals: Record<string, number> = {};
  for (const item of items) {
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

/** 驗證並正規化重複建單查詢參數；手機以完整 E.164 比對，無效號碼或日期回 unchecked。 */
export function duplicateQuery(draft: { phone: string; preferredDate: string }):
  | { status: 'ready'; phone: string; date: string }
  | { status: 'unchecked'; reason: 'phone' | 'date' } {
  const phone = canonicalizePhone(draft.phone);
  if (!phone) return { status: 'unchecked', reason: 'phone' };
  const date = parseCalendarDateKey(draft.preferredDate.trim());
  if (!date) return { status: 'unchecked', reason: 'date' };
  return { status: 'ready', phone, date };
}

/** 將 Worker 回傳的同電話、同日期候選訂單分類為 same / unknown / different 並排序；只用於提醒，不阻擋送出。 */
export function classifyDuplicates(
  candidates: readonly DuplicateCandidate[],
  date: string,
  quantities: Record<string, number>,
  products: readonly ManualProduct[]
): SimilarOrder[] {
  const wanted = Object.fromEntries(Object.entries(quantities).filter(([, q]) => q > 0));
  return candidates
    .map((candidate): SimilarOrder => {
      const totals = aggregate(candidate.items, products);
      const match = totals === null ? 'unknown' : sameQuantities(totals, wanted) ? 'same' : 'different';
      return { orderNumber: candidate.orderNumber, customerName: candidate.customerName, dueDate: date, match };
    })
    .sort((a, b) => ORDER[a.match] - ORDER[b.match]);
}
