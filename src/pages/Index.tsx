import React, { Suspense, lazy, useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
const OrderOperationsPage = lazy(() => import('./OrderOperationsPage'));
const ManualOrderPage = lazy(() => import('./ManualOrderPage'));
const ProductManagementPage = lazy(() => import('./ProductManagementPage'));
const DeliveryDateSettingsPage = lazy(() => import('./DeliveryDateSettingsPage'));
const CvsStoresPage = lazy(() => import('./CvsStoresPage'));
const LazyPageFallback = <div className="p-8 text-center text-sm text-muted-foreground">頁面載入中...</div>;

import { Button } from '@/components/ui/button';
import Dashboard from '@/components/Dashboard';
import CustomerDashboard from '@/components/CustomerDashboard';
import OrderFilters, { OrderFiltersRef } from '@/components/OrderFilters';
import CustomerFilters, { CustomerFiltersRef } from '@/components/CustomerFilters';
import OrderList from '@/components/OrderList';
import CustomerList from '@/components/CustomerList';
import OrderDetail from '@/components/OrderDetail';
import CustomerDetail from '@/components/CustomerDetail';
import CompactControlPanel from '@/components/CompactControlPanel';
import AdminPageShell from '@/components/AdminPageShell';
import {
  OrderActiveFilterChips,
  OrderCopilotQuickBar,
  OrderMobileMoreMenu,
} from '@/components/OrderCopilotBar';
import { countActiveOrderFilters } from '@/utils/orderFilterUtils';
import { type PageMode } from '@/components/ModernSidebar';
import DuplicateOrdersDialog from '@/components/DuplicateOrdersDialog';
import { Order, PaymentStatus, OrderItem } from '@/types/order';
import { CustomerWithStats, CustomerFilterCriteria } from '../types/customer';
import { FilterCriteria } from '../types/filters';
import { fetchOrders, detectDuplicateOrders, DuplicateGroup } from '@/services/orderService';
import { fetchCustomers, getCustomerStats } from '@/services/customerService';
import { downloadBlackCatXls, printOrders, openOrderPrintWindow } from '@/utils/exportUtils';
import { downloadQuickStoreXlsx } from '@/utils/exportQuickStoreXlsx';
import { Download, Printer, AlertTriangle, X } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

const PAGE_MODES: readonly PageMode[] = [
  'orders',
  'customers',
  'products',
  'delivery-settings',
  'operations',
  'manual',
  'stores',
];
const parsePageMode = (value: string | null): PageMode | null =>
  PAGE_MODES.find((mode) => mode === value) ?? null;

const INITIAL_ORDER_FILTERS: FilterCriteria = {
  status: '',
  deliveryMethod: '',
  paymentStatus: '',
  dateRange: { startDate: undefined, endDate: undefined },
  search: '',
};

const Index: React.FC<{ initialMode?: PageMode }> = ({ initialMode = 'orders' }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const pageMode: PageMode = parsePageMode(searchParams.get('tab')) ?? initialMode;
  const pageModeRef = useRef<PageMode>(pageMode);
  pageModeRef.current = pageMode;

  const setPageMode = (mode: PageMode) => {
    if (pageModeRef.current === mode) return;
    pageModeRef.current = mode;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', mode);
      return next;
    });
  };
  const setPageModeRef = useRef(setPageMode);
  setPageModeRef.current = setPageMode;

  const [selected, setSelected] = useState<string[]>([]);
  const handleSelectedChange = (ids: string[]) => setSelected(ids);

  const [selectedCustomer, setSelectedCustomer] = useState<CustomerWithStats | null>(null);
  const [isCustomerDetailOpen, setIsCustomerDetailOpen] = useState(false);
  const [customerFilters, setCustomerFilters] = useState<CustomerFilterCriteria>({
    region: '',
    purchasedItem: '',
    search: '',
  });
  const [customerDashboardRefreshTrigger, setCustomerDashboardRefreshTrigger] = useState(0);

  const [filters, setFilters] = useState<FilterCriteria>(INITIAL_ORDER_FILTERS);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [orderListRef, setOrderListRef] = useState<
    | ((
        orderId: string,
        newStatus?: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單',
        newPaymentStatus?: PaymentStatus,
        newItems?: OrderItem[],
        newTotal?: number,
        newRevision?: string
      ) => void)
    | null
  >(null);
  const [stats, setStats] = useState({ total: 0, processing: 0, selected: 0 });
  const [filteredOrderCount, setFilteredOrderCount] = useState(0);
  const [customerStats, setCustomerStats] = useState({ total: 0, active: 0, filteredTotal: 0 });
  const [dashboardRefreshTrigger, setDashboardRefreshTrigger] = useState(0);
  const { toast } = useToast();

  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGroup[]>([]);
  const [showDuplicateDialog, setShowDuplicateDialog] = useState(false);
  const [duplicateBannerDismissed, setDuplicateBannerDismissed] = useState(false);
  const hasLoadedCustomerStatsRef = useRef(false);
  const [isAutoAlert, setIsAutoAlert] = useState(false);

  const orderFiltersRef = useRef<OrderFiltersRef>(null);
  const customerFiltersRef = useRef<CustomerFiltersRef>(null);

  const refreshOrderStats = async () => {
    try {
      const allOrders = await fetchOrders();
      setStats({
        total: allOrders.length,
        processing: allOrders.filter((order) => order.status === '已抄單').length,
        selected: 0,
      });
      setDuplicateGroups(detectDuplicateOrders(allOrders));
    } catch (error) {
      console.error('Failed to update stats:', error);
    }
  };

  useEffect(() => {
    void refreshOrderStats();

    const handleMessage = (event: MessageEvent) => {
      if (
        event.source !== window.parent ||
        ![window.location.origin, 'https://lopokao.767780.xyz'].includes(event.origin)
      ) {
        return;
      }
      if (event.data && typeof event.data === 'object' && event.data.type === 'SET_PAGE_MODE') {
        if (event.data.mode === 'orders' || event.data.mode === 'customers') {
          setPageModeRef.current(event.data.mode);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  useEffect(() => {
    if (pageMode === 'customers' && !hasLoadedCustomerStatsRef.current) {
      hasLoadedCustomerStatsRef.current = true;
      void updateCustomerStats();
    }
  }, [pageMode]);

  const updateStats = () => refreshOrderStats();

  const handleDownloadQuickStoreXlsx = async () => {
    if (selected.length === 0) {
      toast({ title: '提示', description: '請勾選要匯出的訂單' });
      return;
    }
    try {
      const allOrders = await fetchOrders();
      const selectedOrders = allOrders.filter((order) => selected.includes(order.id));
      if (selectedOrders.length === 0) {
        toast({ title: '提示', description: '請勾選要匯出的訂單' });
        return;
      }
      await downloadQuickStoreXlsx(selectedOrders, `快速到店訂單_${new Date().toISOString().split('T')[0]}.xlsx`);
      toast({ title: '成功', description: '快速到店 xlsx 已下載' });
    } catch (error) {
      console.error('Failed to download QuickStore xlsx:', error);
      toast({ title: '錯誤', description: '下載快速到店 xlsx 失敗', variant: 'destructive' });
    }
  };

  const handlePrintSelected = async () => {
    if (selected.length === 0) {
      toast({ title: '提示', description: '請選擇要列印的訂單' });
      return;
    }
    const printWindow = openOrderPrintWindow();
    if (!printWindow) return;
    try {
      const allOrders = await fetchOrders(filters);
      const selectedOrders = allOrders.filter((order) => selected.includes(order.id));
      if (selectedOrders.length === 0) {
        printWindow.close();
        toast({ title: '提示', description: '請選擇要列印的訂單' });
        return;
      }
      printOrders(selectedOrders, printWindow);
    } catch {
      if (!printWindow.closed) printWindow.close();
      toast({ title: '錯誤', description: '列印失敗', variant: 'destructive' });
    }
  };

  const handleDownloadBlackCatXls = async () => {
    if (selected.length === 0) {
      toast({ title: '提示', description: '請勾選要匯出的訂單' });
      return;
    }
    try {
      const allOrders = await fetchOrders();
      const selectedOrders = allOrders.filter((order) => selected.includes(order.id));
      if (selectedOrders.length === 0) {
        toast({ title: '提示', description: '請勾選要匯出的訂單' });
        return;
      }
      await downloadBlackCatXls(selectedOrders, `宅配到府訂單_${new Date().toISOString().split('T')[0]}.xlsx`);
      toast({ title: '成功', description: 'Excel 檔案已下載（宅配到府系統專用格式）' });
    } catch (error) {
      console.error('Failed to download Excel:', error);
      toast({ title: '錯誤', description: '下載 Excel 檔案失敗', variant: 'destructive' });
    }
  };

  const handleDuplicateOrdersClick = () => {
    setIsAutoAlert(false);
    setShowDuplicateDialog(true);
  };

  const handleDuplicateOrderClick = async (orderId: string) => {
    try {
      setShowDuplicateDialog(false);
      const allOrders = await fetchOrders();
      const targetOrder = allOrders.find((order) => order.id === orderId);
      if (targetOrder) {
        setSelectedOrder({ ...targetOrder });
        setIsDetailOpen(true);
        setOrderListRef(() => (_orderId: string, ...changes: unknown[]) => {
          if (changes.some((change) => change !== undefined)) {
            window.dispatchEvent(new Event('orders:reload'));
          }
        });
      } else {
        toast({ title: '錯誤', description: '找不到指定的訂單', variant: 'destructive' });
      }
    } catch (error) {
      console.error('開啟訂單詳情失敗:', error);
      toast({ title: '錯誤', description: '開啟訂單詳情失敗', variant: 'destructive' });
    }
  };

  const updateCustomerStats = async () => {
    try {
      const allCustomers = await fetchCustomers();
      const nextStats = getCustomerStats(allCustomers);
      setCustomerStats({
        total: nextStats.total,
        active: allCustomers.filter((customer) => customer.purchaseCount > 0).length,
        filteredTotal: nextStats.total,
      });
    } catch (error) {
      console.error('Failed to update customer stats:', error);
    }
  };

  const handleFilterChange = (newFilters: Partial<FilterCriteria>) => {
    setFilters((prev) => ({
      ...prev,
      ...newFilters,
      dateRange: newFilters.dateRange !== undefined ? newFilters.dateRange : prev.dateRange,
    }));
  };

  const handleResetOrderFilters = () => {
    if (orderFiltersRef.current) {
      orderFiltersRef.current.resetFilters();
    } else {
      setFilters(INITIAL_ORDER_FILTERS);
    }
  };

  const handleOrderClick = (
    order: Order,
    updateOrderInList: (
      orderId: string,
      newStatus?: '訂單確認中' | '已抄單' | '已出貨' | '取消訂單',
      newPaymentStatus?: PaymentStatus,
      newItems?: OrderItem[],
      newTotal?: number,
      newRevision?: string
    ) => void
  ) => {
    setSelectedOrder({ ...order });
    setIsDetailOpen(true);
    setOrderListRef(() => updateOrderInList);
  };

  const handleCloseDetail = () => {
    setIsDetailOpen(false);
    setSelectedOrder(null);
  };

  const handleOrdersChange = () => {
    void updateStats();
    setDashboardRefreshTrigger((prev) => prev + 1);
  };

  const handleCustomerFilterChange = (newFilters: Partial<CustomerFilterCriteria>) => {
    setCustomerFilters((prev) => ({ ...prev, ...newFilters }));
  };

  const handleCustomerClick = (customer: CustomerWithStats) => {
    setSelectedCustomer(customer);
    setIsCustomerDetailOpen(true);
  };

  const handleCloseCustomerDetail = () => {
    setIsCustomerDetailOpen(false);
    setSelectedCustomer(null);
  };

  const handleCustomersChange = () => {
    setCustomerDashboardRefreshTrigger((prev) => prev + 1);
    void updateCustomerStats();
  };

  const handleResetCustomerFilters = () => {
    if (customerFiltersRef.current) {
      customerFiltersRef.current.resetFilters();
    } else {
      setCustomerFilters({ region: '', purchasedItem: '', search: '' });
    }
  };

  const handleCustomerTotalCountChange = (total: number) => {
    setCustomerStats((prev) => ({ ...prev, filteredTotal: total }));
  };

  const duplicateCount = duplicateGroups.reduce((sum, group) => sum + group.count, 0);
  const activeOrderFilterCount = countActiveOrderFilters(filters);
  const headerBadgeCount =
    pageMode === 'orders'
      ? filteredOrderCount
      : pageMode === 'customers'
        ? customerStats.filteredTotal
        : undefined;

  return (
    <>
      <AdminPageShell
        pageMode={pageMode}
        onPageModeChange={setPageMode}
        orderStats={{ total: stats.total }}
        customerStats={{ total: customerStats.total }}
        headerBadgeCount={headerBadgeCount}
        hideBottomNav={pageMode === 'orders' && selected.length > 0}
      >
        {/* 訂單頁面 */}
        {pageMode === 'orders' && (
          <>
            <h1 className="sr-only">訂單管理</h1>
            {/* 非阻斷式重複訂單提醒橫幅（取代初次進頁強制彈窗打斷操作） */}
            {duplicateCount > 0 && !duplicateBannerDismissed && (
              <div
                role="status"
                className="mx-auto mb-3 flex max-w-7xl flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-100"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                  <span>
                    發現 <strong className="tabular-nums">{duplicateGroups.length}</strong> 組重複電話（共{' '}
                    <strong className="tabular-nums">{duplicateCount}</strong> 筆訂單）
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-9 border-amber-400 bg-background/80 px-3 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-200 dark:hover:bg-amber-900/50"
                    onClick={() => {
                      setIsAutoAlert(true);
                      setShowDuplicateDialog(true);
                    }}
                  >
                    立即檢視
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-9 w-9 text-amber-800 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/50"
                    aria-label="暫時關閉重複訂單提醒"
                    onClick={() => setDuplicateBannerDismissed(true)}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
            <CompactControlPanel
              statsComponent={<Dashboard refreshTrigger={dashboardRefreshTrigger} filters={filters} compact />}
              filtersComponent={
                <OrderFilters
                  ref={orderFiltersRef}
                  value={filters}
                  onFilterChange={handleFilterChange}
                  hideSearch
                />
              }
              onResetFilters={handleResetOrderFilters}
              activeFilterCount={activeOrderFilterCount}
              quickBar={
                <OrderCopilotQuickBar
                  filters={filters}
                  onUpdateFilters={handleFilterChange}
                  onResetAll={handleResetOrderFilters}
                />
              }
              activeFilterChips={
                <OrderActiveFilterChips
                  filters={filters}
                  onUpdateFilters={handleFilterChange}
                  onResetAll={handleResetOrderFilters}
                />
              }
              mobileMoreMenu={
                <OrderMobileMoreMenu
                  duplicateCount={duplicateCount}
                  selectedCount={selected.length}
                  onDuplicateOrdersClick={handleDuplicateOrdersClick}
                  onPrintSelected={() => void handlePrintSelected()}
                  onDownloadBlackCatXls={() => void handleDownloadBlackCatXls()}
                  onDownloadQuickStoreXlsx={() => void handleDownloadQuickStoreXlsx()}
                />
              }
              actionButtons={
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 px-3 text-xs border-amber-400 text-amber-800 hover:bg-amber-50 dark:border-amber-700 dark:text-amber-300 dark:hover:bg-amber-950/50 font-medium"
                    onClick={handleDuplicateOrdersClick}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 mr-1" />
                    重複訂單({duplicateCount})
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 px-3 text-xs border-orange-400 text-orange-800 hover:bg-orange-50 dark:border-orange-700 dark:text-orange-300 dark:hover:bg-orange-950/50 font-medium"
                    onClick={() => void handlePrintSelected()}
                  >
                    <Printer className="h-3.5 w-3.5 mr-1" /> 列印訂單
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 px-3 text-xs border-blue-400 text-blue-700 hover:bg-blue-50 dark:border-blue-700 dark:text-blue-300 dark:hover:bg-blue-950/50 font-medium"
                    onClick={() => void handleDownloadBlackCatXls()}
                  >
                    <Download className="h-3.5 w-3.5 mr-1" /> 匯出宅配單
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 px-3 text-xs border-green-400 text-green-800 hover:bg-green-50 dark:border-emerald-700 dark:text-emerald-300 dark:hover:bg-emerald-950/50 font-medium"
                    onClick={() => void handleDownloadQuickStoreXlsx()}
                  >
                    <Download className="h-3.5 w-3.5 mr-1" /> 匯出到店單
                  </Button>
                </>
              }
              totalItems={filteredOrderCount}
              selectedCount={selected.length}
              itemType="訂單"
              defaultExpanded={false}
            />

            <OrderList
              filters={filters}
              onOrderClick={handleOrderClick}
              onOrdersChange={handleOrdersChange}
              selected={selected}
              onSelectedChange={handleSelectedChange}
              onFilteredCountChange={setFilteredOrderCount}
            />

            <OrderDetail
              order={selectedOrder}
              open={isDetailOpen}
              onClose={handleCloseDetail}
              onOrderStatusUpdate={(
                orderId,
                newStatus,
                newPaymentStatus,
                newItems?: OrderItem[],
                newTotal?: number,
                newRevision?: string
              ) => {
                if (orderListRef) {
                  orderListRef(orderId, newStatus, newPaymentStatus, newItems, newTotal, newRevision);
                }
                setSelectedOrder((previous) =>
                  previous && previous.id === orderId
                    ? {
                        ...previous,
                        revision: newRevision || previous.revision,
                        status: newStatus || previous.status,
                        paymentStatus: newPaymentStatus ?? previous.paymentStatus,
                        items: newItems || previous.items,
                        total: newTotal ?? previous.total,
                        can_edit_items:
                          newStatus === '已出貨' || newStatus === '取消訂單'
                            ? false
                            : previous.can_edit_items,
                      }
                    : previous
                );
                handleOrdersChange();
              }}
            />
          </>
        )}

        {/* 客戶頁面 */}
        {pageMode === 'customers' && (
          <>
            <h1 className="sr-only">客戶資料</h1>
            <CompactControlPanel
              statsComponent={<CustomerDashboard refreshTrigger={customerDashboardRefreshTrigger} compact />}
              filtersComponent={
                <CustomerFilters ref={customerFiltersRef} onFilterChange={handleCustomerFilterChange} />
              }
              onResetFilters={handleResetCustomerFilters}
              actionButtons={null}
              totalItems={customerStats.filteredTotal}
              selectedCount={0}
              itemType="客戶"
              defaultExpanded={false}
            />

            <CustomerList
              filters={customerFilters}
              onCustomerClick={handleCustomerClick}
              onCustomersChange={handleCustomersChange}
              onTotalCountChange={handleCustomerTotalCountChange}
            />

            <CustomerDetail
              customer={selectedCustomer}
              open={isCustomerDetailOpen}
              onClose={handleCloseCustomerDetail}
            />
          </>
        )}

        <Suspense fallback={LazyPageFallback}>
          {pageMode === 'operations' && <OrderOperationsPage />}
          {pageMode === 'manual' && (
            <ManualOrderPage
              onCreated={() => {
                handleOrdersChange();
                if (hasLoadedCustomerStatsRef.current) {
                  void updateCustomerStats();
                }
                setCustomerDashboardRefreshTrigger((previous) => previous + 1);
              }}
            />
          )}
          {pageMode === 'products' && <ProductManagementPage />}
          {pageMode === 'delivery-settings' && <DeliveryDateSettingsPage />}
          {pageMode === 'stores' && <CvsStoresPage />}
        </Suspense>
      </AdminPageShell>

      <DuplicateOrdersDialog
        isOpen={showDuplicateDialog}
        onClose={() => setShowDuplicateDialog(false)}
        duplicateGroups={duplicateGroups}
        onOrderClick={handleDuplicateOrderClick}
        isAutoAlert={isAutoAlert}
      />
    </>
  );
};

export default Index;
