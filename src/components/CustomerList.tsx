import React, { useState, useEffect, useRef } from 'react';
import { fetchCustomers, formatOrderDate, formatPurchasedItems } from '../services/customerService';
import { CustomerWithStats, CustomerFilterCriteria } from '../types/customer';
import { useToast } from '@/hooks/use-toast';
import { Button } from './ui/button';
import CustomerListMobile from './CustomerListMobile';
import OrderPagination from './OrderPagination';
import { useIsMobile } from '@/hooks/use-mobile';

interface CustomerListProps {
  onResetFilters?: () => void;
  filters: CustomerFilterCriteria;
  onCustomerClick: (customer: CustomerWithStats) => void;
  refreshTrigger?: number;
  onCustomersChange: () => void;
  onTotalCountChange?: (total: number) => void;
}

const CustomerList: React.FC<CustomerListProps> = ({
  filters,
  onResetFilters,
  onCustomerClick,
  refreshTrigger,
  onCustomersChange,
  onTotalCountChange,
}) => {
  const [allCustomers, setAllCustomers] = useState<CustomerWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [page, setPage] = useState(1);
  const itemsPerPage = 20;
  const { toast } = useToast();
  const onTotalCountChangeRef = useRef(onTotalCountChange);
  onTotalCountChangeRef.current = onTotalCountChange;

  const totalPages = Math.ceil(allCustomers.length / itemsPerPage);
  const currentPage = Math.min(page, totalPages) || 1;
  const customers = allCustomers.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    setPage(1);
    fetchCustomers(filters)
      .then((data) => {
        if (cancelled) return;
        setAllCustomers(data);
        onTotalCountChangeRef.current?.(data.length);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof Error && error.name === 'AbortError') return;
        const message = error instanceof Error ? error.message : '客戶資料目前無法讀取，請重新載入。';
        setLoadError(message);
        toast({
          title: '錯誤',
          description: message,
          variant: 'destructive',
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filters, toast, refreshTrigger]);

  const handlePageChange = (newPage: number) => {
    if (newPage < 1 || newPage > totalPages) return;
    setPage(newPage);
  };

  const isMobile = useIsMobile();
  const filtered = filters.search?.trim() || filters.purchaseCount ||
    (filters.region && filters.region !== '所有地區') ||
    (filters.purchasedItem && filters.purchasedItem !== '所有商品');

  return (
    <div className="mx-auto max-w-7xl overflow-hidden rounded-lg border bg-card shadow-sm">
      {loadError && (
        <p role="alert" className="border-b bg-destructive/10 p-3 text-sm text-destructive">
          客戶資料載入失敗：{loadError}
          <Button variant="outline" className="ml-2 h-11" onClick={onCustomersChange}>立即重試</Button>
        </p>
      )}

      {!loading && !loadError && onResetFilters && allCustomers.length === 0 && filtered ? (
        <div className="space-y-3 p-6 text-center text-sm">
          <p role="status">目前沒有符合條件的客戶</p>
          <Button variant="outline" className="min-h-11" onClick={onResetFilters}>清除所有篩選</Button>
        </div>
      ) : isMobile ? (
        <CustomerListMobile
          allCustomers={customers}
          loading={loading}
          onCustomerClick={onCustomerClick}
          error={loadError}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/60 text-left text-muted-foreground">
                <th className="p-3 font-semibold">客戶姓名</th>
                <th className="p-3 font-semibold">電話</th>
                <th className="p-3 font-semibold whitespace-nowrap">地區</th>
                <th className="hidden p-3 font-semibold xl:table-cell">地址</th>
                <th className="p-3 font-semibold whitespace-nowrap">最近購買</th>
                <th className="p-3 text-center font-semibold whitespace-nowrap">購買次數</th>
                <th className="hidden p-3 font-semibold xl:table-cell">購買商品</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-muted-foreground">
                    載入中...
                  </td>
                </tr>
              ) : customers.length === 0 && loadError ? (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-destructive">
                    客戶資料無法載入，請重新讀取。
                  </td>
                </tr>
              ) : customers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-muted-foreground">
                    無客戶資料
                  </td>
                </tr>
              ) : (
                customers.map((customer) => (
                  <tr
                    key={customer.id}
                    tabIndex={0}
                    aria-label={`查看客戶 ${customer.name} 詳情`}
                    className="cursor-pointer transition-colors hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={() => onCustomerClick(customer)}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onCustomerClick(customer);
                      }
                    }}
                  >
                    <td className="p-3 font-medium text-foreground">
                      <div>{customer.name}</div>
                      {customer.address && (
                        <div className="mt-0.5 max-w-[200px] truncate text-xs text-muted-foreground xl:hidden">
                          {customer.address}
                        </div>
                      )}
                    </td>
                    <td className="p-3 font-mono text-xs text-foreground">
                      {customer.phone}
                      {customer.normalizedPhone === null && (
                        <span
                          className="ml-2 text-xs font-sans text-amber-700 dark:text-amber-300"
                          title="電話格式無法安全比對"
                        >
                          電話待核對
                        </span>
                      )}
                    </td>
                    <td className="p-3 whitespace-nowrap text-foreground">{customer.region}</td>
                    <td className="hidden max-w-[280px] truncate p-3 text-muted-foreground xl:table-cell" title={customer.address}>
                      {customer.address}
                    </td>
                    <td className="p-3 whitespace-nowrap text-muted-foreground tabular-nums">
                      {formatOrderDate(customer.orderTime)}
                    </td>
                    <td className="p-3 text-center font-semibold text-foreground tabular-nums">
                      {customer.purchaseCount}
                    </td>
                    <td
                      className="hidden max-w-[280px] truncate p-3 text-muted-foreground xl:table-cell"
                      title={formatPurchasedItems(customer)}
                    >
                      {formatPurchasedItems(customer)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 與訂單清單共用同一組 44px 響應式分頁元件 */}
      {!loading && totalPages > 1 && (
        <OrderPagination
          currentPage={currentPage}
          totalPages={totalPages}
          itemsPerPage={itemsPerPage}
          totalItems={allCustomers.length}
          onPageChange={handlePageChange}
        />
      )}
    </div>
  );
};

export default CustomerList;
