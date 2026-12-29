import { countActiveOrderFilters } from '@/utils/orderFilterUtils';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from './ui/button';
import BatchDeleteConfirmDialog from './BatchDeleteConfirmDialog';
import D1ArchiveBatchDialog from './D1ArchiveBatchDialog';
import ConfirmActionDialog from './ConfirmActionDialog';
import {
  fetchOrders,
  fetchOrdersKeysetPage,
  getLastOrdersMeta,
  deleteOrder,
  batchUpdateOrderStatus,
  batchUpdateOrderPaymentStatus,
  batchDeleteOrders,
  clearOrderCache,
  type BatchDeleteProgress,
} from '@/services/orderService';
import { Order, OrderItem } from '@/types/order';
import { printOrders } from '@/utils/exportUtils';
import { useToast } from '@/hooks/use-toast';
import { PaymentStatus } from './PaymentStatusEditor';
import OrderListMobile from './OrderListMobile';
import OrderBatchToolbar from './OrderBatchToolbar';
import OrderListTable from './OrderListTable';
import OrderListWideTable from './OrderListWideTable';
import OrderWideViewToolbar from './OrderWideViewToolbar';
import OrderInlineWarningBanner from './OrderInlineWarningBanner';
import OrderPagination from './OrderPagination';
import { useIsMobile } from '@/hooks/use-mobile';
import { useOrderWideViewPrefs } from '@/hooks/useOrderWideViewPrefs';
import { useOrderListView } from '@/hooks/useOrderListView';
import { useOrderInlineMutation } from '@/hooks/useOrderInlineMutation';
import { cn } from '@/lib/utils';

// OrderList 元件的屬性型別
import { FilterCriteria } from '@/types/filters';

import type { OrderCentsUpdate } from './OrderDetail';

interface OrderListProps {
  onResetFilters?: () => void;
  filters: FilterCriteria;
  onOrderClick: (order: Order, updateOrderInList: (orderId: string, newStatus?: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單', newPaymentStatus?: PaymentStatus, newItems?: OrderItem[], newTotal?: number, newRevision?: string | number, cents?: OrderCentsUpdate) => void) => void;
  onOrdersChange: () => void;
  selected: string[];
  onSelectedChange: (selected: string[]) => void;
  onFilteredCountChange?: (count: number) => void;
  onD1MetaChange?: (meta: { isD1: boolean; missingDueDateCount: number }) => void;
}

const OrderList: React.FC<OrderListProps> = ({ filters, onResetFilters, onOrderClick, onOrdersChange, selected, onSelectedChange, onFilteredCountChange, onD1MetaChange }) => {
  const [showBatchDeleteDialog, setShowBatchDeleteDialog] = useState(false);
  const [showArchiveDialog, setShowArchiveDialog] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchDeleteProgress, setBatchDeleteProgress] = useState<BatchDeleteProgress | null>(null);
  const [pendingDeleteOrder, setPendingDeleteOrder] = useState<Order | null>(null);
  const [singleDeleting, setSingleDeleting] = useState(false);
  const [isD1Mode, setIsD1Mode] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [allOrders, setAllOrders] = useState<Order[]>([]);
  const [appliedFilters, setAppliedFilters] = useState<FilterCriteria>(filters);
  const [listVersion, setListVersion] = useState(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState('');
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const { prefs, setViewMode, setDensity, setPageSize, toggleColumn, resetColumns } = useOrderWideViewPrefs();
  const {
    sort, lifecycle, isActiveLifecycle, isWideMode, isAllPageSizeDisabled, effectivePageSize,
    mismatchedIds, pageOrders, currentPage, totalPages, handlePageChange, handleSortChange, resetToFirstPage,
  } = useOrderListView({ allOrders, appliedFilters, listVersion, isMobile, viewMode: prefs.viewMode, pageSize: prefs.pageSize });

  const onFilteredCountChangeRef = useRef(onFilteredCountChange);
  onFilteredCountChangeRef.current = onFilteredCountChange;
  useEffect(() => { if (!loading) onFilteredCountChangeRef.current?.(allOrders.length); }, [allOrders.length, loading]);

  const updateOrderInList = useCallback((
    orderId: string,
    newStatus?: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單',
    newPaymentStatus?: PaymentStatus,
    newItems?: OrderItem[],
    newTotal?: number, newRevision?: string | number, cents?: OrderCentsUpdate
  ) => {
    const locksItems = newStatus === '已出貨' || newStatus === '取消訂單';
    const applyOrderUpdate = (order: Order): Order =>
      order.id !== orderId
        ? order
        : {
            ...order,
            ...(cents || {}),
            status: newStatus !== undefined ? newStatus : order.status,
            paymentStatus: newPaymentStatus !== undefined ? newPaymentStatus : order.paymentStatus,
            items: Array.isArray(newItems) ? newItems : order.items,
            total: typeof newTotal === 'number' ? newTotal : order.total,
            revision: newRevision || order.revision,
            can_edit_items: locksItems ? false : order.can_edit_items,
          };

    setAllOrders((prev) => prev.map(applyOrderUpdate));
  }, []);

  // 只採用最後一次發出的載入結果，避免較晚回來的舊篩選請求覆寫畫面
  const loadSeq = useRef(0);
  const pendingResetPageRef = useRef(false);
  const clearStaleNoticesRef = useRef<() => void>(() => {});

  // 載入訂單的共用函式
  const reloadOrders = async (force: boolean = false, resetPage: boolean = false, preferredSelected?: string[]) => {
    const seq = ++loadSeq.current;
    if (resetPage) pendingResetPageRef.current = true;
    setLoading(true);
    setLoadingMore(false);
    setLoadError('');
    try {
      if (force) {
        clearOrderCache();
      }
      const useKeysetSlice = filters.lifecycle === 'archived' || filters.lifecycle === 'all';
      let data: Order[];
      if (useKeysetSlice) {
        const page = await fetchOrdersKeysetPage(filters, null);
        if (seq !== loadSeq.current) {return;}
        data = page.orders;
        setIsD1Mode(page.isD1);
        setNextCursor(page.hasMore ? page.nextCursor : null);
        onD1MetaChange?.({ isD1: page.isD1, missingDueDateCount: page.missingDueDateCount });
      } else {
        data = await fetchOrders(filters, { forceRefresh: force });
        if (seq !== loadSeq.current) {return;}
        const meta = getLastOrdersMeta();
        setIsD1Mode(meta.isD1);
        setNextCursor(null);
        onD1MetaChange?.({ isD1: meta.isD1, missingDueDateCount: meta.missingDueDateCount });
      }

      setAllOrders(data);
      setAppliedFilters(filters);
      setListVersion((v) => v + 1);
      clearStaleNoticesRef.current();
      if (resetPage || pendingResetPageRef.current) {
        pendingResetPageRef.current = false;
        resetToFirstPage();
      }

      // 保留已選中但仍然存在於新資料中的訂單IDs
      const keepSelected = preferredSelected ?? selected;
      if (keepSelected.length > 0) {
        const existingIds = data.map(order => order.id);
        const stillExistingSelectedIds = keepSelected.filter(id => existingIds.includes(id));
        onSelectedChange(stillExistingSelectedIds);
      }
    } catch (error) {
      if (seq !== loadSeq.current) {return;}
      if (error instanceof Error && error.name === 'AbortError') {return;}
      const message = error instanceof Error ? error.message : '訂單資料目前無法讀取，請重新載入。';
      setLoadError(message);
      toast({
        title: '錯誤',
        description: message,
        variant: 'destructive',
      });
    } finally {
      if (seq === loadSeq.current) {setLoading(false);}
    }
  };

  const handleLoadMoreArchived = async () => {
    if (!nextCursor || loadingMore) return;
    const seq = loadSeq.current;
    setLoadingMore(true);
    try {
      const page = await fetchOrdersKeysetPage(appliedFilters, nextCursor);
      if (seq !== loadSeq.current) return;
      setAllOrders((prev) => {
        const existing = new Set(prev.map((order) => order.id));
        return [...prev, ...page.orders.filter((order) => !existing.has(order.id))];
      });
      setListVersion((v) => v + 1);
      setNextCursor(page.hasMore ? page.nextCursor : null);
    } catch (error) {
      if (seq === loadSeq.current) {
        toast({ title: '載入更多失敗', description: error instanceof Error ? error.message : '請稍後再試', variant: 'destructive' });
      }
    } finally {
      if (seq === loadSeq.current) setLoadingMore(false);
    }
  };

  const reloadOrdersRef = useRef(reloadOrders);
  reloadOrdersRef.current = reloadOrders;
  const forceReloadOrders = useCallback(() => reloadOrdersRef.current(true), []);
  const inlineMutation = useOrderInlineMutation({
    batchLoading,
    isLoadingList: loading,
    onApplyLocalUpdate: updateOrderInList,
    onForceReload: forceReloadOrders,
    onOrdersChange,
  });
  clearStaleNoticesRef.current = inlineMutation.clearStaleNotices;

  // 過濾條件變動時重新載入訂單並回到第 1 頁
  useEffect(() => {
    reloadOrders(false, true);
  }, [filters]);
  useEffect(()=>{const reload=()=>{void reloadOrdersRef.current(true);};window.addEventListener('orders:reload',reload);return()=>window.removeEventListener('orders:reload',reload);},[]);

  const latestRef = useRef({ selected, onSelectedChange, allOrders, onOrderClick });
  latestRef.current = { selected, onSelectedChange, allOrders, onOrderClick };

  const handleSelectOrder = useCallback((orderId: string, checked: boolean) => {
    const current = latestRef.current.selected;
    const next = checked
      ? (current.includes(orderId) ? current : [...current, orderId])
      : current.filter((id) => id !== orderId);
    latestRef.current.selected = next;
    latestRef.current.onSelectedChange(next);
  }, []);

  const { isOrderUpdating } = inlineMutation;
  const handleOpenDetail = useCallback(
    (order: Order) => {
      if (isOrderUpdating(order.id)) return;
      latestRef.current.onOrderClick(order, updateOrderInList);
    },
    [isOrderUpdating, updateOrderInList]
  );

  const handleSelectAll = (checked: boolean) => {
    const pageIds = pageOrders.map((order) => order.id);
    const others = selected.filter((id) => !pageIds.includes(id));
    onSelectedChange(checked ? [...others, ...pageIds] : others);
  };

  const handlePrintSelected = () => {
    const selectedData = allOrders.filter((order) => selected.includes(order.id));
    if (selectedData.length === 0) { toast({ title: '提示', description: '請選擇要列印的訂單' }); return; }
    if (printOrders(selectedData) === false) toast({ title: '請允許彈出視窗以列印訂單', variant: 'destructive' });
  };

  const handleDeleteOrder = useCallback((orderId: string) => {
    const orderToDelete = latestRef.current.allOrders.find((order) => order.id === orderId) ?? null;
    if (orderToDelete) setPendingDeleteOrder(orderToDelete);
  }, []);

  const handleConfirmSingleDelete = async () => {
    if (!pendingDeleteOrder || singleDeleting) return;
    const orderToDelete = pendingDeleteOrder;
    setSingleDeleting(true);
    try {
      const result = await deleteOrder(orderToDelete.id, orderToDelete.revision);
      toast({ title: '成功', description: result.warning || '訂單已存檔並從清單移除' });
      if (selected.includes(orderToDelete.id)) onSelectedChange(selected.filter((id) => id !== orderToDelete.id));
      setPendingDeleteOrder(null);
      await reloadOrders(true);
      onOrdersChange?.();
    } catch (error) {
      toast({ title: '錯誤', description: `刪除訂單 ${orderToDelete.orderNumber || orderToDelete.id} 失敗：${error instanceof Error ? error.message : '未知錯誤'}`, variant: 'destructive' });
    } finally { setSingleDeleting(false); }
  };

  const handleBatchDelete = () => {
    if (selected.length === 0) { toast({ title: '提示', description: '請選擇要刪除的訂單' }); return; }
    setShowBatchDeleteDialog(true);
  };

  const handleConfirmBatchDelete = async () => {
    if (selected.length === 0) return;
    setBatchDeleting(true);
    try {
      const result = await batchDeleteOrders(selected, allOrders, { onProgress: setBatchDeleteProgress });
      const { totalDeleted: successCount, totalFailed: failedCount } = result;
      if (failedCount === 0) {
        toast({ title: '成功', description: `已成功刪除 ${successCount} 筆訂單` });
      } else if (successCount === 0) {
        toast({ title: '錯誤', description: `刪除失敗，共 ${failedCount} 筆訂單刪除失敗`, variant: 'destructive' });
      } else {
        const failedOrders = result.results.filter((r) => !r.success).map((r) => r.orderNumber || r.id).join('、');
        toast({ title: '部分成功', description: `成功刪除 ${successCount} 筆，失敗 ${failedCount} 筆。失敗的訂單：${failedOrders}`, variant: 'destructive' });
      }
      onSelectedChange([]);
      await reloadOrders(true);
      onOrdersChange?.();
    } catch (error) {
      toast({ title: '錯誤', description: `批次刪除訂單失敗：${error instanceof Error ? error.message : '未知錯誤'}`, variant: 'destructive' });
    } finally {
      setBatchDeleting(false);
      setBatchDeleteProgress(null);
      setShowBatchDeleteDialog(false);
    }
  };

  const handleBatchUpdateOutcome = async (outcome: { results: { id: string; success: boolean; message: string }[]; totalDeleted: number; totalFailed: number }) => {
    const failedResults = outcome.results.filter((r) => !r.success);
    if (outcome.totalFailed === 0) {
      toast({ title: '成功', description: `已更新 ${outcome.totalDeleted} 筆訂單` });
    } else {
      const failedText = failedResults.map((r) => `${allOrders.find((o) => o.id === r.id)?.orderNumber || r.id}（${r.message}）`).join('、');
      toast({
        title: outcome.totalDeleted === 0 ? '錯誤' : '部分成功',
        description: outcome.totalDeleted === 0 ? `更新失敗，失敗的訂單：${failedText}` : `成功 ${outcome.totalDeleted} 筆，失敗 ${outcome.totalFailed} 筆。失敗的訂單：${failedText}`,
        variant: 'destructive',
      });
    }
    await reloadOrders(true, false, failedResults.length > 0 ? failedResults.map((r) => r.id) : undefined);
  };

  const updateBatch = async (kind: 'status' | 'payment', run: () => ReturnType<typeof batchUpdateOrderStatus>): Promise<boolean> => {
    setBatchLoading(true);
    try {
      await handleBatchUpdateOutcome(await run());
      onOrdersChange();
      return true;
    } catch {
      toast({ title: '錯誤', description: kind === 'status' ? '批次更新訂單狀態失敗' : '批次更新款項狀態失敗', variant: 'destructive' });
      return false;
    } finally { setBatchLoading(false); }
  };

  return (
    <div
      className={cn(
        'bg-card border rounded-lg shadow-sm overflow-hidden mx-auto',
        isWideMode ? 'max-w-none' : 'max-w-7xl'
      )}
    >
      {loadError && (
        <p role="alert" className="border-b bg-destructive/10 p-3 text-sm text-destructive">
          訂單資料載入失敗，以下保留上次成功資料：{loadError}
          <Button className="ml-2 h-11" variant="outline" onClick={() => void reloadOrders(true)}>立即重試</Button>
        </p>
      )}
      {!isMobile && (
        <OrderWideViewToolbar
          viewMode={prefs.viewMode}
          onViewModeChange={(mode) => { setViewMode(mode); resetToFirstPage(); }}
          hiddenColumns={prefs.hiddenColumns}
          onToggleColumn={toggleColumn}
          onResetColumns={resetColumns}
          density={prefs.density}
          onDensityChange={setDensity}
          pageSize={prefs.pageSize}
          onPageSizeChange={(size) => { setPageSize(size); resetToFirstPage(); }}
          isAllPageSizeDisabled={isAllPageSizeDisabled}
          lifecycle={lifecycle}
          totalLoadedCount={allOrders.length}
          mismatchedCount={mismatchedIds.size}
          onRefresh={() => void reloadOrders(true)}
        />
      )}
      <OrderInlineWarningBanner
        notices={inlineMutation.notices}
        onDismiss={inlineMutation.dismissNotice}
        onDismissAll={inlineMutation.clearAllNotices}
        onReload={() => void reloadOrders(true)}
      />
      {/* 批次操作區塊：手機端為固定底部浮動列，桌面端置頂 */}
      {selected.length > 0 && (
        <OrderBatchToolbar
          selectedCount={selected.length}
          otherPageCount={selected.filter(id => !pageOrders.some(order => order.id === id)).length}
          batchLoading={batchLoading || inlineMutation.hasUpdating}
          onUpdateStatus={value => updateBatch('status', () => batchUpdateOrderStatus(selected, value, allOrders))}
          onUpdatePayment={value => updateBatch('payment', () => batchUpdateOrderPaymentStatus(selected, value, allOrders))}
          onBatchDelete={handleBatchDelete}
          onBatchArchive={() => setShowArchiveDialog(true)}
          isD1Mode={isD1Mode}
          isArchivedView={appliedFilters.lifecycle === 'archived'}
          onPrintSelected={handlePrintSelected}
          onClearSelection={() => onSelectedChange([])}
          isMobile={isMobile}
        />
      )}

      {/* 行動版：流式卡片清單（支援就地改狀態、備註與配送方式顯示） */}
      {!loading && !loadError && onResetFilters && allOrders.length === 0 && countActiveOrderFilters(filters) > 0 ? (
        <div className="space-y-3 p-6 text-center text-sm">
          <p role="status">目前沒有符合條件的訂單</p>
          <Button variant="outline" className="min-h-11" onClick={onResetFilters}>清除所有篩選</Button>
        </div>
      ) : isMobile ? (
        loadError && !loading && pageOrders.length === 0 ? (
          <p role="alert" className="p-8 text-center text-destructive">訂單清單無法載入，請重新讀取。</p>
        ) : (
          <OrderListMobile
            allOrders={pageOrders}
            duplicateSource={allOrders}
            loading={loading}
            selected={selected}
            onToggleSelect={handleSelectOrder}
            onSelectAll={handleSelectAll}
            onOrderClick={handleOpenDetail}
            onDeleteOrder={handleDeleteOrder}
            onOrdersChange={onOrdersChange}
            updateOrderInList={updateOrderInList}
            getUnresolvedState={inlineMutation.getUnresolvedState}
            onRetryUnresolved={inlineMutation.retryUnresolved}
            updatingFields={inlineMutation.updatingFields}
          />
        )
      ) : isWideMode ? (
        <OrderListWideTable
          orders={pageOrders} allOrders={allOrders} loading={loading} loadError={loadError}
          selected={selected} isD1Mode={isD1Mode} isActiveLifecycle={isActiveLifecycle}
          density={prefs.density} hiddenColumns={prefs.hiddenColumns} sort={sort} mismatchedIds={mismatchedIds}
          batchLoading={batchLoading} updatingFields={inlineMutation.updatingFields} liveAnnouncement={inlineMutation.liveAnnouncement}
          getUnresolvedState={inlineMutation.getUnresolvedState}
          onSortChange={handleSortChange} onSelectAll={handleSelectAll} onSelectOrder={handleSelectOrder}
          onOpenDetail={handleOpenDetail} onDeleteOrder={handleDeleteOrder}
          onStatusChange={inlineMutation.requestStatusUpdate} onPaymentChange={inlineMutation.requestPaymentUpdate}
          onRetryUnresolved={inlineMutation.retryUnresolved}
        />
      ) : (
        <OrderListTable
          orders={pageOrders} allOrders={allOrders} loading={loading} loadError={loadError}
          selected={selected} isD1Mode={isD1Mode} onSelectAll={handleSelectAll} onSelectOrder={handleSelectOrder}
          onRowClick={handleOpenDetail} onDeleteOrder={handleDeleteOrder}
          batchLoading={batchLoading} updatingFields={inlineMutation.updatingFields}
          getUnresolvedState={inlineMutation.getUnresolvedState} onRetryUnresolved={inlineMutation.retryUnresolved}
        />
      )}

      {!loading && totalPages > 1 && (
        <OrderPagination
          currentPage={currentPage}
          totalPages={totalPages}
          itemsPerPage={effectivePageSize}
          totalItems={allOrders.length}
          onPageChange={handlePageChange}
        />
      )}
      {!loading && nextCursor && (
        <div className="border-t p-3 text-center">
          <Button type="button" variant="outline" size="sm" disabled={loadingMore} onClick={() => void handleLoadMoreArchived()}>
            {loadingMore ? '載入中…' : '載入更多訂單'}
          </Button>
        </div>
      )}
      {isD1Mode && (
        <D1ArchiveBatchDialog
          open={showArchiveDialog}
          orders={allOrders.filter((order) => selected.includes(order.id))}
          onClose={() => setShowArchiveDialog(false)}
          onArchived={() => {
            onSelectedChange([]);
            clearOrderCache();
            void reloadOrders(true);
            onOrdersChange();
          }}
        />
      )}

      {/* 單筆刪除確認對話框 */}
      <ConfirmActionDialog
        open={Boolean(pendingDeleteOrder)}
        title={`確定要刪除訂單 ${pendingDeleteOrder?.orderNumber ?? ''} 嗎？`}
        description="此操作會同步刪除 Google Sheets 的訂單資料，無法從後台復原；刪除不會自動回補庫存，請管理員自行調整。"
        details={
          pendingDeleteOrder ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-muted-foreground">{pendingDeleteOrder.orderNumber}</span>
                <span className="font-semibold tabular-nums">NT$ {pendingDeleteOrder.total}</span>
              </div>
              <div className="font-medium">{pendingDeleteOrder.customer.name}（{pendingDeleteOrder.customer.phone}）</div>
            </div>
          ) : null
        }
        confirmLabel="確認刪除"
        busy={singleDeleting}
        onCancel={() => setPendingDeleteOrder(null)}
        onConfirm={() => void handleConfirmSingleDelete()}
      />

      {inlineMutation.confirmation}

      {/* 批次刪除確認對話框 */}
      <BatchDeleteConfirmDialog
        isOpen={showBatchDeleteDialog}
        onClose={() => setShowBatchDeleteDialog(false)}
        onConfirm={handleConfirmBatchDelete}
        orders={allOrders.filter(order => selected.includes(order.id))}
        isDeleting={batchDeleting}
        progress={batchDeleteProgress}
      />
    </div>
  );
};

export default OrderList;
