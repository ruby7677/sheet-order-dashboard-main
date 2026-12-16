import React, { useState, useEffect, useRef } from 'react';
import { Button } from "@/components/ui/button";
import { fetchCustomers, formatOrderDate, formatPurchasedItems } from '../services/customerService';
import { CustomerWithStats } from '../types/customer';
import { CustomerFilterCriteria } from '../types/customer';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import CustomerListMobile from './CustomerListMobile';
import { useIsMobile } from '@/hooks/use-mobile';

interface CustomerListProps {
  filters: CustomerFilterCriteria;
  onCustomerClick: (customer: CustomerWithStats) => void;
  onCustomersChange: () => void;
  onTotalCountChange?: (total: number) => void; // 新增：回報總數變化
}

const CustomerList: React.FC<CustomerListProps> = ({
  filters,
  onCustomerClick,
  onCustomersChange,
  onTotalCountChange
}) => {
  const [allCustomers, setAllCustomers] = useState<CustomerWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [page, setPage] = useState(1);
  const itemsPerPage = 20;
  const { toast } = useToast();
  // 父層每次 render 都可能傳新的函式；用 ref 避免它觸發重新載入。
  const onTotalCountChangeRef = useRef(onTotalCountChange);
  onTotalCountChangeRef.current = onTotalCountChange;

  // 篩選後資料變少時，頁碼自動落在最後一頁
  const totalPages = Math.ceil(allCustomers.length / itemsPerPage);
  const currentPage = Math.min(page, totalPages) || 1;
  const customers = allCustomers.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  // 篩選條件變更時重新載入；較慢的舊請求回來時忽略
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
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
    return () => { cancelled = true; };
  }, [filters, toast]);

  // 處理頁面變更
  const handlePageChange = (newPage: number) => {
    if (newPage < 1 || newPage > totalPages) {return;}
    setPage(newPage);
  };

  const isMobile = useIsMobile()

  return (
    <div className="bg-card border rounded-lg shadow-sm overflow-hidden">
      {loadError && <p role="alert" className="border-b bg-destructive/10 p-3 text-sm text-destructive">客戶資料載入失敗：{loadError}</p>}
      {/* 行動版：使用虛擬清單卡片 */}
      {isMobile ? (
        <CustomerListMobile
          allCustomers={customers} // 修復：傳入分頁後的資料，而非全部資料
          loading={loading}
          onCustomerClick={onCustomerClick}
          error={loadError}
        />
      ) : (
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="bg-muted/[0.5]">
              <th className="p-3 font-medium text-left w-32 min-w-[120px]">客戶姓名</th>
              <th className="p-3 font-medium text-left w-32 min-w-[120px]">電話</th>
              <th className="p-3 font-medium text-left w-32 min-w-[120px]">地區</th>
              <th className="p-3 font-medium text-left">地址</th>
              <th className="p-3 font-medium text-left w-28 min-w-[100px]">最近購買</th>
              <th className="p-3 font-medium text-center w-24 min-w-[80px]">購買次數</th>
              <th className="p-3 font-medium text-left">購買商品</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="p-4 text-center">載入中...</td>
              </tr>
            ) : customers.length === 0 && loadError ? (
              <tr>
                <td colSpan={7} className="p-4 text-center text-destructive">客戶資料無法載入，請重新讀取。</td>
              </tr>
            ) : customers.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-4 text-center">無客戶資料</td>
              </tr>
            ) : (
              customers.map((customer) => (
                <tr
                  key={customer.id}
                  className="border-t hover:bg-muted/[0.2] transition-colors cursor-pointer data-[state=selected]:bg-muted"
                  onClick={() => onCustomerClick(customer)}
                >
                  <td className="p-3">{customer.name}</td>
                  <td className="p-3">
                    {customer.phone}
                    {customer.normalizedPhone === null && <span className="ml-2 text-xs text-amber-700" title="電話格式無法安全比對">電話待核對</span>}
                  </td>
                  <td className="p-3">{customer.region}</td>
                  <td className="p-3 truncate max-w-[300px]" title={customer.address}>
                    {customer.address}
                  </td>
                  <td className="p-3 whitespace-nowrap">{formatOrderDate(customer.orderTime)}</td>
                  <td className="p-3 text-center">{customer.purchaseCount}</td>
                  <td className="p-3 truncate max-w-[300px]" title={formatPurchasedItems(customer)}>
                    {formatPurchasedItems(customer)}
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
            顯示 {((currentPage - 1) * itemsPerPage) + 1} 至 {Math.min(currentPage * itemsPerPage, allCustomers.length)} 筆，共 {allCustomers.length} 筆
          </div>
          <div className="flex items-center gap-2 order-1 sm:order-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handlePageChange(currentPage - 1)}
              disabled={currentPage === 1}
              className="px-2 h-8"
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
                    className={`px-3 h-8 w-8 ${pageNumber === currentPage ? 'bg-primary text-primary-foreground' : ''}`}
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
              className="px-2 h-8"
            >
              <span className="mr-1">下一頁</span>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default CustomerList;
