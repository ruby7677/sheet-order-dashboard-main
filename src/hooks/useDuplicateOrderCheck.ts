import { useCallback, useEffect, useRef, useState } from 'react';
import { classifyDuplicates, duplicateQuery, type SimilarOrder } from '@/lib/manualOrderDuplicates';
import { findDuplicateCandidates, type ManualProduct } from '@/services/manualOrderService';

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
 * 進入核對時向 Worker POST 查詢是否已有同電話、同日期的訂單（兩位接單者共用收件匣的主要防線）。
 * 由 Worker 即時讀取並只回傳必要欄位；只提醒不阻擋，查詢失敗或逾時顯示「無法確認」。
 * 結果是檢查當下的狀態：畫面顯示檢查時間並可重新檢查。
 */
export function useDuplicateOrderCheck() {
  const [state, setState] = useState<DuplicateCheckState>({ status: 'idle' });
  const sequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const timer = useRef<number | null>(null);
  const last = useRef<{ draft: Draft; products: readonly ManualProduct[] } | null>(null);

  const cancelPending = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    controller.current?.abort();
    controller.current = null;
  }, []);

  const check = useCallback((draft: Draft, products: readonly ManualProduct[]) => {
    cancelPending();
    const ticket = ++sequence.current;
    last.current = { draft, products };
    const query = duplicateQuery(draft);
    if (query.status === 'unchecked') {
      setState(query); // 非手機號碼或日期無法辨識：不發請求
      return;
    }
    setState({ status: 'checking' });
    const current = new AbortController();
    controller.current = current;
    const timeoutId = window.setTimeout(() => current.abort(), TIMEOUT_MS);
    timer.current = timeoutId;
    findDuplicateCandidates(query.phone, query.date, current.signal)
      .then((candidates) => {
        if (ticket !== sequence.current) return;
        const matches = classifyDuplicates(candidates, query.date, draft.quantities, products);
        const checkedAt = Date.now();
        setState(matches.length ? { status: 'found', matches, checkedAt } : { status: 'clear', checkedAt });
      })
      .catch(() => {
        if (ticket === sequence.current) setState({ status: 'unknown', checkedAt: Date.now() });
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
        if (timer.current === timeoutId) timer.current = null;
        if (controller.current === current) controller.current = null;
      });
  }, [cancelPending]);

  /** 以上次的內容重新檢查（停留在核對畫面較久時使用）。 */
  const recheck = useCallback(() => {
    if (last.current) check(last.current.draft, last.current.products);
  }, [check]);

  /** 離開核對（返回修改、送出、建立下一張）時作廢進行中的查詢與舊結果。 */
  const reset = useCallback(() => {
    sequence.current += 1;
    cancelPending();
    last.current = null;
    setState({ status: 'idle' });
  }, [cancelPending]);

  useEffect(() => () => {
    sequence.current += 1;
    cancelPending();
  }, [cancelPending]);

  return { state, check, recheck, reset };
}
