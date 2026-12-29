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
import CustomerControls from '@/components/CustomerControls';
import OrderFilters, { OrderFiltersRef } from '@/components/OrderFilters';
import OrderList from '@/components/OrderList';
import CustomerList from '@/components/CustomerList';
import OrderDetail, { type OrderCentsUpdate } from '@/components/OrderDetail';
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
import SheetsMirrorBadge from '@/components/SheetsMirrorBadge';
import { Order, PaymentStatus, OrderItem } from '@/types/order';
import { CustomerWithStats, CustomerFilterCriteria } from '../types/customer';
import { FilterCriteria } from '../types/filters';
import { fetchOrders, detectDuplicateOrders, DuplicateGroup } from '@/services/orderService';
import { clearCustomerCache, fetchCustomers, getCustomerStats, getLastCustomersMeta } from '@/services/customerService';
import { usePendingCount } from '@/hooks/usePendingCount';
import { useOrderExports } from '@/hooks/useOrderExports';
import { Download, Printer, AlertTriangle } from 'lucide-react';
import { DuplicateOrderBanner } from '@/components/DuplicateOrderBanner';
import { useToast } from '@/hooks/use-toast';

const PAGE_MODES: readonly PageMode[] = ['orders', 'customers', 'products', 'delivery-settings', 'operations', 'manual', 'stores'];
const parsePageMode = (value: string | null): PageMode | null => PAGE_MODES.find((mode) => mode === value) ?? null;
const INITIAL_ORDER_FILTERS: FilterCriteria = { status: '', deliveryMethod: '', paymentStatus: '', dateRange: { startDate: undefined, endDate: undefined }, search: '' };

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

  const [selectedCustomer, setSelectedCustomer] = useState<CustomerWithStats | null>(null);
  const [manualCustomer, setManualCustomer] = useState<Pick<CustomerWithStats, 'name' | 'phone' | 'normalizedPhone'>>();
  const [customerFilters, setCustomerFilters] = useState<CustomerFilterCriteria>({});
  useEffect(() => {
    if (pageMode !== 'manual') setManualCustomer(undefined);
    if (pageMode !== 'customers') setSelectedCustomer(null);
  }, [pageMode]);
  const [customerDashboardRefreshTrigger, setCustomerDashboardRefreshTrigger] = useState(0);

  const [resetKey, setResetKey] = useState(0);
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
        newRevision?: string | number,
        cents?: OrderCentsUpdate
      ) => void)
    | null
  >(null);
  const [orderTotal, setOrderTotal] = useState(0);
  const [filteredOrderCount, setFilteredOrderCount] = useState(0);
  const [ordersD1Meta, setOrdersD1Meta] = useState({ isD1: false, missingDueDateCount: 0 });
  const [customersD1Meta, setCustomersD1Meta] = useState({ isD1: false, invalidPhoneCount: 0, linkedCustomerCount: 0 });
  const [customerStats, setCustomerStats] = useState({ total: 0, filteredTotal: 0 });
  const [dashboardRefreshTrigger, setDashboardRefreshTrigger] = useState(0);
  const { pendingCount, setPendingCount } = usePendingCount(pageMode === 'operations', dashboardRefreshTrigger);
  const { toast } = useToast();

  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGroup[]>([]);
  const [showDuplicateDialog, setShowDuplicateDialog] = useState(false);
  const [duplicateBannerDismissed, setDuplicateBannerDismissed] = useState(false);
  const hasLoadedCustomerStatsRef = useRef(false);
  const [isAutoAlert, setIsAutoAlert] = useState(false);

  const orderFiltersRef = useRef<OrderFiltersRef>(null);

  const refreshOrderStats = async () => {
    try {
      const allOrders = await fetchOrders();
      setOrderTotal(allOrders.length);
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

  const { handleDownloadQuickStoreXlsx, handlePrintSelected, handleDownloadBlackCatXls } =
    useOrderExports(selected, filters);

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
      const meta = getLastCustomersMeta();
      const total = meta.isD1 ? meta.linkedCustomerCount : getCustomerStats(allCustomers).total;
      setCustomerStats(prev => ({ ...prev, total }));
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
    setResetKey(key => key + 1);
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
      newRevision?: string | number,
      cents?: OrderCentsUpdate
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
    void refreshOrderStats();
    setDashboardRefreshTrigger((prev) => prev + 1);
  };

  const handleCustomerFilterChange = (newFilters: Partial<CustomerFilterCriteria>) => {
    setCustomerFilters((prev) => ({ ...prev, ...newFilters }));
  };

  const startCustomerOrder = ({ name, phone, normalizedPhone }: CustomerWithStats) => {
    setManualCustomer({ name, phone, normalizedPhone });
    setSelectedCustomer(null);
    setPageMode('manual');
  };

  const handleCustomersChange = () => {
    clearCustomerCache();
    setCustomerDashboardRefreshTrigger((prev) => prev + 1);
    void updateCustomerStats();
  };

  const handleResetCustomerFilters = () => {
    setResetKey(key => key + 1);
    setCustomerFilters({});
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
        orderStats={{ total: orderTotal }}
        customerStats={{ total: customerStats.total }}
        pendingCount={pendingCount}
        headerBadgeCount={headerBadgeCount}
        hideBottomNav={pageMode === 'orders' && selected.length > 0}
      >
        {/* 訂單頁面 */}
        {pageMode === 'orders' && (
          <>
            <h1 className="sr-only">訂單管理</h1>
            {duplicateCount > 0 && !duplicateBannerDismissed && (
              <DuplicateOrderBanner groups={duplicateGroups.length} count={duplicateCount}
                onView={() => { setIsAutoAlert(true); setShowDuplicateDialog(true); }}
                onDismiss={() => setDuplicateBannerDismissed(true)} />
            )}
            <CompactControlPanel
              onRefresh={() => {
                window.dispatchEvent(new Event('orders:reload'));
                handleOrdersChange();
              }}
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
                <OrderCopilotQuickBar key={resetKey}
                  filters={filters}
                  onUpdateFilters={handleFilterChange}
                  onResetAll={handleResetOrderFilters}
                  isD1Mode={ordersD1Meta.isD1}
                  missingDueDateCount={ordersD1Meta.missingDueDateCount}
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
                  isD1Mode={ordersD1Meta.isD1}
                  mirrorRefreshTrigger={dashboardRefreshTrigger}
                  onDuplicateOrdersClick={handleDuplicateOrdersClick}
                  onPrintSelected={() => void handlePrintSelected()}
                  onDownloadBlackCatXls={() => void handleDownloadBlackCatXls()}
                  onDownloadQuickStoreXlsx={() => void handleDownloadQuickStoreXlsx()}
                />
              }
              actionButtons={
                <>
                  <SheetsMirrorBadge refreshTrigger={dashboardRefreshTrigger} />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 px-3 text-xs font-medium"
                    onClick={handleDuplicateOrdersClick}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 mr-1" />
                    重複訂單({duplicateCount})
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 px-3 text-xs font-medium"
                    onClick={() => void handlePrintSelected()}
                  >
                    <Printer className="h-3.5 w-3.5 mr-1" /> 列印訂單
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 px-3 text-xs font-medium"
                    onClick={() => void handleDownloadBlackCatXls()}
                  >
                    <Download className="h-3.5 w-3.5 mr-1" /> 匯出宅配單
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 px-3 text-xs font-medium"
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
              onResetFilters={handleResetOrderFilters}
              filters={filters}
              onOrderClick={handleOrderClick}
              onOrdersChange={handleOrdersChange}
              selected={selected}
              onSelectedChange={setSelected}
              onFilteredCountChange={setFilteredOrderCount}
              onD1MetaChange={setOrdersD1Meta}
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
                newRevision?: string | number,
                cents?: OrderCentsUpdate
              ) => {
                if (orderListRef) {
                  orderListRef(orderId, newStatus, newPaymentStatus, newItems, newTotal, newRevision, cents);
                }
                setSelectedOrder((previous) =>
                  previous && previous.id === orderId
                    ? {
                        ...previous,
                        ...(cents || {}),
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
            <CustomerControls
              filters={customerFilters}
              total={customerStats.filteredTotal}
              refreshTrigger={customerDashboardRefreshTrigger}
              resetKey={resetKey}
              isD1Mode={customersD1Meta.isD1}
              invalidPhoneCount={customersD1Meta.invalidPhoneCount}
              onRefresh={handleCustomersChange}
              onChange={handleCustomerFilterChange}
              onReset={handleResetCustomerFilters}
            />

            <CustomerList
              onResetFilters={handleResetCustomerFilters}
              filters={customerFilters}
              onCustomerClick={setSelectedCustomer}
              refreshTrigger={customerDashboardRefreshTrigger}
              onCustomersChange={handleCustomersChange}
              onTotalCountChange={handleCustomerTotalCountChange}
              onD1MetaChange={(meta) => {
                setCustomersD1Meta(meta);
                if (meta.isD1) setCustomerStats((prev) => ({ ...prev, total: meta.linkedCustomerCount }));
              }}
            />

            <CustomerDetail
              customer={selectedCustomer}
              open={!!selectedCustomer}
              onCreateOrder={startCustomerOrder}
              onCustomerUpdated={handleCustomersChange}
              onClose={() => setSelectedCustomer(null)}
            />
          </>
        )}

        <Suspense fallback={LazyPageFallback}>
          {pageMode === 'operations' && <OrderOperationsPage onPendingCountChange={setPendingCount} />}
          {pageMode === 'manual' && (
            <ManualOrderPage
              initialCustomer={manualCustomer}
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
