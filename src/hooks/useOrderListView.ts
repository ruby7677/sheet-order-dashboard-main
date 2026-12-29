import { useCallback, useMemo, useRef, useState } from 'react';
import type { FilterCriteria } from '@/types/filters';
import type { Order } from '@/types/order';
import {
  DEFAULT_WIDE_SORT,
  WIDE_MAX_ALL_ROWS,
  orderMatchesFilters,
  sortWideOrders,
  type OrderViewMode,
  type WidePageSize,
  type WideSortKey,
  type WideSortState,
} from '@/utils/orderWideTable';

interface UseOrderListViewOptions {
  allOrders: Order[];
  appliedFilters: FilterCriteria;
  listVersion: number;
  isMobile: boolean;
  viewMode: OrderViewMode;
  pageSize: WidePageSize;
}

export function useOrderListView({
  allOrders,
  appliedFilters,
  listVersion,
  isMobile,
  viewMode,
  pageSize,
}: UseOrderListViewOptions) {
  const [sort, setSort] = useState<WideSortState>(DEFAULT_WIDE_SORT);
  const [currentPage, setCurrentPage] = useState(1);

  const lifecycle: 'active' | 'archived' | 'all' = appliedFilters.lifecycle ?? 'active';
  const isActiveLifecycle = lifecycle === 'active';
  const isWideMode = !isMobile && viewMode === 'wide';
  const isAllPageSizeDisabled = allOrders.length > WIDE_MAX_ALL_ROWS;

  const effectivePageSize = useMemo(() => {
    if (!isWideMode) return 20;
    if (pageSize === 'all') {
      return isAllPageSizeDisabled ? 50 : Math.max(allOrders.length, 1);
    }
    return pageSize;
  }, [isWideMode, pageSize, isAllPageSizeDisabled, allOrders.length]);

  const mismatchedIds = useMemo(() => {
    const set = new Set<string>();
    for (const order of allOrders) {
      if (!orderMatchesFilters(order, appliedFilters)) {
        set.add(order.id);
      }
    }
    return set;
  }, [allOrders, appliedFilters]);

  // 僅在重新載入、載入更多、切換排序或檢視模式時重算 ID 順序快照；
  // 單列就地更新（如改狀態／款項）維持原位不跳列（符合 §4.5）。
  const allOrdersRef = useRef(allOrders);
  allOrdersRef.current = allOrders;

  const orderIdSnapshot = useMemo(() => {
    const current = allOrdersRef.current;
    if (!isActiveLifecycle) {
      return current.map((order) => order.id);
    }
    return sortWideOrders(current, isWideMode ? sort : DEFAULT_WIDE_SORT).map((order) => order.id);
    // listVersion 刻意作為重算觸發鍵，避免單筆更新造成排序跳動
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listVersion, isActiveLifecycle, isWideMode, sort]);

  const sortedOrders = useMemo(() => {
    const byId = new Map(allOrders.map((order) => [order.id, order]));
    const ordered: Order[] = [];
    const seen = new Set<string>();
    for (const id of orderIdSnapshot) {
      const order = byId.get(id);
      if (order) {
        ordered.push(order);
        seen.add(id);
      }
    }
    for (const order of allOrders) {
      if (!seen.has(order.id)) {
        ordered.push(order);
      }
    }
    return ordered;
  }, [allOrders, orderIdSnapshot]);

  const totalPages = useMemo(
    () => Math.max(1, Math.ceil(sortedOrders.length / effectivePageSize)),
    [sortedOrders.length, effectivePageSize]
  );

  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const pageOrders = useMemo(() => {
    const startIndex = (safeCurrentPage - 1) * effectivePageSize;
    return sortedOrders.slice(startIndex, startIndex + effectivePageSize);
  }, [sortedOrders, safeCurrentPage, effectivePageSize]);

  const handlePageChange = useCallback(
    (page: number) => {
      if (page < 1 || page > totalPages) return;
      setCurrentPage(page);
    },
    [totalPages]
  );

  const handleSortChange = useCallback(
    (key: WideSortKey) => {
      if (!isActiveLifecycle) return;
      setSort((prev) =>
        prev.key === key
          ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
          : { key, dir: 'asc' }
      );
      setCurrentPage(1);
    },
    [isActiveLifecycle]
  );

  const resetToFirstPage = useCallback(() => {
    setCurrentPage(1);
  }, []);

  return {
    sort,
    lifecycle,
    isActiveLifecycle,
    isWideMode,
    isAllPageSizeDisabled,
    effectivePageSize,
    mismatchedIds,
    sortedOrders,
    pageOrders,
    currentPage: safeCurrentPage,
    totalPages,
    handlePageChange,
    handleSortChange,
    resetToFirstPage,
  };
}
