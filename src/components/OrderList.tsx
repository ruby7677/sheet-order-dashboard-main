import { countActiveOrderFilters } from '@/utils/orderFilterUtils';
import React, { useEffect, useRef, useState } from 'react';
import { Button } from './ui/button';
import BatchDeleteConfirmDialog from './BatchDeleteConfirmDialog';
import ConfirmActionDialog from './ConfirmActionDialog';
import { fetchOrders, deleteOrder, batchUpdateOrderStatus, batchUpdateOrderPaymentStatus, batchDeleteOrders, clearOrderCache, type BatchDeleteProgress } from '@/services/orderService';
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

interface OrderListProps {
  /** 訂單過濾條件 */
  onResetFilters?: () => void;
  filters: FilterCriteria;
  /** 點擊訂單時的 callback，可傳入 updateOrderInList */
  onOrderClick: (order: Order, updateOrderInList: (orderId: string, newStatus?: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單', newPaymentStatus?: PaymentStatus, newItems?: OrderItem[], newTotal?: number, newRevision?: string) => void) => void;
  /** 訂單資料變動時的 callback */
  onOrdersChange: () => void;
  /** 已選擇訂單 id 陣列，由父元件管理 */
  selected: string[];
  /** 已選擇訂單 id 變動時的 callback，由父元件提供 */
  onSelectedChange: (selected: string[]) => void;
  /** 篩選後訂單筆數變動時的 callback */
  onFilteredCountChange?: (count: number) => void;
}

// OrderList 訂單列表元件
// 完全由父元件管理已選擇訂單狀態
const OrderList: React.FC<OrderListProps> = ({ filters, onResetFilters, onOrderClick, onOrdersChange, selected, onSelectedChange, onFilteredCountChange }) => {
  // 批次刪除相關狀態
  const [showBatchDeleteDialog, setShowBatchDeleteDialog] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  // 放在 OrderList 而非工具列：批次處理中取消再重選時，工具列重新掛載仍要保留鎖定
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchDeleteProgress, setBatchDeleteProgress] = useState<BatchDeleteProgress | null>(null);
  const [pendingDeleteOrder, setPendingDeleteOrder] = useState<Order | null>(null);
  const [singleDeleting, setSingleDeleting] = useState(false);
  // 分頁相關狀態
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const itemsPerPage = 20; // 每頁顯示 20 筆訂單

  // 訂單狀態更新 in-place
  // 支援同時更新 status 及 paymentStatus，避免只改款項時 status 遺失
  const updateOrderInList = (
    orderId: string,
    newStatus?: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單',
    newPaymentStatus?: PaymentStatus,
    newItems?: OrderItem[],
    newTotal?: number, newRevision?: string
  ) => {
    const locksItems = newStatus === '已出貨' || newStatus === '取消訂單';
    const applyOrderUpdate = (order: Order): Order =>
      order.id !== orderId
        ? order
        : {
            ...order,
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
    setLoadError('');
    try {
      // 僅在需要強制刷新時清除快取，平時優先走前端記憶體快取
      if (force) {
        clearOrderCache();
      }
      const data = await fetchOrders(filters, { forceRefresh: force });
      if (seq !== loadSeq.current) {return;}

      // 依訂單編號排序（自然排序，確保 ORD-2 < ORD-10）
      const sortedData = [...data].sort((a, b) => {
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


  // 單筆選取/取消
  const handleSelectOrder = (orderId: string, checked: boolean) => {
    if (checked) {
      onSelectedChange([...selected, orderId]);
    } else {
      onSelectedChange(selected.filter(id => id !== orderId));
    }
  };

  // 全選/全不選
  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      // 只全選當前頁面的訂單
      const currentPageOrderIds = orders.map(order => order.id);
      // 過濾掉已經被選取但不在當前頁面的訂單
      const selectedFromOtherPages = selected.filter(id => !currentPageOrderIds.includes(id));
      onSelectedChange([...selectedFromOtherPages, ...currentPageOrderIds]);
    } else {
      // 取消選取當前頁面的訂單
      const currentPageOrderIds = orders.map(order => order.id);
      onSelectedChange(selected.filter(id => !currentPageOrderIds.includes(id)));
    }
  };

  // 列印已選擇訂單
  const handlePrintSelected = () => {
    const selectedOrderData = allOrders.filter(order => selected.includes(order.id));
    if (selectedOrderData.length === 0) {
      toast({
        title: '提示',
        description: '請選擇要列印的訂單',
      });
      return;
    }
    if (printOrders(selectedOrderData) === false) {
      toast({ title: '請允許彈出視窗以列印訂單', variant: 'destructive' });
    }
  };

  const handleDeleteOrder = (orderId: string) => {
    const orderToDelete = allOrders.find((order) => order.id === orderId) ?? null;
    if (orderToDelete) {
      setPendingDeleteOrder(orderToDelete);
    }
  };

  const handleConfirmSingleDelete = async () => {
    if (!pendingDeleteOrder || singleDeleting) return;
    const orderToDelete = pendingDeleteOrder;
    const orderNumber = orderToDelete.orderNumber || orderToDelete.id;

    setSingleDeleting(true);
    try {
      const result = await deleteOrder(orderToDelete.id, orderToDelete.revision);
      const description = result.warning || '訂單已存檔並從清單移除';

      toast({
        title: '成功',
        description,
      });

      if (selected.includes(orderToDelete.id)) {
        onSelectedChange(selected.filter((id) => id !== orderToDelete.id));
      }

      setPendingDeleteOrder(null);
      await reloadOrders(true);

      if (typeof onOrdersChange === 'function') {
        onOrdersChange();
      }
    } catch (error) {
      console.error('刪除訂單失敗:', error);
      toast({
        title: '錯誤',
        description: `刪除訂單 ${orderNumber} 失敗：${error instanceof Error ? error.message : '未知錯誤'}`,
        variant: 'destructive',
      });
    } finally {
      setSingleDeleting(false);
    }
  };

  // 處理批次刪除訂單
  const handleBatchDelete = () => {
    if (selected.length === 0) {
      toast({
        title: '提示',
        description: '請選擇要刪除的訂單',
      });
      return;
    }
    setShowBatchDeleteDialog(true);
  };

  // 確認批次刪除
  const handleConfirmBatchDelete = async () => {
    if (selected.length === 0) {return;}

    setBatchDeleting(true);
    try {
      const result = await batchDeleteOrders(selected,allOrders,{onProgress:setBatchDeleteProgress});

      // 處理結果
      const successCount = result.totalDeleted;
      const failedCount = result.totalFailed;

      if (failedCount === 0) {
        // 全部成功
        toast({
          title: '成功',
          description: `已成功刪除 ${successCount} 筆訂單`,
        });
      } else if (successCount === 0) {
        // 全部失敗
        toast({
          title: '錯誤',
          description: `刪除失敗，共 ${failedCount} 筆訂單刪除失敗`,
          variant: 'destructive',
        });
      } else {
        // 部分成功
        const failedOrders = result.results
          .filter(r => !r.success)
          .map(r => r.orderNumber || r.id)
          .join('、');

        toast({
          title: '部分成功',
          description: `成功刪除 ${successCount} 筆，失敗 ${failedCount} 筆。失敗的訂單：${failedOrders}`,
          variant: 'destructive',
        });
      }

      // 清除選擇的訂單
      onSelectedChange([]);

      // 強制清除快取並重新載入訂單
      // clearOrderCache();
      await reloadOrders(true);

      // 通知父組件訂單已變更，觸發統計數據更新
      if (typeof onOrdersChange === 'function') {
        onOrdersChange();
      }

    } catch (error) {
      console.error('批次刪除訂單失敗:', error);
      toast({
        title: '錯誤',
        description: `批次刪除訂單失敗：${error instanceof Error ? error.message : '未知錯誤'}`,
        variant: 'destructive',
      });
    } finally {
      setBatchDeleting(false);
      setBatchDeleteProgress(null);
      setShowBatchDeleteDialog(false);
    }
  };

  const handleBatchUpdateOutcome = async (outcome: {
    results: { id: string; success: boolean; message: string }[];
    totalDeleted: number;
    totalFailed: number;
  }) => {
    const successCount = outcome.totalDeleted;
    const failedResults = outcome.results.filter(r => !r.success);
    const failedCount = outcome.totalFailed;

    if (failedCount === 0) {
      toast({
        title: '成功',
        description: `已更新 ${successCount} 筆訂單`,
      });
    } else {
      const failedText = failedResults
        .map(r => `${allOrders.find(o => o.id === r.id)?.orderNumber || r.id}（${r.message}）`)
        .join('、');

      if (successCount === 0) {
        toast({
          title: '錯誤',
          description: `更新失敗，失敗的訂單：${failedText}`,
          variant: 'destructive',
        });
      } else {
        toast({
          title: '部分成功',
          description: `成功 ${successCount} 筆，失敗 ${failedCount} 筆。失敗的訂單：${failedText}`,
          variant: 'destructive',
        });
      }
    }

    // 有失敗時只保留重載後仍存在的失敗訂單，方便重試
    await reloadOrders(true, false, failedResults.length > 0 ? failedResults.map(r => r.id) : undefined);
  };

  const updateBatch = async (kind: 'status' | 'payment', run: () => ReturnType<typeof batchUpdateOrderStatus>): Promise<boolean> => {
    setBatchLoading(true);
    try {
      const outcome = await run();
      await handleBatchUpdateOutcome(outcome);
      onOrdersChange();
      return true;
    } catch {
      toast({
        title: '錯誤',
        description: kind === 'status' ? '批次更新訂單狀態失敗' : '批次更新款項狀態失敗',
        variant: 'destructive',
      });
      return false;
    } finally {
      setBatchLoading(false);
    }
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
          onSelectAll={handleSelectAll}
          onSelectOrder={handleSelectOrder}
          onRowClick={(order) => onOrderClick(order, updateOrderInList)}
          onDeleteOrder={handleDeleteOrder}
        />
      )}

      {/* 分頁控制 */}
      {!loading && totalPages > 1 && (
        <OrderPagination
          currentPage={currentPage}
          totalPages={totalPages}
          itemsPerPage={itemsPerPage}
          totalItems={allOrders.length}
          onPageChange={handlePageChange}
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
