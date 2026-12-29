import React, { useState, useEffect, useRef } from 'react';
import {
  fetchCustomers,
  fetchCustomersPage,
  getLastCustomersMeta,
  formatOrderDate,
  formatPurchasedItems,
} from '../services/customerService';
import { CustomerWithStats, CustomerFilterCriteria } from '../types/customer';
import { useToast } from '@/hooks/use-toast';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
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
  onD1MetaChange?: (meta: { isD1: boolean; invalidPhoneCount: number; linkedCustomerCount: number }) => void;
}

const CustomerList: React.FC<CustomerListProps> = ({
  filters,
  onResetFilters,
  onCustomerClick,
  refreshTrigger,
  onCustomersChange,
  onTotalCountChange,
  onD1MetaChange,
}) => {
  const [allCustomers, setAllCustomers] = useState<CustomerWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isD1Mode, setIsD1Mode] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [page, setPage] = useState(1);
  const itemsPerPage = 20;
  const { toast } = useToast();
  const loadSeq = useRef(0);
  const onTotalCountChangeRef = useRef(onTotalCountChange);
  onTotalCountChangeRef.current = onTotalCountChange;
  const onD1MetaChangeRef = useRef(onD1MetaChange);
  onD1MetaChangeRef.current = onD1MetaChange;

  const totalPages = Math.ceil(allCustomers.length / itemsPerPage);
  const currentPage = Math.min(page, totalPages) || 1;
  const customers = allCustomers.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  useEffect(() => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadingMore(false);
    setLoadError('');
    setPage(1);
    setNextCursor(null);

    const useServerPage = Boolean(
      filters.tab === 'invalid_phone'
      || filters.tag?.trim()
      || ((isD1Mode || getLastCustomersMeta().isD1) && filters.search?.trim()),
    );
    const loadPromise = useServerPage
      ? fetchCustomersPage(filters, null).then((res) => {
          if (seq === loadSeq.current) {
            setIsD1Mode(res.isD1);
            setNextCursor(res.hasMore ? res.nextCursor : null);
            onD1MetaChangeRef.current?.({
              isD1: res.isD1,
              invalidPhoneCount: res.invalidPhoneCount,
              linkedCustomerCount: res.linkedCustomerCount,
            });
          }
          return res.customers;
        })
      : fetchCustomers(filters).then((data) => {
          if (seq === loadSeq.current) {
            const meta = getLastCustomersMeta();
            setIsD1Mode(meta.isD1);
            setNextCursor(meta.isD1 && meta.hasMore ? meta.nextCursor : null);
            onD1MetaChangeRef.current?.({
              isD1: meta.isD1,
              invalidPhoneCount: meta.invalidPhoneCount,
              linkedCustomerCount: meta.linkedCustomerCount,
            });
          }
          return data;
        });

    loadPromise
      .then((data) => {
        if (seq !== loadSeq.current) return;
        setAllCustomers(data);
        onTotalCountChangeRef.current?.(data.length);
      })
      .catch((error: unknown) => {
        if (seq !== loadSeq.current) return;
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
        if (seq === loadSeq.current) setLoading(false);
      });
    return () => {
      loadSeq.current += 1;
    };
  }, [filters, toast, refreshTrigger]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const seq = loadSeq.current;
    setLoadingMore(true);
    try {
      const res = await fetchCustomersPage(filters, nextCursor);
      if (seq !== loadSeq.current) return;
      const merged = [...allCustomers, ...res.customers.filter((c) => !allCustomers.some((e) => e.id === c.id))];
      setAllCustomers(merged);
      onTotalCountChangeRef.current?.(merged.length);
      setNextCursor(res.hasMore ? res.nextCursor : null);
      onD1MetaChangeRef.current?.({
        isD1: res.isD1,
        invalidPhoneCount: res.invalidPhoneCount,
        linkedCustomerCount: res.linkedCustomerCount,
      });
    } catch (error) {
      if (seq === loadSeq.current) {
        toast({
          title: '載入更多客戶失敗',
          description: error instanceof Error ? error.message : '請稍後再試',
          variant: 'destructive',
        });
      }
    } finally {
      if (seq === loadSeq.current) setLoadingMore(false);
    }
  };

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
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{customer.name}</span>
                        {customer.invalidOrderNumber && (
                          <Badge variant="outline" className="font-mono text-[10px]">{customer.invalidOrderNumber}</Badge>
                        )}
                        {customer.tags?.slice(0, 2).map((tag) => (
                          <Badge key={tag} variant="secondary" className="text-[10px]">{tag}</Badge>
                        ))}
                      </div>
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
                      <div>{customer.purchaseCount}</div>
                      {customer.d1Stats && (
                        <div className="text-[10px] font-normal text-muted-foreground">
                          正{customer.d1Stats.verified_order_count}/舊{customer.d1Stats.legacy_order_count}
                        </div>
                      )}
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

      {!loading && totalPages > 1 && (
        <OrderPagination
          currentPage={currentPage}
          totalPages={totalPages}
          itemsPerPage={itemsPerPage}
          totalItems={allCustomers.length}
          onPageChange={handlePageChange}
        />
      )}
      {!loading && nextCursor && (
        <div className="border-t p-3 text-center">
          <Button type="button" variant="outline" size="sm" disabled={loadingMore} onClick={() => void handleLoadMore()}>
            {loadingMore ? '載入中…' : '載入更多客戶'}
          </Button>
        </div>
      )}
    </div>
  );
};

export default CustomerList;
