import { useEffect, useState } from 'react';
import { loadOperationsPage } from '@/services/operationsPagination';

export function usePendingCount(inOperations: boolean, refreshTrigger: number) {
  const [pendingCount, setPendingCount] = useState<number>();

  useEffect(() => {
    // 對帳頁會自行回報完整分頁總數，避免同時重複讀取。
    if (inOperations) return;
    let current = true;
    Promise.all([
      loadOperationsPage('/api/orders/pending', (row: { id: string }) => row.id),
      loadOperationsPage('/api/checkouts/pending', (row: { order_id: string }) => row.order_id),
    ]).then(([management, checkouts]) => {
      if (current) setPendingCount(management.total + checkouts.total);
    }).catch(() => {
      if (current) setPendingCount(undefined);
    });
    return () => { current = false; };
  }, [inOperations, refreshTrigger]);

  return { pendingCount, setPendingCount };
}
