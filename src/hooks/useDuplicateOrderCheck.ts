import { useCallback, useRef, useState } from 'react';
import { findSimilarManualOrders, type SimilarOrder } from '@/lib/manualOrderDuplicates';
import type { ManualProduct } from '@/services/manualOrderService';
import { fetchOrders } from '@/services/orderService';

export type DuplicateCheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'clear' }
  | { status: 'unknown' }
  | { status: 'found'; matches: SimilarOrder[] };

const TIMEOUT_MS = 5000;

/**
 * 進入核對時檢查是否已有相同客人的訂單（兩位接單者共用收件匣的主要防線）。
 * 以 forceRefresh 避開 15 秒快取；只提醒不阻擋，查詢失敗顯示「無法確認」。
 * 限制：兩人在同一時間核對時，彼此尚未建立的訂單看不到。
 */
export function useDuplicateOrderCheck() {
  const [state, setState] = useState<DuplicateCheckState>({ status: 'idle' });
  const sequence = useRef(0);

  const check = useCallback(
    (draft: { phone: string; preferredDate: string; quantities: Record<string, number> }, products: readonly ManualProduct[]) => {
      const ticket = ++sequence.current;
      setState({ status: 'checking' });
      const timeout = new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS));
      Promise.race([fetchOrders(undefined, { forceRefresh: true }), timeout])
        .then((orders) => {
          if (ticket !== sequence.current) return;
          const matches = findSimilarManualOrders(orders, draft, products);
          setState(matches.length ? { status: 'found', matches } : { status: 'clear' });
        })
        .catch(() => {
          if (ticket === sequence.current) setState({ status: 'unknown' });
        });
    },
    []
  );

  const reset = useCallback(() => {
    sequence.current += 1;
    setState({ status: 'idle' });
  }, []);

  return { state, check, reset };
}
