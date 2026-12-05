import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import StatusBadge from './StatusBadge';
import PaymentStatusBadge from './PaymentStatusBadge';
import BatchDeleteConfirmDialog from './BatchDeleteConfirmDialog';
import { fetchOrders, deleteOrder, batchUpdateOrderStatus, batchUpdateOrderPaymentStatus, batchDeleteOrders, clearOrderCache, isOrderDuplicate, type BatchDeleteProgress } from '@/services/orderService';
import { Order, OrderItem } from '@/types/order';
import { printOrders } from '@/utils/exportUtils';
import { Trash, ChevronLeft, ChevronRight, Trash2, AlertTriangle } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { PaymentStatus } from './PaymentStatusEditor';
import { cn } from '@/lib/utils';
import OrderListMobile from './OrderListMobile';
import { useIsMobile } from '@/hooks/use-mobile';

// OrderList 元件的屬性型別
import { FilterCriteria } from '@/types/filters';

interface OrderListProps {
  /** 訂單過濾條件 */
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
const OrderList: React.FC<OrderListProps> = ({ filters, onOrderClick, onOrdersChange, selected, onSelectedChange, onFilteredCountChange }) => {
  // 訂單狀態更新 in-place
  // 支援同時更新 status 及 paymentStatus，避免只改款項時 status 遺失
  const [batchOrderStatus, setBatchOrderStatus] = useState('');
  const [batchPaymentStatus, setBatchPaymentStatus] = useState('');
  const [batchLoading, setBatchLoading] = useState(false);
  // 批次刪除相關狀態
  const [showBatchDeleteDialog, setShowBatchDeleteDialog] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [batchDeleteProgress, setBatchDeleteProgress] = useState<BatchDeleteProgress | null>(null);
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
    // 更新目前頁面的可見清單
    setOrders(prev => prev.map(order => {
      if (order.id !== orderId) {return order;}
      return {
        ...order,
        status: newStatus !== undefined ? newStatus : order.status,
        paymentStatus: newPaymentStatus !== undefined ? newPaymentStatus : order.paymentStatus,
        items: Array.isArray(newItems) ? newItems : order.items,
        total: typeof newTotal === 'number' ? newTotal : order.total, revision:newRevision||order.revision
      };
    }));

    // 同步更新所有訂單清單，避免分頁或列印時資料不同步
    setAllOrders(prev => prev.map(order => {
      if (order.id !== orderId) {return order;}
      return {
        ...order,
        status: newStatus !== undefined ? newStatus : order.status,
        paymentStatus: newPaymentStatus !== undefined ? newPaymentStatus : order.paymentStatus,
        items: Array.isArray(newItems) ? newItems : order.items,
        total: typeof newTotal === 'number' ? newTotal : order.total, revision:newRevision||order.revision
      };
    }));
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

  // 過濾條件變動時重新載入訂單並回到第 1 頁
  useEffect(() => {
    reloadOrders(false, true);
  }, [filters]);
  useEffect(()=>{const reload=()=>{void reloadOrders(true)};window.addEventListener('orders:reload',reload);return()=>window.removeEventListener('orders:reload',reload);},[filters,currentPage,selected]);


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
    printOrders(selectedOrderData);
  };

  const handleDeleteOrder = async (orderId: string) => {
    // 找到要刪除的訂單資訊
    const orderToDelete = allOrders.find(order => order.id === orderId);
    const orderNumber = orderToDelete?.orderNumber || orderId;

    // 顯示確認對話框
    const confirmed = window.confirm(
      `確定要刪除訂單 ${orderNumber} 嗎？\n\n⚠️ 注意：此操作會同步刪除 Google Sheets 的訂單資料，無法從後台復原。刪除不會回補庫存，請管理員自行調整。`
    );

    if (!confirmed) {
      return; // 用戶取消刪除
    }

    try {
      const result = await deleteOrder(orderId,orderToDelete?.revision);

      const description = result.warning||'訂單已存檔並從清單移除';

      toast({
        title: '成功',
        description: description,
      });

      // 清除選擇的訂單
      if (selected.includes(orderId)) {
        const newSelected = selected.filter(id => id !== orderId);
        onSelectedChange(newSelected);
      }

      // 強制清除快取並重新載入訂單
      // clearOrderCache();
      await reloadOrders(true);

      // 通知父組件訂單已變更，觸發統計數據更新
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

  const isMobile = useIsMobile()

  return (
    <div className="bg-card border rounded-lg shadow-sm overflow-hidden max-w-7xl mx-auto">
      {loadError && (
        <p role="alert" className="border-b bg-destructive/10 p-3 text-sm text-destructive">
          訂單資料載入失敗，以下保留上次成功資料：{loadError}
        </p>
      )}
      {/* 批次操作區塊 - 優化設計 */}
      {selected.length > 0 && (
        <div className="border-b bg-gradient-to-r from-orange-50 to-red-50 p-3">
          <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
            <div className="flex items-center gap-2 text-sm font-medium text-orange-700">
              <span className="bg-orange-100 px-2 py-1 rounded-full text-xs">
                已選擇 {selected.length} 筆
              </span>
              批次操作:
            </div>

            <div className="flex flex-wrap gap-2 items-center">
              {/* 訂單狀態批次更新 */}
              <div className="flex items-center gap-1">
                <select
                  className="border border-orange-200 rounded px-2 py-1 text-sm bg-white focus:ring-2 focus:ring-orange-300 focus:border-orange-300"
                  value={batchOrderStatus}
                  onChange={e => setBatchOrderStatus(e.target.value)}
                  disabled={batchLoading}
                >
                  <option value="">選擇訂單狀態</option>
                  <option value="訂單確認中">訂單確認中</option>
                  <option value="已抄單">已抄單</option>
                  <option value="已出貨">已出貨</option>
                  <option value="取消訂單">取消訂單</option>
                </select>
                <Button
                  onClick={async () => {
                    if (!batchOrderStatus || selected.length === 0) {return;}
                    setBatchLoading(true);
                    try {
                      const outcome=await batchUpdateOrderStatus(selected, batchOrderStatus as '訂單確認中' | '已抄單' | '已出貨' | '取消訂單',allOrders);
                      await handleBatchUpdateOutcome(outcome);
                      setBatchOrderStatus('');
                      onOrdersChange();
                    } catch (error) {
                      toast({
                        title: '錯誤',
                        description: '批次更新訂單狀態失敗',
                        variant: 'destructive',
                      });
                    } finally {
                      setBatchLoading(false);
                    }
                  }}
                  disabled={!batchOrderStatus || batchLoading}
                  size="sm"
                  className="h-8 px-3 bg-orange-600 hover:bg-orange-700"
                >
                  更新狀態
                </Button>
              </div>

              {/* 款項狀態批次更新 */}
              <div className="flex items-center gap-1">
                <select
                  className="border border-orange-200 rounded px-2 py-1 text-sm bg-white focus:ring-2 focus:ring-orange-300 focus:border-orange-300"
                  value={batchPaymentStatus}
                  onChange={e => setBatchPaymentStatus(e.target.value)}
                  disabled={batchLoading}
                >
                  <option value="">選擇款項狀態</option>
                  <option value="未收費">未收費</option>
                  <option value="已收費">已收費</option>
                  <option value="待轉帳">待轉帳</option>
                  <option value="未全款">未全款</option>
                  <option value="特殊">特殊</option>
                </select>
                <Button
                  onClick={async () => {
                    if (!batchPaymentStatus || selected.length === 0) {return;}
                    setBatchLoading(true);
                    try {
                      const outcome=await batchUpdateOrderPaymentStatus(selected, batchPaymentStatus,allOrders);
                      await handleBatchUpdateOutcome(outcome);
                      setBatchPaymentStatus('');
                      onOrdersChange();
                    } catch (error) {
                      console.error('批次更新款項狀態失敗:', error);
                      toast({
                        title: '錯誤',
                        description: '批次更新款項狀態失敗',
                        variant: 'destructive',
                      });
                    } finally {
                      setBatchLoading(false);
                    }
                  }}
                  disabled={!batchPaymentStatus || batchLoading}
                  size="sm"
                  className="h-8 px-3 bg-red-600 hover:bg-red-700"
                >
                  更新款項
                </Button>
              </div>

              {/* 批次刪除按鈕 */}
              <div className="flex items-center gap-1">
                <Button
                  onClick={handleBatchDelete}
                  disabled={selected.length === 0 || batchLoading}
                  size="sm"
                  className="h-8 px-3 bg-red-700 hover:bg-red-800 text-white border-2 border-red-700 hover:border-red-800 font-medium"
                >
                  <Trash2 className="h-3 w-3 mr-1" />
                  批次刪除 ({selected.length})
                </Button>
              </div>

              {batchLoading && (
                <div className="flex items-center gap-1 text-sm text-orange-600">
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-orange-600"></div>
                  處理中...
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 行動版：使用虛擬清單卡片渲染 */}
      {isMobile ? (
        loadError && !loading && orders.length === 0 ? (
          <p role="alert" className="p-8 text-center text-destructive">訂單清單無法載入，請重新讀取。</p>
        ) : (
          <OrderListMobile
            allOrders={orders} // 修復：傳入分頁後的資料，而非全部資料
            duplicateSource={allOrders}
            loading={loading}
            selected={selected}
            onToggleSelect={handleSelectOrder}
            onSelectAll={handleSelectAll}
            onOrderClick={onOrderClick}
            onDeleteOrder={handleDeleteOrder}
            updateOrderInList={updateOrderInList}
          />
        )
      ) : (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gradient-to-r from-slate-50 to-slate-100 border-b-2 border-slate-200">
            <tr className="text-left text-slate-700">
              <th className="p-3 font-semibold w-12 md:w-16">
                <Checkbox
                  checked={orders.length > 0 && orders.every(order => selected.includes(order.id))}
                  onCheckedChange={(checked) => handleSelectAll(!!checked)}
                  aria-label="Select all orders"
                  className="border-slate-400"
                />
              </th>
              <th className="p-3 font-semibold w-16 min-w-[48px] text-center">
                <span className="text-xs">訂單<br/>編號</span>
              </th>
              <th className="p-3 font-semibold w-40 min-w-[120px] max-w-[180px]">客戶資訊</th>
              <th className="p-3 font-semibold w-72 min-w-[200px] max-w-[320px]">商品摘要</th>
              <th className="p-3 font-semibold w-24 min-w-[80px] text-right">總金額</th>
              <th className="p-3 font-semibold w-28 min-w-[112px] whitespace-nowrap">到貨日期</th>
              <th className="p-3 font-semibold w-32 min-w-[120px] max-w-[160px]">備註</th>
              <th className="p-3 font-semibold w-28 min-w-[112px] whitespace-nowrap">訂單狀態</th>
              <th className="p-3 font-semibold w-24 min-w-[100px]">款項狀態</th>
              <th className="p-3 font-semibold w-16 min-w-[64px] text-center">操作</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={10} className="p-8 text-center text-slate-500">
                  <div className="flex items-center justify-center gap-2">
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-slate-500"></div>
                    載入中...
                  </div>
                </td>
              </tr>
            ) : orders.length === 0 && loadError ? (
              <tr>
                <td colSpan={10} className="p-8 text-center text-red-600">訂單清單無法載入，請重新讀取。</td>
              </tr>
            ) : orders.length === 0 ? (
              <tr>
                <td colSpan={10} className="p-8 text-center text-slate-500">
                  <div className="flex flex-col items-center gap-2">
                    <div className="text-slate-400 text-lg">📋</div>
                    無訂單資料
                  </div>
                </td>
              </tr>
            ) : (
              orders.map((order, index) => (
                <tr
                  key={order.id}
                  className={cn(
                    "transition-all duration-200 cursor-pointer group",
                    "hover:bg-gradient-to-r hover:from-blue-50/50 hover:to-indigo-50/50",
                    "hover:shadow-sm",
                    selected.includes(order.id)
                      ? "bg-gradient-to-r from-blue-100/70 to-indigo-100/70 shadow-sm"
                      : index % 2 === 0 ? "bg-white" : "bg-slate-50/30"
                  )}
                  onClick={() => onOrderClick(order, updateOrderInList)}
                >
                  <td className="p-3 w-10" onClick={(e) => e.stopPropagation()}>
                    <Checkbox
                      checked={selected.includes(order.id)}
                      onCheckedChange={(checked) => handleSelectOrder(order.id, !!checked)}
                      aria-label={`選擇訂單 ${order.orderNumber}`}
                      className="border-slate-400 data-[state=checked]:bg-blue-600 data-[state=checked]:border-blue-600"
                    />
                  </td>
                  <td className="p-3 w-24 text-center">
                    <span className="whitespace-nowrap rounded bg-slate-100 px-2 py-1 font-mono text-xs text-slate-600">
                      {order.orderNumber}
                    </span>
                  </td>
                  <td className="p-3 w-40 max-w-[180px]">
                    <div className="space-y-1">
                      <div className="font-medium text-slate-900 break-words">{order.customer.name}</div>
                      <div className="flex items-center gap-1">
                        <div className="text-xs text-slate-500 break-words font-mono">{order.customer.phone}</div>
                        {isOrderDuplicate(order, allOrders) && (
                          <div title="重複電話號碼">
                            <AlertTriangle className="h-3 w-3 text-red-500 flex-shrink-0" />
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="p-3 w-72 max-w-[320px]">
                    <div className="text-sm text-slate-700 whitespace-pre-line break-words line-clamp-2">
                      {order.items.map(item => `${item.product} x${item.quantity}`).join('、')}
                    </div>
                  </td>
                  <td className="p-3 w-24 text-right">
                    <span className="font-semibold text-slate-900">${order.total}</span>
                  </td>
                  <td className="p-3 w-28 whitespace-nowrap">
                    <span className="whitespace-nowrap text-sm text-slate-700">{order.dueDate}</span>
                  </td>
                  <td className="p-3 w-32 max-w-[160px]">
                    <div className="text-sm text-slate-600 whitespace-pre-line break-words line-clamp-2">
                      {order.notes || <span className="text-slate-400 italic">無備註</span>}
                    </div>
                  </td>
                  <td className="p-3">
                    <StatusBadge status={order.status as '訂單確認中' | '已抄單' | '已出貨' | '取消訂單'} />
                  </td>
                  <td className="p-3">
                    <PaymentStatusBadge status={order.paymentStatus} />
                  </td>
                  <td className="p-3 w-16 text-center" onClick={(e) => e.stopPropagation()}>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11 text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100"
                      onClick={() => handleDeleteOrder(order.id)}
                      aria-label={`刪除訂單 ${order.orderNumber}`}
                    >
                      <Trash className="h-4 w-4" />
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      )}

      {/* 分頁控制 */}
      {!loading && totalPages > 1 && (
        <div className="p-4 flex flex-col sm:flex-row justify-between items-center gap-3 border-t">
          <div className="text-sm text-muted-foreground order-2 sm:order-1">
            顯示 {((currentPage - 1) * itemsPerPage) + 1} 至 {Math.min(currentPage * itemsPerPage, allOrders.length)} 筆，共 {allOrders.length} 筆
          </div>
          <div className="flex flex-wrap justify-center items-center gap-2 order-1 sm:order-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handlePageChange(currentPage - 1)}
              disabled={currentPage === 1}
              className="px-3 h-11"
            >
              <ChevronLeft className="h-4 w-4" />
              <span className="ml-1">上一頁</span>
            </Button>

            <div className="flex items-center gap-1">
              {/* 顯示頁碼 */}
              {Array.from({ length: Math.min(totalPages, 5) }).map((_, i) => {
                // 計算頁碼顯示邏輯，最多顯示 5 個頁碼
                const pageNumbersToShow = 5;
                let startPage = Math.max(1, currentPage - Math.floor(pageNumbersToShow / 2));
                const endPage = Math.min(totalPages, startPage + pageNumbersToShow - 1);

                // 調整 startPage，確保顯示的頁碼數量是固定的
                startPage = Math.max(1, endPage - pageNumbersToShow + 1);

                const pageNumber = startPage + i;
                // 確保不超過總頁數
                if (pageNumber > totalPages) {return null;}

                return (
                  <Button
                    key={pageNumber}
                    variant={pageNumber === currentPage ? "default" : "outline"}
                    size="sm"
                    onClick={() => handlePageChange(pageNumber)}
                    className={`px-3 h-11 min-w-11 ${pageNumber === currentPage ? 'bg-primary text-primary-foreground' : ''}`}
                  >
                    {pageNumber}
                  </Button>
                );
              })}
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => handlePageChange(currentPage + 1)}
              disabled={currentPage === totalPages}
              className="px-3 h-11"
            >
              <span className="mr-1">下一頁</span>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {/* 已選擇筆數與列印按鈕，顯示父元件傳入的 selected 長度 */}
      {selected.length > 0 && (
        <div className="bg-muted p-3 flex justify-between items-center">
          <div>已選擇: {selected.length} 筆訂單</div>
          <Button onClick={handlePrintSelected}>列印訂單({selected.length})</Button>
        </div>
      )}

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
