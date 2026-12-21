import { useCallback, useEffect, useRef, useState } from 'react';
import type { ManualOrderFields } from '@/components/ManualOrderFormSections';
import {
  preloadManualStoreCatalog,
  searchManualStores,
  searchManualStoresLocal,
  type ManualStore,
} from '@/services/manualOrderService';

/** 手抄單 7-11 門市搜尋（自 ManualOrderPage 搬出，行為不變）。 */
export function useManualStoreSearch(deliveryMethod: ManualOrderFields['deliveryMethod']) {
  const [storeQuery, setStoreQuery] = useState('');
  const [stores, setStores] = useState<ManualStore[]>([]);
  const [storeBusy, setStoreBusy] = useState(false);
  const [storeError, setStoreError] = useState('');
  const storeRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    if (deliveryMethod === '7-11門市') void preloadManualStoreCatalog();
  }, [deliveryMethod]);

  useEffect(() => () => storeRequest.current?.abort(), []);

  /** 搜尋門市；可直接傳入查詢字串（智慧貼上使用），否則用目前輸入框的值。 */
  const findStores = useCallback(
    async (query: string = storeQuery) => {
      const local = searchManualStoresLocal(query);
      if (local !== null) {
        storeRequest.current?.abort();
        setStoreBusy(false);
        setStoreError('');
        setStores(local);
        return;
      }
      storeRequest.current?.abort();
      const controller = new AbortController();
      storeRequest.current = controller;
      setStoreBusy(true);
      setStoreError('');
      try {
        const result = await searchManualStores(query, controller.signal);
        if (!controller.signal.aborted) setStores(result);
      } catch (e) {
        if (!controller.signal.aborted) {
          setStores([]);
          setStoreError(e instanceof Error ? e.message : '門市搜尋失敗');
        }
      } finally {
        if (storeRequest.current === controller) setStoreBusy(false);
      }
    },
    [storeQuery]
  );

  const changeStoreQuery = useCallback((next: string) => {
    storeRequest.current?.abort();
    setStoreBusy(false);
    setStoreError('');
    setStoreQuery(next);
    const local = next.trim() ? searchManualStoresLocal(next) : null;
    setStores(local ?? []);
  }, []);

  const abort = useCallback(() => storeRequest.current?.abort(), []);
  /** 清除結果時一併取消進行中的遠端搜尋，避免舊結果稍後又出現。 */
  const clearResults = useCallback(() => {
    storeRequest.current?.abort();
    setStoreBusy(false);
    setStores([]);
  }, []);
  const reset = useCallback(() => {
    clearResults();
    setStoreError('');
    setStoreQuery('');
  }, [clearResults]);

  return { storeQuery, stores, storeBusy, storeError, findStores, changeStoreQuery, clearResults, abort, reset };
}
