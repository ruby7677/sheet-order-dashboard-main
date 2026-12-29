import { countActiveOrderFilters } from '@/utils/orderFilterUtils';
import React, { useEffect, useRef, useState } from 'react';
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
import OrderPagination from './OrderPagination';
import { useIsMobile } from '@/hooks/use-mobile';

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
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const itemsPerPage = 20;

  const updateOrderInList = (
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

    // 更新目前頁面的可見清單與完整清單，避免分頁、列印或重開詳情時資料不同步
    setOrders(prev => prev.map(applyOrderUpdate));
    setAllOrders(prev => prev.map(applyOrderUpdate));
  };

  // 訂單資料狀態
  const [orders, setOrders] = useState<Order[]>([]);
  const [allOrders, setAllOrders] = useState<Order[]>([]); // 儲存所有訂單資料
  // 載入狀態
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState('');
  const { toast } = useToast();
  // 只採用最後一次發出的載入結果，避免較晚回來的舊篩選請求覆寫畫面
  const loadSeq = useRef(0);

  // 載入訂單的共用函式
  const reloadOrders = async (force: boolean = false, resetPage: boolean = false, preferredSelected?: string[]) => {
    const seq = ++loadSeq.current;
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

      const sortedData = useKeysetSlice
        ? data
        : [...data].sort((a, b) => {
            const aNum = String(a.orderNumber || '');
            const bNum = String(b.orderNumber || '');
            return aNum.localeCompare(bNum, undefined, { numeric: true, sensitivity: 'base' });
          });

      setAllOrders(sortedData); // 儲存所有訂單（已排序）
      onFilteredCountChange?.(sortedData.length);
      const nextTotalPages = Math.ceil(sortedData.length / itemsPerPage);
      setTotalPages(nextTotalPages); // 計算總頁數

      // 決定當前頁面
      // 若指定重設頁碼則回到第 1 頁；否則如果當前頁碼大於新的總頁數，則設為最後一頁
      const basePage = resetPage ? 1 : currentPage;
      const newCurrentPage = basePage > nextTotalPages
        ? nextTotalPages || 1
        : basePage;

      setCurrentPage(newCurrentPage);

      // 顯示當前頁的資料
      const startIndex = (newCurrentPage - 1) * itemsPerPage;
      const endIndex = Math.min(startIndex + itemsPerPage, sortedData.length);
      setOrders(sortedData.slice(startIndex, endIndex));

      // 保留已選中但仍然存在於新資料中的訂單IDs
      const keepSelected = preferredSelected ?? selected;
      if (keepSelected.length > 0) {
        const existingIds = sortedData.map(order => order.id);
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
      const page = await fetchOrdersKeysetPage(filters, nextCursor);
      if (seq !== loadSeq.current) return;
      const merged = [...allOrders, ...page.orders.filter((o) => !allOrders.some((e) => e.id === o.id))];
      setAllOrders(merged);
      onFilteredCountChange?.(merged.length);
      const nextTotal = Math.ceil(merged.length / itemsPerPage);
      setTotalPages(nextTotal);
      const startIndex = (currentPage - 1) * itemsPerPage;
      setOrders(merged.slice(startIndex, startIndex + itemsPerPage));
      setNextCursor(page.hasMore ? page.nextCursor : null);
    } catch (error) {
      if (seq === loadSeq.current) {
        toast({ title: '載入更多失敗', description: error instanceof Error ? error.message : '請稍後再試', variant: 'destructive' });
      }
    } finally {
      if (seq === loadSeq.current) setLoadingMore(false);
    }
  };

  // 切換頁面的函數
  const handlePageChange = (page: number) => {
    if (page < 1 || page > totalPages) {return;}
    setCurrentPage(page);
    const startIndex = (page - 1) * itemsPerPage;
    const endIndex = Math.min(startIndex + itemsPerPage, allOrders.length);
    setOrders(allOrders.slice(startIndex, endIndex));
  };

  const reloadOrdersRef = useRef(reloadOrders);
  reloadOrdersRef.current = reloadOrders;
  // 過濾條件變動時重新載入訂單並回到第 1 頁
  useEffect(() => {
    reloadOrders(false, true);
  }, [filters]);
  useEffect(()=>{const reload=()=>{void reloadOrdersRef.current(true);};window.addEventListener('orders:reload',reload);return()=>window.removeEventListener('orders:reload',reload);},[]);


  const handleSelectOrder = (orderId: string, checked: boolean) => {
    onSelectedChange(checked ? [...selected, orderId] : selected.filter((id) => id !== orderId));
  };

  const handleSelectAll = (checked: boolean) => {
    const pageIds = orders.map((order) => order.id);
    const others = selected.filter((id) => !pageIds.includes(id));
    onSelectedChange(checked ? [...others, ...pageIds] : others);
  };

  const handlePrintSelected = () => {
    const selectedData = allOrders.filter((order) => selected.includes(order.id));
    if (selectedData.length === 0) { toast({ title: '提示', description: '請選擇要列印的訂單' }); return; }
    if (printOrders(selectedData) === false) toast({ title: '請允許彈出視窗以列印訂單', variant: 'destructive' });
  };

  const handleDeleteOrder = (orderId: string) => {
    const orderToDelete = allOrders.find((order) => order.id === orderId) ?? null;
    if (orderToDelete) setPendingDeleteOrder(orderToDelete);
  };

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

  const isMobile = useIsMobile()

  return (
    <div className="bg-card border rounded-lg shadow-sm overflow-hidden max-w-7xl mx-auto">
      {loadError && (
        <p role="alert" className="border-b bg-destructive/10 p-3 text-sm text-destructive">
          訂單資料載入失敗，以下保留上次成功資料：{loadError}
          <Button className="ml-2 h-11" variant="outline" onClick={() => void reloadOrders(true)}>立即重試</Button>
        </p>
      )}
      {/* 批次操作區塊：手機端為固定底部浮動列，桌面端置頂 */}
      {selected.length > 0 && (
        <OrderBatchToolbar
          selectedCount={selected.length}
          otherPageCount={selected.filter(id => !orders.some(order => order.id === id)).length}
          batchLoading={batchLoading}
          onUpdateStatus={value => updateBatch('status', () => batchUpdateOrderStatus(selected, value, allOrders))}
          onUpdatePayment={value => updateBatch('payment', () => batchUpdateOrderPaymentStatus(selected, value, allOrders))}
          onBatchDelete={handleBatchDelete}
          onBatchArchive={() => setShowArchiveDialog(true)}
          isD1Mode={isD1Mode}
          isArchivedView={filters.lifecycle === 'archived'}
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
        loadError && !loading && orders.length === 0 ? (
          <p role="alert" className="p-8 text-center text-destructive">訂單清單無法載入，請重新讀取。</p>
        ) : (
          <OrderListMobile
            allOrders={orders}
            duplicateSource={allOrders}
            loading={loading}
            selected={selected}
            onToggleSelect={handleSelectOrder}
            onSelectAll={handleSelectAll}
            onOrderClick={onOrderClick}
            onDeleteOrder={handleDeleteOrder}
            onOrdersChange={onOrdersChange}
            updateOrderInList={updateOrderInList}
          />
        )
      ) : (
        <OrderListTable
          orders={orders}
          allOrders={allOrders}
          loading={loading}
          loadError={loadError}
          selected={selected}
          isD1Mode={isD1Mode}
          onSelectAll={handleSelectAll}
          onSelectOrder={handleSelectOrder}
          onRowClick={(order) => onOrderClick(order, updateOrderInList)}
          onDeleteOrder={handleDeleteOrder}
        />
      )}

      {!loading && totalPages > 1 && (
        <OrderPagination
          currentPage={currentPage}
          totalPages={totalPages}
          itemsPerPage={itemsPerPage}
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
