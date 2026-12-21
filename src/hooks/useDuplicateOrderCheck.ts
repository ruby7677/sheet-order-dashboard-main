import { useCallback, useEffect, useRef, useState } from 'react';
import { findSimilarManualOrders, type SimilarOrder } from '@/lib/manualOrderDuplicates';
import type { ManualProduct } from '@/services/manualOrderService';
import { fetchOrders } from '@/services/orderService';

export type DuplicateCheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'unchecked'; reason: 'phone' | 'date' }
  | { status: 'clear'; checkedAt: number }
  | { status: 'unknown'; checkedAt: number }
  | { status: 'found'; matches: SimilarOrder[]; checkedAt: number };

type Draft = { phone: string; preferredDate: string; quantities: Record<string, number> };

const TIMEOUT_MS = 5000;

/**
 * 進入核對時檢查是否已有相同客人的訂單（兩位接單者共用收件匣的主要防線）。
 * 以 forceRefresh 避開 15 秒快取；只提醒不阻擋，查詢失敗顯示「無法確認」。
 * 結果是檢查當下的狀態：畫面顯示檢查時間並可重新檢查。
 */
export function useDuplicateOrderCheck() {
  const [state, setState] = useState<DuplicateCheckState>({ status: 'idle' });
  const sequence = useRef(0);
  const last = useRef<{ draft: Draft; products: readonly ManualProduct[] } | null>(null);

  const check = useCallback((draft: Draft, products: readonly ManualProduct[]) => {
    const ticket = ++sequence.current;
    last.current = { draft, products };
    const precheck = findSimilarManualOrders([], draft, products);
    if (precheck.status === 'unchecked') {
      setState(precheck); // 非手機號碼或日期無法辨識：不發請求
      return;
    }
    setState({ status: 'checking' });
    const timeout = new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS));
    Promise.race([fetchOrders(undefined, { forceRefresh: true }), timeout])
      .then((orders) => {
        if (ticket !== sequence.current) return;
        const found = findSimilarManualOrders(orders, draft, products);
        const checkedAt = Date.now();
        if (found.status === 'unchecked') setState(found);
        else setState(found.matches.length ? { status: 'found', matches: found.matches, checkedAt } : { status: 'clear', checkedAt });
      })
      .catch(() => {
        if (ticket === sequence.current) setState({ status: 'unknown', checkedAt: Date.now() });
      });
  }, []);

  /** 以上次的內容重新檢查（停留在核對畫面較久時使用）。 */
  const recheck = useCallback(() => {
    if (last.current) check(last.current.draft, last.current.products);
  }, [check]);

  /** 離開核對（返回修改、送出、建立下一張）時作廢進行中的查詢與舊結果。 */
  const reset = useCallback(() => {
    sequence.current += 1;
    last.current = null;
    setState({ status: 'idle' });
  }, []);

  useEffect(() => () => {
    sequence.current += 1;
  }, []);

  return { state, check, recheck, reset };
}
